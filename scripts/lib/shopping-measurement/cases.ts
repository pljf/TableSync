import type { EventType, GeneratedShoppingItem, Guest, MenuPlan } from "../../../src/lib/domain";
import { generateMenuPlans } from "../../../src/lib/menu-engine/generate-menu-plans";
import { dishCatalog } from "../../../src/lib/seed-data";
import { potluckContributionCosts } from "../../../src/lib/shopping-engine/budget-summary";
import { generateShoppingList } from "../../../src/lib/shopping-engine/generate-shopping-list";
import { DEFAULT_BASE_SEED, generateCases, workloadProfile } from "../measurement/guest-groups";
import { createSeededRandom, seedFrom } from "../measurement/seeded-random";

/**
 * Made-up shopping lists for measuring the shopping split, identical on every run.
 *
 * Each list starts from one of the seeded rooms that the menu measurements use
 * (scripts/lib/measurement/guest-groups.ts). The app's own menu engine picks the
 * room's plans, and the app's own code turns the first plan into a shopping list
 * with a cost per item. Only the question "who buys what" is left open, which is
 * the question the shopping split answers.
 *
 * Two workloads use the same rooms and the same lists:
 *   - "as-generated": guests exactly as the room generator made them. Half of them
 *     gave no limit, so in most rooms some volunteer can take anything, every item
 *     can be placed, and only fairness is at stake.
 *   - "every-volunteer-limited": a guest who gave no limit gets one, drawn like the
 *     others'. Now the limits decide how many items and cents can be placed at all.
 */
export const shoppingWorkloads = ["as-generated", "every-volunteer-limited"] as const;
export type ShoppingWorkload = (typeof shoppingWorkloads)[number];

/**
 * The numbers this file adds to the made-up workload, in one place so a write-up
 * can quote them. They are choices, not statistics about real people.
 */
export const shoppingWorkloadProfile = {
  /** In a Potluck room, each dish of the plan is claimed with this probability, by a guest picked at random. */
  potluckClaimProbability: 0.5,
  /** The limit given to a guest without one in the "every-volunteer-limited" workload. */
  addedLimitCents: workloadProfile.guestBudget.cents
} as const;

/** One shopping list waiting to be split. */
export type MeasuredShoppingCase = {
  /** The id of the room it comes from, for example "DINNER-17". */
  id: string;
  eventType: EventType;
  /** The list as the app builds it, with nobody assigned yet. */
  items: GeneratedShoppingItem[];
  guests: Guest[];
  /** What claimed Potluck dishes already cost each guest. Empty outside Potluck. */
  initialCosts: Record<string, number>;
};

export type ShoppingCaseSet = {
  /** How many seeded rooms were looked at. */
  rooms: number;
  /** Rooms the menu engine found no plan for: there is no shopping list. */
  roomsWithoutPlan: number;
  /** Rooms with a plan where nobody can bring groceries: there is nobody to assign to. */
  roomsWithoutVolunteer: number;
  /** Potluck rooms where every dish is claimed: the shopping list is empty. */
  roomsWithoutGroceries: number;
  /** Everything else: a list with at least one item and at least one volunteer. */
  cases: MeasuredShoppingCase[];
};

/**
 * The shopping lists of the first `rooms` seeded rooms of one format.
 *
 * Every random choice made here has its own seeded source per room, so the
 * claimed dishes are the same in both workloads and never depend on other rooms.
 */
export function generateShoppingCases(
  eventType: EventType,
  rooms: number,
  workload: ShoppingWorkload,
  baseSeed: number = DEFAULT_BASE_SEED
): ShoppingCaseSet {
  const set: ShoppingCaseSet = { rooms, roomsWithoutPlan: 0, roomsWithoutVolunteer: 0, roomsWithoutGroceries: 0, cases: [] };
  for (const made of generateCases(eventType, rooms, baseSeed)) {
    const menus = generateMenuPlans({ room: made.room, guests: made.guests, dishes: dishCatalog });
    if (menus.kind !== "success") {
      set.roomsWithoutPlan += 1;
      continue;
    }

    let guests = made.guests;
    if (workload === "every-volunteer-limited") {
      const limits = createSeededRandom(seedFrom(baseSeed, "shopping-limit", made.id));
      const { min, max, step } = shoppingWorkloadProfile.addedLimitCents;
      guests = guests.map((guest) =>
        guest.preference.maxBudgetCents === undefined
          ? { ...guest, preference: { ...guest.preference, maxBudgetCents: min + step * limits.int(0, (max - min) / step) } }
          : guest);
    }
    if (!guests.some((guest) => guest.canBring)) {
      set.roomsWithoutVolunteer += 1;
      continue;
    }

    const claims = createSeededRandom(seedFrom(baseSeed, "shopping-claim", made.id));
    const dishes = menus.plans[0].dishes.map((entry) =>
      eventType === "POTLUCK" && claims.chance(shoppingWorkloadProfile.potluckClaimProbability)
        ? { ...entry, contributionGuestId: claims.pick(guests).id }
        : { ...entry });
    const plan: MenuPlan = {
      ...menus.plans[0],
      dishes,
      id: `${made.room.id}-plan`,
      roomId: made.room.id,
      status: "FINALIZED",
      votes: [],
      createdAt: made.room.createdAt,
      updatedAt: made.room.updatedAt
    };
    // Without guests the app's list builder merges ingredients and prices them, and assigns nobody.
    const items = generateShoppingList({ room: made.room, guests: [], plan });
    if (items.length === 0) {
      set.roomsWithoutGroceries += 1;
      continue;
    }
    set.cases.push({ id: made.id, eventType, items, guests, initialCosts: potluckContributionCosts(made.room, plan) });
  }
  return set;
}
