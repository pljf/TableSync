import { describe, expect, it } from "vitest";
import type { Dish, EventType, GeneratedPlan, Guest } from "@/lib/domain";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { courseSatisfaction } from "@/lib/menu-engine/guest-satisfaction";
import { dishCatalog, eventTypes } from "@/lib/seed-data";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";
import { generateMenuPlansExhaustive } from "../reference/exhaustive-menu-plans";

/**
 * What ranking by the least satisfied guest promises, checked against the
 * original engine (tests/reference/exhaustive-menu-plans.ts), which ranked menus
 * by an average of hand-weighted dish scores.
 */
const roomsPerFormat = (eventType: EventType) => (eventType === "DINNER" ? 40 : 60);
const dishesOf = (plan: GeneratedPlan): Dish[] => plan.dishes.map(({ dish }) => dish);
const satisfactionOf = (eventType: EventType, plan: GeneratedPlan, guests: Guest[]) =>
  courseSatisfaction(eventType, dishesOf(plan), guests);
const lowestPoints = (eventType: EventType, plan: GeneratedPlan, guests: Guest[]) =>
  Math.min(...satisfactionOf(eventType, plan, guests).guests.map((guest) => guest.points));
const totalPoints = (eventType: EventType, plan: GeneratedPlan, guests: Guest[]) =>
  satisfactionOf(eventType, plan, guests).guests.reduce((sum, guest) => sum + guest.points, 0);

describe("ranking menus by the least satisfied guest", () => {
  it.each(eventTypes)("keeps every hard rule: %s rooms get a plan exactly when they did before", (eventType) => {
    let withPlans = 0;
    let without = 0;
    for (const item of generateCases(eventType, roomsPerFormat(eventType))) {
      const input = { room: item.room, guests: item.guests, dishes: dishCatalog };
      const before = generateMenuPlansExhaustive(input);
      const now = generateMenuPlans(input);
      expect(now.kind, item.id).toBe(before.kind);
      if (now.kind === "no-solution" && before.kind === "no-solution") {
        without += 1;
        // The same reasons, and the same price for the cheapest menu that would work.
        expect(now.report.issues, item.id).toEqual(before.report.issues);
        expect(now.report.closestOverBudgetPlan?.estimatedCostCents, item.id).toBe(
          before.report.closestOverBudgetPlan?.estimatedCostCents
        );
      } else {
        withPlans += 1;
      }
    }
    expect(withPlans).toBeGreaterThan(0);
    expect(without).toBeGreaterThan(0);
  });

  it.each(eventTypes)("never leaves the least satisfied %s guest worse off than the original ranking did", (eventType) => {
    let better = 0;
    let compared = 0;
    for (const item of generateCases(eventType, roomsPerFormat(eventType))) {
      const input = { room: item.room, guests: item.guests, dishes: dishCatalog };
      const before = generateMenuPlansExhaustive(input);
      const now = generateMenuPlans(input);
      if (before.kind !== "success" || now.kind !== "success" || item.guests.length === 0) {
        continue;
      }
      compared += 1;
      const lowestBefore = lowestPoints(eventType, before.plans[0], item.guests);
      const lowestNow = lowestPoints(eventType, now.plans[0], item.guests);
      expect(lowestNow, item.id).toBeGreaterThanOrEqual(lowestBefore);
      if (lowestNow === lowestBefore) {
        // With the least satisfied guest equally well off, all guests together are at least as well off.
        expect(totalPoints(eventType, now.plans[0], item.guests), item.id).toBeGreaterThanOrEqual(
          totalPoints(eventType, before.plans[0], item.guests)
        );
      } else {
        better += 1;
      }
    }
    expect(compared).toBeGreaterThan(10);
    // Hotpot's small catalog leaves little room, so "better somewhere" is checked over all formats below.
    expect(better).toBeGreaterThanOrEqual(0);
  });

  it("makes the least satisfied guest strictly better off in some rooms", () => {
    let better = 0;
    for (const eventType of eventTypes) {
      for (const item of generateCases(eventType, 30)) {
        const input = { room: item.room, guests: item.guests, dishes: dishCatalog };
        const before = generateMenuPlansExhaustive(input);
        const now = generateMenuPlans(input);
        if (before.kind === "success" && now.kind === "success" && item.guests.length > 0) {
          better += lowestPoints(eventType, now.plans[0], item.guests) > lowestPoints(eventType, before.plans[0], item.guests) ? 1 : 0;
        }
      }
    }
    expect(better).toBeGreaterThan(5);
  });

  it.each(eventTypes)("stores a score with each %s plan that says what its guests get", (eventType) => {
    let plans = 0;
    for (const item of generateCases(eventType, 25)) {
      const result = generateMenuPlans({ room: item.room, guests: item.guests, dishes: dishCatalog });
      if (result.kind !== "success") {
        continue;
      }
      for (const plan of result.plans) {
        plans += 1;
        const satisfaction = satisfactionOf(eventType, plan, item.guests);
        // Least satisfied guest in tenths of a percent, times 1,000, plus the average in tenths of a percent.
        expect(plan.score, `${item.id}: ${plan.title}`).toBe(
          Math.round(satisfaction.lowest * 10) * 1000 + Math.round(satisfaction.average * 10)
        );
      }
    }
    expect(plans).toBeGreaterThan(0);
  });

  it.each(eventTypes)("gives the same %s plans whatever order the dishes and the guests are listed in", (eventType) => {
    for (const item of generateCases(eventType, 12)) {
      const usual = generateMenuPlans({ room: item.room, guests: item.guests, dishes: dishCatalog });
      const reversed = generateMenuPlans({
        room: item.room,
        guests: [...item.guests].reverse(),
        dishes: [...dishCatalog].reverse()
      });
      if (usual.kind === "success") {
        // Warnings and reports name guests in the order they were given, so warnings are compared sorted.
        const sorted = (plans: GeneratedPlan[]) =>
          plans.map((plan) => ({ ...plan, warnings: [...plan.warnings].sort((a, b) => a.message.localeCompare(b.message)) }));
        expect(reversed.kind, item.id).toBe("success");
        if (reversed.kind === "success") {
          expect(sorted(reversed.plans), item.id).toEqual(sorted(usual.plans));
        }
        continue;
      }
      expect(reversed.kind, item.id).toBe("no-solution");
      if (reversed.kind === "no-solution") {
        expect(reversed.report.issues.map((issue) => issue.code), item.id).toEqual(usual.report.issues.map((issue) => issue.code));
        expect(reversed.report.closestOverBudgetPlan?.estimatedCostCents, item.id).toBe(
          usual.report.closestOverBudgetPlan?.estimatedCostCents
        );
        expect([...(reversed.report.closestOverBudgetPlan?.dishNames ?? [])].sort(), item.id).toEqual(
          [...(usual.report.closestOverBudgetPlan?.dishNames ?? [])].sort()
        );
      }
    }
  });
});
