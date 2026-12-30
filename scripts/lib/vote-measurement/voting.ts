/**
 * A made-up voting test for the rounds of menus.
 *
 * Every guest secretly dislikes one food that they did not write in their
 * preferences. They veto every menu that serves it in a main dish or a side they
 * could eat, and accept every other menu. The question is how many rounds a
 * group needs until one of its menus is vetoed by nobody.
 */
import type { Dish, EventType, GeneratedPlan, Guest, Vote } from "../../../src/lib/domain";
import { dishMatchesTerms, evaluateDishForGuest } from "../../../src/lib/menu-engine/constraints";
import { generateMenuPlans } from "../../../src/lib/menu-engine/generate-menu-plans";
import { objectionsFromVotes } from "../../../src/lib/menu-engine/vote-objections";
import { generateCases, workloadProfile, type MeasuredCase } from "../measurement/guest-groups";
import { createSeededRandom, seedFrom } from "../measurement/seeded-random";
import { rounded } from "../measurement/statistics";

/** As many rounds as the app allows: five rounds of three menus. */
export const ROUNDS = 5;

export const votingMethods = {
  /** What the app did before: the same three menus every time. */
  "same-again": "generating again, which brings the same menus",
  /** New menus, but the votes are ignored. */
  "new-menus": "new menus every round, ignoring the votes",
  /** The app: new menus, and a dish a guest may object to counts as disliked. */
  "votes-count": "new menus every round, learning from the vetoes (the app)"
} as const;
export type VotingMethod = keyof typeof votingMethods;

/** For every guest, the food they dislike without having said so. The same room always gives the same secrets. */
export function secretDislikes(item: MeasuredCase): Map<string, string> {
  const random = createSeededRandom(seedFrom("secret dislikes", item.seed));
  return new Map(
    item.guests.map((guest) => {
      const said = [...guest.preference.likes, ...guest.preference.dislikes];
      return [guest.id, random.sample(workloadProfile.foodWords.filter((word) => !said.includes(word)), 1)[0]];
    })
  );
}

/** Whether this guest vetoes every menu with this dish. A dish they cannot eat anyway does not bother them. */
export function bothers(dish: Dish, guest: Guest, secret: string): boolean {
  return (
    (dish.category === "MAIN" || dish.category === "SIDE") &&
    dishMatchesTerms(dish, [secret]).length > 0 &&
    evaluateDishForGuest(dish, guest).safe
  );
}

const vetoes = (plan: GeneratedPlan, guest: Guest, secrets: Map<string, string>): boolean =>
  plan.dishes.some(({ dish }) => bothers(dish, guest, secrets.get(guest.id)!));

function votesOn(plan: GeneratedPlan, guests: Guest[], secrets: Map<string, string>): Vote[] {
  return guests.map((guest) => ({
    id: guest.id,
    planId: plan.title,
    guestId: guest.id,
    value: vetoes(plan, guest, secrets) ? "VETO" : "NEUTRAL",
    createdAt: guest.createdAt,
    updatedAt: guest.updatedAt
  }));
}

export type VotingCase = {
  caseId: string;
  /** Whether any menu that fits this group would be vetoed by nobody. */
  possible: boolean;
  /** For each method, the round that brings the first menu nobody vetoes, or null when none of the rounds does. */
  foundInRound: Record<VotingMethod, number | null>;
};

/** Lets one group vote round after round. Null when the group gets no menu at all. */
export function measureVotingCase(item: MeasuredCase, dishes: Dish[]): VotingCase | null {
  const { room, guests } = item;
  const first = generateMenuPlans({ room, guests, dishes });
  if (first.kind !== "success") {
    return null;
  }
  const secrets = secretDislikes(item);
  // A menu nobody vetoes is a menu made only of dishes that bother nobody.
  const harmless = dishes.filter((dish) => !guests.some((guest) => bothers(dish, guest, secrets.get(guest.id)!)));
  const possible = generateMenuPlans({ room, guests, dishes: harmless }).kind === "success";

  const roundOfFirstGoodMenu = (method: VotingMethod): number | null => {
    const seen: Array<GeneratedPlan & { votes: Vote[] }> = [];
    let menus = first.plans;
    for (let round = 1; round <= ROUNDS; round += 1) {
      seen.push(...menus.map((plan) => ({ ...plan, votes: votesOn(plan, guests, secrets) })));
      if (menus.some((plan) => !guests.some((guest) => vetoes(plan, guest, secrets)))) {
        return round;
      }
      if (method === "same-again") {
        return null;
      }
      const next = generateMenuPlans({
        room,
        guests,
        dishes,
        earlier: { menus: seen, objections: method === "votes-count" ? objectionsFromVotes(seen) : new Map() }
      });
      if (next.kind !== "success" || next.plans.length === 0) {
        return null;
      }
      menus = next.plans;
    }
    return null;
  };

  return {
    caseId: item.id,
    possible,
    foundInRound: {
      "same-again": roundOfFirstGoodMenu("same-again"),
      "new-menus": roundOfFirstGoodMenu("new-menus"),
      "votes-count": roundOfFirstGoodMenu("votes-count")
    }
  };
}

export type VotingSummary = {
  roomsWithMenus: number;
  /** Rooms where a menu nobody would veto exists. The percentages below are of these rooms. */
  roomsWhereItIsPossible: number;
  /** For each method: in how many rooms such a menu was offered after 1, 2, ... rounds. */
  found: Record<VotingMethod, Array<{ rounds: number; rooms: number; percent: number | null }>>;
};

export function summarizeVoting(cases: VotingCase[]): VotingSummary {
  const possible = cases.filter((item) => item.possible);
  const byRound = (method: VotingMethod) =>
    Array.from({ length: ROUNDS }, (_, index) => {
      const rooms = possible.filter((item) => (item.foundInRound[method] ?? Infinity) <= index + 1).length;
      return { rounds: index + 1, rooms, percent: possible.length === 0 ? null : rounded((rooms * 100) / possible.length, 1) };
    });
  return {
    roomsWithMenus: cases.length,
    roomsWhereItIsPossible: possible.length,
    found: { "same-again": byRound("same-again"), "new-menus": byRound("new-menus"), "votes-count": byRound("votes-count") }
  };
}

export function measureVoting(eventType: EventType, dishes: Dish[], rooms: number, baseSeed: number): VotingCase[] {
  return generateCases(eventType, rooms, baseSeed).flatMap((item) => {
    const measured = measureVotingCase(item, dishes);
    return measured ? [measured] : [];
  });
}
