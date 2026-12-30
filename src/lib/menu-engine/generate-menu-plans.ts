import type {
  ClosestOverBudgetPlan,
  DinnerRoom,
  Dish,
  GeneratedPlan,
  GenerateMenuInput,
  Guest,
  HotpotRole,
  MenuGenerationResult,
  NoSolutionIssue,
  PlanWarning
} from "@/lib/domain";
import { eventFormatLabel, eventFormats } from "@/lib/event-formats";
import { dietViolation, evaluateDishConstraints, evaluateDishForGuest } from "@/lib/menu-engine/constraints";
import { rateDishForGuest } from "@/lib/menu-engine/guest-satisfaction";
import { searchMenus, type MenuSearch } from "@/lib/menu-engine/menu-search";
import { menuTitle, nameInText, withDistinctTitles } from "@/lib/menu-engine/menu-titles";
import type { RankedCandidate } from "@/lib/menu-engine/plan-ranking";
import { createSearchStats, type MenuSearchStats } from "@/lib/menu-engine/search-stats";

function servingsForDish(dish: Dish, guestCount: number): number {
  if (dish.category === "DRINK" || dish.category === "DESSERT") {
    return guestCount;
  }

  return Math.max(guestCount, 4);
}

/**
 * Everything the search needs to know about the dishes for this group: which of
 * them may be served, who can safely eat them, what every guest thinks of them,
 * and what the kitchen has to watch. Comparing a dish with a guest is the slow
 * part of planning a menu, so it happens once for each pair.
 */
function checkDishes(dishes: Dish[], { guests, earlier }: GenerateMenuInput) {
  const eligible: Dish[] = [];
  const pointsByDishId = new Map<string, Uint8Array>();
  const safeGuestIdsByDishId = new Map<string, Set<string>>();
  const warningsByDishId = new Map<string, PlanWarning[]>();
  for (const dish of dishes) {
    const safety = guests.map((guest) => evaluateDishForGuest(dish, guest));
    const { allowed, warnings } = evaluateDishConstraints(dish, guests, safety);
    if (!allowed) {
      continue;
    }
    const points = new Uint8Array(guests.length);
    const safeGuestIds = new Set<string>();
    guests.forEach((guest, index) => {
      const mayObject = earlier?.objections.get(guest.id)?.has(dish.id);
      const rating = rateDishForGuest(dish, guest, mayObject, safety[index]);
      points[index] = rating.points;
      if (rating.safe) {
        safeGuestIds.add(guest.id);
      }
    });
    eligible.push(dish);
    pointsByDishId.set(dish.id, points);
    safeGuestIdsByDishId.set(dish.id, safeGuestIds);
    warningsByDishId.set(dish.id, warnings.filter((warning) => warning.type === "SPICE_ADJUSTMENT"));
  }
  const nobody = new Uint8Array(guests.length);
  return {
    eligible,
    safeGuestIdsByDishId,
    warningsByDishId,
    dishPoints: (dish: Dish) => pointsByDishId.get(dish.id) ?? nobody
  };
}

function mainServings(
  dishes: Dish[],
  guests: Guest[],
  guestCount: number,
  safeGuestIdsByDishId: Map<string, Set<string>>,
  minimum: number
): Map<string, number> {
  const portions = new Map(dishes.map((dish) => [dish.id, (guestCount - guests.length) / dishes.length]));
  for (const guest of guests) {
    const safeDishes = dishes.filter((dish) => safeGuestIdsByDishId.get(dish.id)?.has(guest.id));
    for (const dish of safeDishes) {
      portions.set(dish.id, (portions.get(dish.id) ?? 0) + 1 / safeDishes.length);
    }
  }
  return new Map([...portions].map(([dishId, servings]) => [dishId, Math.max(minimum, Math.ceil(servings))]));
}

function adjustmentWarnings(dishes: Dish[], warningsByDishId: Map<string, PlanWarning[]>): PlanWarning[] {
  const warnings = dishes.flatMap((dish) => warningsByDishId.get(dish.id) ?? []);
  const unique = new Map(warnings.map((warning) => [warning.message, warning]));
  return [...unique.values()];
}

