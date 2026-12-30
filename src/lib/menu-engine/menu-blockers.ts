/**
 * Why no menu of a format is possible for a group, whatever the budget.
 *
 * Every guest brings a few needs: allergies, a diet, and how much spice they
 * take. When these leave no menu, most of them have nothing to do with it. This
 * file finds the ones that do: every need that rules out all menus on its own,
 * or, if there is none, a smallest set of needs that does it together.
 *
 * More needs never make more menus possible. So a set that rules out every menu
 * still does when needs are added to it, and one that leaves a menu still does
 * when needs are taken away. That is why it is enough to look at the small sets
 * first and stop at the first one that rules everything out.
 */
import type { Dish, EventType, Guest, GuestNeed, MenuBlocker, Preference } from "@/lib/domain";
import { eventFormats } from "@/lib/event-formats";
import { dietViolation, evaluateDishForGuest, normalizeTerm } from "@/lib/menu-engine/constraints";
import { combinations } from "@/lib/menu-engine/menu-search";

/** A part of a menu that has to be filled, such as "2 sauces". */
type MenuPart = {
  name: string;
  min: number;
  max: number;
  belongs: (dish: Dish) => boolean;
  /** Everyone needs something to eat from the parts with the same name here, taken together. */
  course?: string;
  /** One dish for the whole table, so it must suit everyone. */
  shared?: boolean;
  /** At least one of its dishes must be plant-based. */
  plantBased?: boolean;
};

/** The parts every menu of a format has. A dessert that may be left out is not one of them. */
function requiredParts(eventType: EventType): MenuPart[] {
  if (eventType === "DINNER") {
    return [
      { name: "main", min: 1, max: 2, belongs: (dish) => dish.category === "MAIN", course: "main dish" },
      { name: "side", min: 2, max: 2, belongs: (dish) => dish.category === "SIDE", course: "side dish" },
      { name: "drink", min: 1, max: 1, belongs: (dish) => dish.category === "DRINK" }
    ];
  }
  if (eventType === "HOTPOT") {
    return [
      { name: "broth", min: 1, max: 1, belongs: (dish) => dish.hotpotRole === "BROTH", shared: true },
      { name: "protein", min: 2, max: 2, belongs: (dish) => dish.hotpotRole === "PROTEIN", course: "protein" },
      { name: "vegetable", min: 2, max: 2, belongs: (dish) => dish.hotpotRole === "VEGETABLE", course: "vegetable or staple" },
      { name: "staple", min: 1, max: 1, belongs: (dish) => dish.hotpotRole === "STAPLE", course: "vegetable or staple" },
      { name: "sauce", min: 2, max: 2, belongs: (dish) => dish.hotpotRole === "SAUCE" },
      { name: "drink", min: 1, max: 1, belongs: (dish) => dish.hotpotRole === "DRINK" }
    ];
  }
  const { slots = [], requiresPlantBasedMain } = eventFormats[eventType];
  return slots.map((slot) => ({
    name: slot.label,
    min: slot.min,
    max: slot.max,
    belongs: (dish) => dish.category === slot.category && (!slot.requiredTag || dish.tags.includes(slot.requiredTag)),
    ...(slot.category === "MAIN" ? { course: "main dish", plantBased: requiresPlantBasedMain } : {}),
    ...(slot.category === "SIDE" ? { course: "side dish" } : {})
  }));
}

function isPlantBased(dish: Dish): boolean {
  return dish.tags.includes("vegan") && dietViolation(dish, "VEGAN") === null;
}

/**
 * Guests with the same diet and the same spice limit can eat the same dishes, so
 * they count as one eater. A set of eaters is a number with one bit for each.
 */
type EaterSet = number;

/** One need, the dishes it rules out, and for whom. A dish that anyone is allergic to is not served at all. */
type SearchNeed = { need: GuestNeed; ruledOut: Set<Dish>; eaters: EaterSet };

/** What stays the same while different sets of needs are tried. */
type Puzzle = { parts: Array<MenuPart & { pool: Dish[] }>; needs: SearchNeed[]; everyone: EaterSet };

function createPuzzle(eventType: EventType, guests: Guest[], dishes: Dish[]): Puzzle {
  const offered = dishes.filter((dish) => dish.supportedEventTypes.includes(eventType));
  const parts = requiredParts(eventType).map((part) => ({ ...part, pool: offered.filter(part.belongs) }));
  const usable = [...new Set(parts.flatMap((part) => part.pool))];
  const ruledOutBy = (need: Partial<Preference>) => {
    const eatsEverything = { dietType: "OMNIVORE", spiceLevel: "HOT", allergies: [], likes: [], dislikes: [] };
    const guest = { preference: { ...eatsEverything, ...need } } as unknown as Guest;
    return new Set(usable.filter((dish) => !evaluateDishForGuest(dish, guest).safe));
  };

  const groups = new Map<string, Guest[]>();
  const allergic = new Map<string, Guest[]>();
  for (const guest of guests) {
    const { dietType, spiceLevel, allergies } = guest.preference;
    const group = `${dietType} ${spiceLevel}`;
    groups.set(group, [...(groups.get(group) ?? []), guest]);
    for (const allergy of new Set(allergies.map(normalizeTerm).filter(Boolean))) {
      allergic.set(allergy, [...(allergic.get(allergy) ?? []), guest]);
    }
  }
  const everyone = 2 ** groups.size - 1;
  const namesOf = (owners: Guest[]) => owners.map((guest) => guest.name);

  const needs: SearchNeed[] = [
    ...[...allergic].map(([allergy, owners]): SearchNeed => ({
      need: { kind: "ALLERGY", allergy, guestNames: namesOf(owners) },
      ruledOut: ruledOutBy({ allergies: [allergy] }),
      eaters: everyone
    })),
    ...[...groups.values()].flatMap((owners, index): SearchNeed[] => {
      const { dietType: diet, spiceLevel } = owners[0].preference;
      return [
        { need: { kind: "DIET", diet, guestNames: namesOf(owners) }, ruledOut: ruledOutBy({ dietType: diet }), eaters: 2 ** index },
        { need: { kind: "SPICE", spiceLevel, guestNames: namesOf(owners) }, ruledOut: ruledOutBy({ spiceLevel }), eaters: 2 ** index }
      ];
    })
  ];
  return { parts, needs: needs.filter((item) => item.ruledOut.size > 0), everyone };
}

