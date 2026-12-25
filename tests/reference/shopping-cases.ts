import type { GeneratedShoppingItem, Guest } from "@/lib/domain";
import { demoGuests, ingredients } from "@/lib/seed-data";
import type { SeededRandom } from "../../scripts/lib/measurement/seeded-random";

/** One call of the shopping split: the list, the guests, and what claimed Potluck dishes already cost. */
export type ShoppingCase = {
  items: GeneratedShoppingItem[];
  guests: Guest[];
  initialCosts: Record<string, number>;
};

/** How many volunteers state a limit: all of them, about 6 in 10, or about 3 in 10. */
export type LimitShape = "all-limited" | "most-limited" | "few-limited";
export const limitShapes: readonly LimitShape[] = ["all-limited", "most-limited", "few-limited"];

const limitedShare: Readonly<Record<LimitShape, number>> = { "all-limited": 1, "most-limited": 0.6, "few-limited": 0.3 };
const ingredientList = Object.values(ingredients);

/**
 * A made-up shopping list with made-up guests, for tests. The same random source
 * always gives the same case.
 *
 * It is deliberately awkward: limits from $0 to $60, guests who cannot bring
 * anything, items with no price or a price of 0, claimed-dish costs that already
 * use up or exceed a limit, and a claimed-dish cost for someone who is not a guest.
 * With `oddCosts`, a few prices are negative or not a number at all.
 */
export function randomShoppingCase(
  random: SeededRandom,
  options: { maxItems: number; maxGuests: number; shape: LimitShape; oddCosts?: boolean }
): ShoppingCase {
  const guests: Guest[] = Array.from({ length: random.int(1, options.maxGuests) }, (_, index) => ({
    ...demoGuests[0],
    id: `guest-${String(index).padStart(2, "0")}`,
    name: `Guest ${index}`,
    canBring: random.chance(0.85),
    preference: {
      ...demoGuests[0].preference,
      maxBudgetCents: random.chance(limitedShare[options.shape]) ? random.int(0, 12) * 500 : undefined
    }
  }));

  const price = (): number | undefined => {
    if (options.oddCosts && random.chance(0.03)) {
      return random.pick([-100, Number.NaN, Number.POSITIVE_INFINITY]);
    }
    if (random.chance(0.05)) {
      return undefined;
    }
    if (random.chance(0.05)) {
      return 0;
    }
    return random.chance(0.3) ? random.int(1, 8) * 250 : random.int(1, 2500);
  };
  const items: GeneratedShoppingItem[] = Array.from({ length: random.int(0, options.maxItems) }, (_, index) => {
    const ingredient = ingredientList[index % ingredientList.length];
    return { ingredient, quantity: 1, unit: ingredient.defaultUnit, estimatedCostCents: price() };
  });

  const initialCosts: Record<string, number> = {};
  for (const guest of guests) {
    if (random.chance(0.2)) {
      initialCosts[guest.id] = random.int(0, 3000);
    }
  }
  if (random.chance(0.1)) {
    initialCosts["not-a-guest"] = 500;
  }
  return { items, guests, initialCosts };
}

/**
 * Checks a split against every rule the shopping split must keep, using none of
 * the split's own code. Returns what is broken, in words; an empty list means the
 * split is valid.
 *
 * The rules: the items come back unchanged and in the order given; only guests
 * who can bring groceries get items; an item without a usable price stays
 * unassigned; and nobody who gets an item ends above their limit, counting what
 * their claimed Potluck dishes already cost.
 */
export function brokenShoppingRules(
  given: GeneratedShoppingItem[],
  split: GeneratedShoppingItem[],
  guests: Guest[],
  initialCosts: Readonly<Record<string, number>> = {}
): string[] {
  const broken: string[] = [];
  if (split.length !== given.length) {
    return [`${given.length} items went in and ${split.length} came back`];
  }
  const guestById = new Map(guests.map((guest) => [guest.id, guest]));
  const totalByGuest = new Map<string, number>();
  const withoutAssignee = (item: GeneratedShoppingItem) => JSON.stringify({ ...item, assignedToGuestId: undefined });
  split.forEach((item, index) => {
    const assignedToGuestId = item.assignedToGuestId;
    if (withoutAssignee(item) !== withoutAssignee(given[index])) {
      broken.push(`item ${index} is not the item that was given at that place`);
    }
    if (assignedToGuestId === undefined) {
      return;
    }
    const guest = guestById.get(assignedToGuestId);
    if (!guest) {
      broken.push(`item ${index} went to ${assignedToGuestId}, who is not a guest`);
      return;
    }
    if (!guest.canBring) {
      broken.push(`item ${index} went to ${guest.id}, who cannot bring groceries`);
    }
    const cost = item.estimatedCostCents;
    if (cost === undefined || !Number.isFinite(cost) || cost < 0) {
      broken.push(`item ${index} has no usable price but was assigned`);
      return;
    }
    totalByGuest.set(guest.id, (totalByGuest.get(guest.id) ?? 0) + cost);
  });
  for (const [guestId, groceries] of totalByGuest) {
    const limit = guestById.get(guestId)?.preference.maxBudgetCents;
    const total = groceries + (Object.hasOwn(initialCosts, guestId) ? initialCosts[guestId] : 0);
    if (limit !== undefined && total > limit) {
      broken.push(`${guestId} pays ${total} cents with a limit of ${limit}`);
    }
  }
  return broken;
}