function hotpotDishLabel(name: string): string {
  return name
    .replace(/^hotpot\s+/i, "")
    .replace(/\s+hotpot broth$/i, " broth")
    .replace(/\s+(platter|slices)$/i, "")
    .toLowerCase();
}

function sentenceCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** The plan the app stores and shows, without the numbers only the search needs. */
function toPlan(menu: RankedCandidate): GeneratedPlan {
  return {
    title: menu.title,
    summary: menu.summary,
    score: menu.score,
    estimatedCostCents: menu.estimatedCostCents,
    warnings: menu.warnings,
    dishes: menu.dishes
  };
}

function closestOverBudgetReference(candidate: RankedCandidate | undefined, budgetCents?: number): ClosestOverBudgetPlan | undefined {
  if (!candidate || budgetCents === undefined) {
    return undefined;
  }
  return {
    title: candidate.title,
    estimatedCostCents: candidate.estimatedCostCents,
    budgetCents,
    overByCents: candidate.estimatedCostCents - budgetCents,
    dishNames: candidate.dishes.map((item) => item.dish.name)
  };
}

function noSolutionResult(
  room: DinnerRoom,
  issues: NoSolutionIssue[],
  closestOverBudget?: RankedCandidate
): MenuGenerationResult {
  const closestOverBudgetPlan = closestOverBudgetReference(closestOverBudget, room.totalBudgetCents);
  return {
    kind: "no-solution",
    report: {
      eventType: room.eventType,
      summary: `No accepted ${eventFormatLabel(room.eventType)} plan satisfies every hard rule yet.`,
      issues,
      ...(closestOverBudgetPlan ? { closestOverBudgetPlan } : {})
    }
  };
}