type Obstacle = Omit<MenuBlocker, "needs">;

/** What makes a menu impossible when only these needs count, or null when one is possible. */
function findObstacle({ parts, everyone }: Puzzle, needs: SearchNeed[]): Obstacle | null {
  const served = parts.map((part) => ({
    ...part,
    options: part.pool.flatMap((dish) => {
      const ruling = needs.filter((item) => item.ruledOut.has(dish));
      const eaters = ruling.reduce((left, item) => left & ~item.eaters, everyone);
      // Without any guests, everything can be served.
      return eaters === 0 && ruling.length > 0 ? [] : [{ dish, eaters }];
    })
  }));

  for (const { name, min, pool, options, shared, plantBased } of served) {
    if (options.length < min) {
      return { problem: "TOO_FEW", part: name, needed: min, left: options.length, available: pool.length };
    }
    if (shared && !options.some(({ eaters }) => eaters === everyone)) {
      return { problem: "NOT_SHARED", part: name, needed: min, left: 0, available: pool.length };
    }
    if (plantBased && !options.some(({ dish }) => isPlantBased(dish))) {
      const available = pool.filter(isPlantBased).length;
      return { problem: "TOO_FEW", part: `plant-based ${name}`, needed: 1, left: 0, available };
    }
  }

  for (const course of new Set(served.flatMap((part) => part.course ?? []))) {
    const together = served.filter((part) => part.course === course);
    let selections: Array<Array<{ dish: Dish; eaters: EaterSet }>> = [[]];
    for (const { options, max, plantBased } of together) {
      // As many dishes as the format allows: one more never leaves anyone with less to eat.
      const choices = combinations(options, Math.min(max, options.length)).filter(
        (choice) => !plantBased || choice.some(({ dish }) => isPlantBased(dish))
      );
      selections = selections.flatMap((chosen) =>
        choices
          .filter((choice) => !choice.some(({ dish }) => chosen.some((other) => other.dish === dish)))
          .map((choice) => [...chosen, ...choice])
      );
    }
    const feedsEveryone = selections.some((dishes) => dishes.reduce((fed, { eaters }) => fed | eaters, 0) === everyone);
    if (!feedsEveryone) {
      return {
        problem: "NOT_FOR_EVERYONE",
        part: course,
        needed: together.reduce((sum, { min }) => sum + min, 0),
        left: together.reduce((sum, { options }) => sum + options.length, 0),
        available: together.reduce((sum, { pool }) => sum + pool.length, 0)
      };
    }
  }
  return null;
}

const withoutOwners = (need: GuestNeed): GuestNeed => ({ ...need, guestNames: [] });

/** Two eaters can have the same need, for example the same diet with another spice limit. For the reader that is one need. */
function mergeOwners(needs: GuestNeed[]): GuestNeed[] {
  const merged = new Map<string, GuestNeed>();
  for (const need of needs) {
    const key = JSON.stringify(withoutOwners(need));
    const guestNames = [...(merged.get(key)?.guestNames ?? []), ...need.guestNames];
    merged.set(key, { ...need, guestNames });
  }
  return [...merged.values()];
}

/** All sets of up to this many needs are tried, if it comes to that. */
const LARGEST_SET_TRIED = 3;

/**
 * The needs that rule out every menu of this format, whatever the budget.
 *
 * Every need that does it on its own is a blocker by itself, and all of these
 * are returned. If there is none, the one blocker returned is a smallest set of
 * needs that does it together; beyond four needs it may not be the smallest, but
 * still none of them can be left out. The list is empty when a menu is possible,
 * and also when the dishes would not make a menu for anyone.
 */
export function findMenuBlockers(eventType: EventType, guests: Guest[], dishes: Dish[]): MenuBlocker[] {
  const puzzle = createPuzzle(eventType, guests, dishes);
  const { needs } = puzzle;
  if (!findObstacle(puzzle, needs) || findObstacle(puzzle, [])) {
    return [];
  }

  const alone = new Map<string, MenuBlocker>();
  for (const item of needs) {
    const obstacle = findObstacle(puzzle, [item]);
    if (obstacle) {
      const key = JSON.stringify(withoutOwners(item.need));
      alone.set(key, { ...obstacle, needs: mergeOwners([...(alone.get(key)?.needs ?? []), item.need]) });
    }
  }
  if (alone.size > 0) {
    return [...alone.values()];
  }

  // Leave out one need after another, as long as the others still rule out every menu.
  let smallest = needs;
  for (const item of needs) {
    const others = smallest.filter((other) => other !== item);
    if (findObstacle(puzzle, others)) {
      smallest = others;
    }
  }
  // None of these can be left out, but a set of other needs may still be smaller.
  for (let size = 2; size <= LARGEST_SET_TRIED && size < smallest.length; size += 1) {
    smallest = combinations(needs, size).find((set) => findObstacle(puzzle, set)) ?? smallest;
  }
  return [{ ...findObstacle(puzzle, smallest)!, needs: mergeOwners(smallest.map((item) => item.need)) }];
}
