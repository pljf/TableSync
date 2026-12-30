import { describe, expect, it } from "vitest";
import { dishCatalog, eventTypes } from "@/lib/seed-data";
import { DEFAULT_BASE_SEED } from "../../scripts/lib/measurement/guest-groups";
import { addedDishes, measureNoMenu, summarizeNoMenu, type NoMenuCase } from "../../scripts/lib/no-menu-measurement/no-menu";

const fewerDishes = dishCatalog.filter((dish) => !addedDishes.includes(dish.id));

describe("measuring rooms without a menu", () => {
  it("only leaves out dishes that exist", () => {
    expect(fewerDishes).toHaveLength(dishCatalog.length - addedDishes.length);
  });

  it("gives every room without a menu one reason, and finds no need that rules everything out with all dishes", () => {
    for (const eventType of eventTypes) {
      const before = measureNoMenu(eventType, fewerDishes, 30, DEFAULT_BASE_SEED);
      const now = measureNoMenu(eventType, dishCatalog, 30, DEFAULT_BASE_SEED);
      for (const cases of [before, now]) {
        const { results } = summarizeNoMenu(cases);
        expect(results.withMenu + results.withoutMenu).toBe(30);
        expect(results.onlyTheBudgetIsTooLow + results.needsLeaveNoMenuAtAnyPrice).toBe(results.withoutMenu);
        const { one, two, three, more } = results.needsInTheReason;
        expect(one + two + three + more).toBe(results.needsLeaveNoMenuAtAnyPrice);
      }
      expect(now.some((item) => item.reason === "needs"), eventType).toBe(false);
      // More dishes never take a menu away.
      before.forEach((item, index) => expect(item.reason !== null || now[index].reason === null, eventType).toBe(true));
    }
    expect(measureNoMenu("HOTPOT", fewerDishes, 30, DEFAULT_BASE_SEED).some((item) => item.reason === "needs")).toBe(true);
  });

  it("adds rooms up and times the reports", () => {
    const room = (item: Partial<NoMenuCase>): NoMenuCase => ({ reason: null, needsInReason: null, otherFormats: null, explainMs: null, ...item });
    expect(summarizeNoMenu([
      room({}),
      room({ reason: "budget", otherFormats: 0, explainMs: 4 }),
      room({ reason: "needs", needsInReason: 1, otherFormats: 2, explainMs: 8 }),
      room({ reason: "needs", needsInReason: 5, otherFormats: 0, explainMs: 3 })
    ])).toEqual({
      results: {
        rooms: 4, withMenu: 1, withoutMenu: 3, onlyTheBudgetIsTooLow: 1, needsLeaveNoMenuAtAnyPrice: 2,
        needsInTheReason: { one: 1, two: 0, three: 0, more: 1 }, anotherFormatHasAMenu: 1
      },
      timing: { reports: 3, medianMs: 4, p95Ms: 8, maxMs: 8 }
    });
    expect(summarizeNoMenu([room({})]).timing).toEqual({ reports: 0, medianMs: null, p95Ms: null, maxMs: null });
  });

  it("uses the clock it is given", () => {
    let time = 0;
    const cases = measureNoMenu("DINNER", fewerDishes, 30, DEFAULT_BASE_SEED, () => (time += 5));
    expect(cases.filter((item) => item.reason !== null).every((item) => item.explainMs === 5)).toBe(true);
  });
});