function generateDinnerPlans(
  input: GenerateMenuInput,
  stats: MenuSearchStats,
  search: MenuSearch
): MenuGenerationResult {
  const { room, guests, dishes } = input;
  const { eligible, safeGuestIdsByDishId, warningsByDishId, dishPoints } = checkDishes(
    dishes.filter((dish) => dish.supportedEventTypes.includes("DINNER")),
    input
  );
  const byCategory = (category: Dish["category"]) => eligible.filter((dish) => dish.category === category);

  const mains = byCategory("MAIN");
  const sides = byCategory("SIDE");
  const desserts = byCategory("DESSERT");
  const drinks = byCategory("DRINK");
  const guestCount = Math.max(room.expectedGuests ?? guests.length, guests.length, 1);
  const budget = room.totalBudgetCents ?? Number.POSITIVE_INFINITY;
  const usualServings = (choice: Dish[]) => choice.map((dish) => servingsForDish(dish, guestCount));

  // 1 or 2 mains, 2 sides, a drink, and a dessert or none. Every guest needs a safe main and a safe side.
  const { offers, allSeen, closestOverBudget } = search(
    {
      slots: [
        {
          pool: mains,
          min: 1,
          max: 2,
          course: "MAIN",
          servings: (choice) => {
            const servingsByMain = mainServings(choice, guests, guestCount, safeGuestIdsByDishId, 2);
            return choice.map((dish) => servingsByMain.get(dish.id) ?? servingsForDish(dish, guestCount));
          }
        },
        { pool: sides, min: 2, max: 2, course: "SIDE", servings: usualServings },
        { pool: drinks, min: 1, max: 1, course: "DRINK", servings: usualServings },
        { pool: desserts, min: 0, max: 1, course: "DESSERT", servings: usualServings }
      ],
      guests,
      dishPoints,
      safeGuestIds: (dish) => safeGuestIdsByDishId.get(dish.id) ?? [],
      coverageGroups: [(dish) => dish.category === "MAIN", (dish) => dish.category === "SIDE"],
      budgetCents: budget,
      seenBefore: input.earlier?.menus,
      buildCandidate: ([selectedMains, selectedSides, selectedDrinks, selectedDesserts], details) => {
        // Shown in menu order: the dessert comes before the drink.
        const [mainServingCounts, sideServingCounts, drinkServingCounts, dessertServingCounts] = details.servings;
        const dishesForPlan = [...selectedMains, ...selectedSides, ...selectedDesserts, ...selectedDrinks];
        const servingsForPlan = [...mainServingCounts, ...sideServingCounts, ...dessertServingCounts, ...drinkServingCounts];
        return {
          key: details.key,
          title: menuTitle("Dinner", selectedMains),
          summary: `Pairs ${selectedMains.map(nameInText).join(" and ")} with two shared sides.`,
          score: details.score,
          rank: details.rank,
          estimatedCostCents: details.estimatedCostCents,
          warnings: adjustmentWarnings(dishesForPlan, warningsByDishId),
          dishes: dishesForPlan.map((dish, index) => ({ dish, servings: servingsForPlan[index] }))
        };
      }
    },
    stats
  );

  if (offers.length > 0 || allSeen) {
    return { kind: "success", plans: withDistinctTitles(offers.map(toPlan)) };
  }

  const allGuestNames = guests.map((guest) => guest.name);
  const issues: NoSolutionIssue[] = [];
  if (mains.length < 1) {
    issues.push({
      code: "MISSING_REQUIRED_DISH",
      message: "The safe Dinner catalog does not contain a main dish.",
      affectedGuestNames: allGuestNames
    });
  }
  if (sides.length < 2) {
    issues.push({
      code: "MISSING_REQUIRED_DISH",
      message: "The safe Dinner catalog needs at least two side dishes.",
      affectedGuestNames: allGuestNames
    });
  }
  if (drinks.length < 1) {
    issues.push({
      code: "MISSING_REQUIRED_DISH",
      message: "The safe Dinner catalog does not contain a drink.",
      affectedGuestNames: allGuestNames
    });
  }

  const uncoveredGuests = guests.filter((guest) => {
    const hasSafeMain = mains.some((dish) => safeGuestIdsByDishId.get(dish.id)?.has(guest.id));
    const hasSafeSide = sides.some((dish) => safeGuestIdsByDishId.get(dish.id)?.has(guest.id));
    return !hasSafeMain || !hasSafeSide;
  });
  if (uncoveredGuests.length > 0) {
    issues.push({
      code: "GUEST_COVERAGE",
      message: "At least one guest has no safe Dinner main or side in the current catalog.",
      affectedGuestNames: uncoveredGuests.map((guest) => guest.name)
    });
  }
  if (closestOverBudget && room.totalBudgetCents !== undefined) {
    issues.push({
      code: "BUDGET_LIMIT",
      message: `The least expensive complete Dinner plan is over budget by $${(
        (closestOverBudget.estimatedCostCents - room.totalBudgetCents) /
        100
      ).toFixed(2)}.`,
      affectedGuestNames: allGuestNames
    });
  }
  if (issues.length === 0) {
    issues.push({
      code: "GUEST_COVERAGE",
      message: "No Dinner combination satisfies every guest coverage rule at the same time.",
      affectedGuestNames: allGuestNames
    });
  }

  return noSolutionResult(room, issues, closestOverBudget);
}

