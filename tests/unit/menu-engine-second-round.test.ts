import { describe, expect, it } from "vitest";
import type { EarlierMenus, EventType, GeneratedPlan, Guest, Vote, VoteValue } from "@/lib/domain";
import { dishMatchesAllergens, evaluatePlanCoverage } from "@/lib/menu-engine/constraints";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { rateDishForGuest } from "@/lib/menu-engine/guest-satisfaction";
import { objectionsFromVotes } from "@/lib/menu-engine/vote-objections";
import { demoGuests, demoRoom, dishCatalog, eventTypes } from "@/lib/seed-data";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";
import { createSeededRandom } from "../../scripts/lib/measurement/seeded-random";
import { expectSameAnswer } from "../reference/compare-engines";

/** The menus with the votes a rule gives, the way the app reads them back for a next round. */
function afterVoting(menus: GeneratedPlan[], guests: Guest[], voteOf: (guest: Guest, menu: GeneratedPlan) => VoteValue): EarlierMenus {
  const voted = menus.map((menu, index) => ({
    dishes: menu.dishes,
    votes: guests.map((guest): Vote => ({
      id: `${index}-${guest.id}`,
      planId: String(index),
      guestId: guest.id,
      value: voteOf(guest, menu),
      createdAt: "2026-12-29T00:00:00.000Z",
      updatedAt: "2026-12-29T00:00:00.000Z"
    }))
  }));
  return { menus: voted, objections: objectionsFromVotes(voted) };
}

const plansFrom = (result: ReturnType<typeof generateMenuPlans>) => {
  if (result.kind !== "success") throw new Error(result.report.summary);
  return result.plans;
};
const keyOf = (plan: GeneratedPlan) => plan.dishes.map(({ dish }) => dish.id).sort().join("|");
const serves = (plan: GeneratedPlan, dishId: string) => plan.dishes.some(({ dish }) => dish.id === dishId);
const inputFor = (eventType: EventType, guests = demoGuests) => ({
  room: { ...demoRoom, eventType, totalBudgetCents: 25000 },
  guests,
  dishes: dishCatalog
});

describe("a dish a guest may object to", () => {
  it("counts as disliked, but only once and never as unsafe", () => {
    const rice = dishCatalog.find((dish) => dish.id === "steamed-rice")!;
    const guest = (likes: string[], dislikes: string[]): Guest => ({
      ...demoGuests[0],
      preference: { ...demoGuests[0].preference, dietType: "OMNIVORE", allergies: [], likes, dislikes }
    });
    expect(rateDishForGuest(rice, guest([], []))).toEqual({ safe: true, points: 4 });
    expect(rateDishForGuest(rice, guest([], []), true)).toEqual({ safe: true, points: 2 });
    expect(rateDishForGuest(rice, guest(["rice"], []), true)).toEqual({ safe: true, points: 4 });
    expect(rateDishForGuest(rice, guest([], ["rice"]), true)).toEqual({ safe: true, points: 2 });
  });
});

describe("the next round of menus", () => {
  it.each(eventTypes)("brings three %s menus the group has not seen", (eventType) => {
    const input = inputFor(eventType);
    const first = plansFrom(generateMenuPlans(input));
    const second = plansFrom(generateMenuPlans({ ...input, earlier: afterVoting(first, demoGuests, () => "VETO") }));
    expect(second).toHaveLength(3);
    expect(new Set([...first, ...second].map(keyOf)).size).toBe(6);
  });

  it("does not bring back the dish a guest keeps vetoing", () => {
    // Taylor does not say so in the preferences, but vetoes every Dinner with kimchi.
    const input = inputFor("DINNER");
    const hates = (plan: GeneratedPlan) => serves(plan, "kimchi-side");
    const first = plansFrom(generateMenuPlans(input));
    expect(first.every(hates)).toBe(true);
    const earlier = afterVoting(first, demoGuests, (guest, plan) => (guest.name === "Taylor" && hates(plan) ? "VETO" : "NEUTRAL"));
    const second = plansFrom(generateMenuPlans({ ...input, earlier }));
    expect(second.some((plan) => !hates(plan))).toBe(true);
  });

  it("keeps allergies, diets and the budget as hard rules whatever the votes say", () => {
    for (const eventType of eventTypes) {
      const input = inputFor(eventType);
      const first = plansFrom(generateMenuPlans(input));
      const second = plansFrom(generateMenuPlans({ ...input, earlier: afterVoting(first, demoGuests, () => "VETO") }));
      for (const plan of second) {
        const dishes = plan.dishes.map(({ dish }) => dish);
        for (const guest of demoGuests) {
          expect(dishes.flatMap((dish) => dishMatchesAllergens(dish, guest.preference.allergies))).toEqual([]);
        }
        expect(evaluatePlanCoverage(dishes, demoGuests).every((coverage) => coverage.covered)).toBe(true);
        expect(plan.estimatedCostCents).toBeLessThanOrEqual(25000);
      }
    }
  });

  it("returns an empty list once the group has seen every menu that fits", () => {
    const dishes = dishCatalog.filter((dish) =>
      ["black-bean-chili", "steamed-rice", "roasted-vegetables", "iced-tea", "lemonade"].includes(dish.id)
    );
    const input = { ...inputFor("DINNER", [demoGuests[0]]), dishes };
    const first = plansFrom(generateMenuPlans(input));
    expect(first).toHaveLength(2);
    expect(generateMenuPlans({ ...input, earlier: { menus: first, objections: new Map() } })).toEqual({ kind: "success", plans: [] });
  });

  it.each(eventTypes)("gives the same %s menus as trying everything, over three rounds of random votes", (eventType) => {
    let rounds = 0;
    // Trying everything is slow for Dinner, so it gets fewer rooms.
    for (const item of generateCases(eventType, eventType === "DINNER" ? 7 : 14, 91)) {
      const random = createSeededRandom(`votes-${item.id}`);
      const input = { room: item.room, guests: item.guests, dishes: dishCatalog };
      const first = generateMenuPlans(input);
      if (first.kind !== "success") continue;
      const seen = [...first.plans];
      const votes = new Map<string, VoteValue>();
      const voteOf = (guest: Guest, plan: GeneratedPlan) => {
        const key = `${guest.id} ${keyOf(plan)}`;
        votes.set(key, votes.get(key) ?? random.weighted([["VETO", 5], ["NEUTRAL", 3], ["LIKE", 2]]));
        return votes.get(key)!;
      };
      for (let round = 2; round <= 3; round += 1) {
        const earlier = afterVoting(seen, item.guests, voteOf);
        const answer = expectSameAnswer({ ...input, earlier }, `${item.id}, round ${round}`);
        if (answer.kind !== "success" || answer.plans.length === 0) break;
        rounds += 1;
        seen.push(...answer.plans);
        expect(new Set(seen.map(keyOf)).size, item.id).toBe(seen.length);
      }
    }
    expect(rounds).toBeGreaterThan(5);
  });
});