function generateStructuredPlans(
  input: GenerateMenuInput,
  stats: MenuSearchStats,
  search: MenuSearch
): MenuGenerationResult {
  const { room, guests, dishes } = input;
  const format = eventFormats[room.eventType];
  const slots = format.slots ?? [];
  const { eligible, safeGuestIdsByDishId, warningsByDishId, dishPoints } = checkDishes(
    dishes.filter((dish) => dish.supportedEventTypes.includes(room.eventType)),
    input
  );
  const pools = slots.map((slot) => eligible
    .filter((dish) => dish.category === slot.category && (!slot.requiredTag || dish.tags.includes(slot.requiredTag))));
  const guestCount = Math.max(room.expectedGuests ?? guests.length, guests.length, 1);
  const budget = room.totalBudgetCents ?? Number.POSITIVE_INFINITY;
  const plantBased = (dish: Dish) => dish.tags.includes("vegan") && dietViolation(dish, "VEGAN") === null;

  // Portions of the mains depend on which mains are served together, so they must be chosen in one slot.
  if (slots.filter((slot) => slot.category === "MAIN").length !== 1) {
    throw new Error(`The ${format.label} format must have exactly one slot for mains.`);
  }

  // Fill the actual format slots; never relax structure or guest coverage to fit a budget.
  const { offers, allSeen, closestOverBudget } = search(
    {
      slots: slots.map((slot, index) => ({
        pool: pools[index],
        min: slot.min,
        max: slot.max,
        course: slot.category,
        servings: (choice: Dish[]) => {
          if (slot.category !== "MAIN") {
            return choice.map(() => guestCount);
          }
          const servingsByMain = mainServings(choice, guests, guestCount, safeGuestIdsByDishId, 1);
          return choice.map((dish) => servingsByMain.get(dish.id) ?? guestCount);
        },
        ...(slot.category === "MAIN" && format.requiresPlantBasedMain
          ? { accepts: (choice: Dish[]) => choice.some(plantBased) }
          : {})
      })),
      guests,
      dishPoints,
      safeGuestIds: (dish) => safeGuestIdsByDishId.get(dish.id) ?? [],
      coverageGroups: [(dish) => dish.category === "MAIN", (dish) => dish.category === "SIDE"],
      budgetCents: budget,
      seenBefore: input.earlier?.menus,
      skipDishesAlreadyChosen: true,
      buildCandidate: (selection, details) => {
        const dishesForPlan = selection.flat();
        const servingsForPlan = details.servings.flat();
        const mains = dishesForPlan.filter((dish) => dish.category === "MAIN");
        return {
          key: details.key,
          title: menuTitle(format.label === "Other" ? "Shared buffet" : format.label, mains),
          summary: `${format.structure} Features ${mains.map(nameInText).join(" and ")}.`,
          score: details.score,
          rank: details.rank,
          estimatedCostCents: details.estimatedCostCents,
          warnings: adjustmentWarnings(dishesForPlan, warningsByDishId),
          dishes: dishesForPlan.map((dish, index) => ({ dish, servings: servingsForPlan[index] }))
        };
      }
    },
    stats
  );
  if (offers.length > 0 || allSeen) {
    return { kind: "success", plans: withDistinctTitles(offers.map(toPlan)) };
  }

  const allGuestNames = guests.map((guest) => guest.name);
  const issues: NoSolutionIssue[] = [];
  slots.forEach((slot, index) => {
    if (pools[index].length < slot.min) {
      issues.push({
        code: "MISSING_REQUIRED_DISH",
        message: `The safe ${format.label} catalog needs ${slot.min} ${slot.label}${slot.min === 1 ? "" : "s"}.`,
        affectedGuestNames: allGuestNames
      });
    }
  });
  const mains = pools.flat().filter((dish) => dish.category === "MAIN");
  const sides = pools.flat().filter((dish) => dish.category === "SIDE");
  if (format.requiresPlantBasedMain && !mains.some(plantBased)) {
    issues.push({
      code: "MISSING_REQUIRED_DISH",
      message: `The safe ${format.label} catalog needs a plant-based grilled main.`,
      affectedGuestNames: allGuestNames
    });
  }
  const uncoveredGuests = guests.filter((guest) =>
    !mains.some((dish) => safeGuestIdsByDishId.get(dish.id)?.has(guest.id)) ||
    !sides.some((dish) => safeGuestIdsByDishId.get(dish.id)?.has(guest.id))
  );
  if (uncoveredGuests.length > 0) {
    issues.push({
      code: "GUEST_COVERAGE",
      message: `At least one guest has no safe ${format.label} main or side in the current catalog.`,
      affectedGuestNames: uncoveredGuests.map((guest) => guest.name)
    });
  }
  if (closestOverBudget && room.totalBudgetCents !== undefined) {
    issues.push({
      code: "BUDGET_LIMIT",
      message: `The least expensive complete ${format.label} plan is over budget by $${((closestOverBudget.estimatedCostCents - room.totalBudgetCents) / 100).toFixed(2)}.`,
      affectedGuestNames: allGuestNames
    });
  }
  if (issues.length === 0) {
    issues.push({
      code: "GUEST_COVERAGE",
      message: `No ${format.label} combination satisfies every structural and guest coverage rule at the same time.`,
      affectedGuestNames: allGuestNames
    });
  }
  return noSolutionResult(room, issues, closestOverBudget);
}

function generateHotpotPlans(
  input: GenerateMenuInput,
  stats: MenuSearchStats,
  search: MenuSearch
): MenuGenerationResult {
  const { room, guests, dishes } = input;
  const { eligible, safeGuestIdsByDishId, warningsByDishId, dishPoints } = checkDishes(
    dishes.filter((dish) => dish.supportedEventTypes.includes("HOTPOT") && dish.hotpotRole !== undefined),
    input
  );
  const byRole = (role: HotpotRole) => eligible.filter((dish) => dish.hotpotRole === role);

  const brothPool = byRole("BROTH");
  const proteins = byRole("PROTEIN");
  const vegetables = byRole("VEGETABLE");
  const broths = brothPool.filter((broth) =>
    guests.every((guest) => safeGuestIdsByDishId.get(broth.id)?.has(guest.id))
  );
  const staples = byRole("STAPLE");
  const sauces = byRole("SAUCE");
  const drinks = byRole("DRINK");
  const guestCount = Math.max(room.expectedGuests ?? guests.length, guests.length, 1);
  const budget = room.totalBudgetCents ?? Number.POSITIVE_INFINITY;
  const forEveryGuest = (choice: Dish[]) => choice.map(() => guestCount);

  // 1 broth safe for everyone, 2 proteins, 2 vegetables, 1 staple, 2 sauces and a drink.
  // Every guest needs a safe protein and a safe vegetable or staple.
  const { offers, allSeen, closestOverBudget } = search(
    {
      slots: [
        { pool: broths, min: 1, max: 1, course: "BROTH", servings: forEveryGuest },
        {
          pool: proteins,
          min: 2,
          max: 2,
          course: "PROTEIN",
          servings: (choice) => {
            const servingsByProtein = mainServings(choice, guests, guestCount, safeGuestIdsByDishId, 1);
            return choice.map((dish) => servingsByProtein.get(dish.id) ?? guestCount);
          }
        },
        { pool: vegetables, min: 2, max: 2, course: "VEGETABLE", servings: forEveryGuest },
        { pool: staples, min: 1, max: 1, course: "STAPLE", servings: forEveryGuest },
        { pool: sauces, min: 2, max: 2, course: "SAUCE", servings: forEveryGuest },
        { pool: drinks, min: 1, max: 1, course: "DRINK", servings: forEveryGuest }
      ],
      guests,
      dishPoints,
      safeGuestIds: (dish) => safeGuestIdsByDishId.get(dish.id) ?? [],
      coverageGroups: [
        (dish) => dish.hotpotRole === "PROTEIN",
        (dish) => dish.hotpotRole === "VEGETABLE" || dish.hotpotRole === "STAPLE"
      ],
      budgetCents: budget,
      seenBefore: input.earlier?.menus,
      buildCandidate: (selection, details) => {
        const [[broth], selectedProteins, selectedVegetables] = selection;
        const dishesForPlan = selection.flat();
        const servingsForPlan = details.servings.flat();
        return {
          key: details.key,
          title: sentenceCase(
            `${hotpotDishLabel(broth.name)} · ${selectedProteins
              .map((dish) => hotpotDishLabel(dish.name))
              .join(" + ")} with ${selectedVegetables
              .map((dish) => hotpotDishLabel(dish.name))
              .join(" + ")}`
          ),
          summary: `Pairs ${selectedProteins
            .map(nameInText)
            .join(" and ")} with two vegetables, a staple, and shared dipping sauces.`,
          score: details.score,
          rank: details.rank,
          estimatedCostCents: details.estimatedCostCents,
          warnings: adjustmentWarnings(dishesForPlan, warningsByDishId),
          dishes: dishesForPlan.map((dish, index) => ({ dish, servings: servingsForPlan[index] }))
        };
      }
    },
    stats
  );

  if (offers.length > 0 || allSeen) {
    return { kind: "success", plans: withDistinctTitles(offers.map(toPlan), " + ") };
  }

  const allGuestNames = guests.map((guest) => guest.name);
  const issues: NoSolutionIssue[] = [];
  const eventBroths = dishes.filter(
    (dish) => dish.supportedEventTypes.includes("HOTPOT") && dish.hotpotRole === "BROTH"
  );
  if (eventBroths.length === 0) {
    issues.push({
      code: "MISSING_REQUIRED_DISH",
      message: "The Hotpot catalog does not contain a broth.",
      affectedGuestNames: allGuestNames
    });
  } else if (broths.length === 0) {
    const affectedGuests = guests.filter((guest) =>
      eventBroths.some((broth) => !evaluateDishForGuest(broth, guest).safe)
    );
    issues.push({
      code: "UNSAFE_SHARED_BROTH",
      message: "No shared broth is safe for every guest.",
      affectedGuestNames:
        affectedGuests.length > 0 ? affectedGuests.map((guest) => guest.name) : allGuestNames
    });
  }

  const roleRequirements: Array<{ label: string; count: number; required: number }> = [
    { label: "protein", count: proteins.length, required: 2 },
    { label: "vegetable", count: vegetables.length, required: 2 },
    { label: "staple", count: staples.length, required: 1 },
    { label: "sauce", count: sauces.length, required: 2 },
    { label: "drink", count: drinks.length, required: 1 }
  ];
  for (const role of roleRequirements.filter((item) => item.count < item.required)) {
    issues.push({
      code: "MISSING_REQUIRED_DISH",
      message: `The safe Hotpot catalog needs ${role.required} ${role.label}${role.required === 1 ? "" : "s"}.`,
      affectedGuestNames: allGuestNames
    });
  }

  const uncoveredGuests = guests.filter((guest) => {
    const hasSafeProtein = proteins.some((dish) => safeGuestIdsByDishId.get(dish.id)?.has(guest.id));
    const hasSafeVegetableOrStaple = [...vegetables, ...staples].some((dish) =>
      safeGuestIdsByDishId.get(dish.id)?.has(guest.id)
    );
    return !hasSafeProtein || !hasSafeVegetableOrStaple;
  });
  if (uncoveredGuests.length > 0) {
    issues.push({
      code: "GUEST_COVERAGE",
      message: "At least one guest has no safe Hotpot protein or vegetable/staple option.",
      affectedGuestNames: uncoveredGuests.map((guest) => guest.name)
    });
  }
  if (closestOverBudget && room.totalBudgetCents !== undefined) {
    issues.push({
      code: "BUDGET_LIMIT",
      message: `The least expensive complete Hotpot plan is over budget by $${(
        (closestOverBudget.estimatedCostCents - room.totalBudgetCents) /
        100
      ).toFixed(2)}.`,
      affectedGuestNames: allGuestNames
    });
  }
  if (issues.length === 0) {
    issues.push({
      code: "GUEST_COVERAGE",
      message: "No Hotpot combination satisfies every structural and guest coverage rule at the same time.",
      affectedGuestNames: allGuestNames
    });
  }

  return noSolutionResult(room, issues, closestOverBudget);
}

/**
 * The same as generateMenuPlans, together with a count of the work the search did.
 * Tests and the measuring script use it, and they can pass another search that
 * solves the same problem, such as the try-everything one in tests/reference,
 * to check that both give the same plans. The app itself calls generateMenuPlans.
 */
export function generateMenuPlansWithStats(
  input: GenerateMenuInput,
  search: MenuSearch = searchMenus
): {
  result: MenuGenerationResult;
  stats: MenuSearchStats;
} {
  const stats = createSearchStats();
  return { result: searchMenuPlans(input, stats, search), stats };
}

/**
 * The menus to offer a group, or a report that says why there is none. The list
 * of plans is only empty when `earlier` is given and the group has already seen
 * every menu that fits.
 */
export function generateMenuPlans(input: GenerateMenuInput): MenuGenerationResult {
  return searchMenuPlans(input, createSearchStats(), searchMenus);
}

function searchMenuPlans(
  input: GenerateMenuInput,
  stats: MenuSearchStats,
  search: MenuSearch
): MenuGenerationResult {
  const { room } = input;
  if (room.eventType === "DINNER") {
    return generateDinnerPlans(input, stats, search);
  }

  if (room.eventType === "HOTPOT") {
    return generateHotpotPlans(input, stats, search);
  }

  if (eventFormats[room.eventType]?.slots) {
    return generateStructuredPlans(input, stats, search);
  }

  return {
    kind: "no-solution",
    report: {
      eventType: room.eventType,
      summary: "This event type does not have an accepted core menu generator.",
      issues: [
        {
          code: "UNSUPPORTED_EVENT",
          message: "Choose Dinner, Hotpot, Potluck, BBQ, Picnic, Brunch, or Other to use the planning workflow.",
          affectedGuestNames: []
        }
      ]
    }
  };
}
