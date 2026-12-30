import { describe, expect, it } from "vitest";
import { castVote, changeGrocery, chooseMenu, chosenMenu, currentMenus, describeChange, findNewMenus, planGathering, startOver } from "@/lib/example/gathering";
import { experiments, nextDay, sampleGatherings, sampleGuests, withNeeds } from "@/lib/example/sample-gatherings";
import { evaluatePlanCoverage } from "@/lib/menu-engine/constraints";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { demoRoom, dishCatalog, eventTypes } from "@/lib/seed-data";

const today = new Date(2026, 11, 29);
const [supper, brunch, potluck] = sampleGatherings(today).map(planGathering);
const titles = (gathering: typeof supper) => currentMenus(gathering).map((menu) => menu.title);

describe("the interactive example", () => {
  it("offers exactly the menus that the app would offer", () => {
    for (const gathering of [supper, brunch, potluck]) {
      const { eventType, budgetCents, guests } = gathering;
      const room = { ...demoRoom, eventType, totalBudgetCents: budgetCents, expectedGuests: guests.length };
      const result = generateMenuPlans({ room, guests, dishes: dishCatalog });
      expect(currentMenus(gathering).map(({ dishes, estimatedCostCents }) => ({ dishes, estimatedCostCents }))).toEqual(
        result.kind === "success" ? result.plans.map(({ dishes, estimatedCostCents }) => ({ dishes, estimatedCostCents })) : "no menus"
      );
      expect(currentMenus(gathering)).toHaveLength(3);
      expect(gathering.menusBuilt).toBeGreaterThan(0);
    }
  });

  it("works the menus out again when somebody's needs change, and says what that did", () => {
    const vegan = planGathering({ ...supper, guests: withNeeds(supper.guests, "Alex", { dietType: "VEGAN" }) });
    expect(titles(vegan)).not.toEqual(titles(supper));
    for (const menu of currentMenus(vegan)) {
      expect(evaluatePlanCoverage(menu.dishes.map(({ dish }) => dish), vegan.guests).every((guest) => guest.covered)).toBe(true);
    }
    expect(describeChange(supper, vegan)).toMatch(/^(All menus are|[12] of 3 menus (is|are)) new\.$/);
    expect(describeChange(supper, planGathering(supper))).toBe("The menus stay the same.");
  });

  it("explains why nothing fits, and offers something that does", () => {
    const [vegan, cheapBarbecue, hotpot] = experiments.map(({ change }) => planGathering({ ...supper, ...change(supper) }));
    expect(currentMenus(vegan)).toHaveLength(3);

    expect(currentMenus(cheapBarbecue)).toEqual([]);
    expect(cheapBarbecue.report?.blockers).toEqual([]);
    expect(cheapBarbecue.report?.closestOverBudgetPlan?.budgetCents).toBe(5500);
    expect(cheapBarbecue.report?.otherFormats?.map((format) => format.eventType)).toContain("DINNER");

    expect(hotpot.report?.blockers).toMatchObject([{ needs: [{ allergy: "rice", guestNames: ["Morgan"] }], part: "staple" }]);
    expect(hotpot.report?.otherFormats?.map((format) => format.eventType)).toContain("DINNER");
    expect(hotpot.groceries).toEqual([]);
    expect(describeChange(supper, hotpot)).toContain("no menu fits any more");
    // Another change can bring the menus back.
    expect(currentMenus(planGathering({ ...hotpot, eventType: "DINNER" }))).toHaveLength(3);
    expect(planGathering({ ...hotpot, eventType: "DINNER" }).report).toBeUndefined();
  });

  it("can go back to how it was set up, after any number of changes", () => {
    let changed = supper;
    for (const { change } of experiments) changed = planGathering({ ...changed, ...change(changed) });
    expect(changed).toMatchObject({ eventType: "HOTPOT", budgetCents: 5500 });
    expect(startOver(chooseMenu(castVote(changed, "any", "LIKE")))).toEqual(supper);
  });

  it("finds new menus after a veto and keeps the earlier ones with their votes", () => {
    const [first] = currentMenus(supper);
    const voted = castVote(castVote(supper, first.id, "LIKE"), first.id, "VETO", "Too heavy");
    expect(currentMenus(voted)[0].votes).toMatchObject([{ guestId: supper.guests[0].id, value: "VETO", reason: "Too heavy" }]);
    const next = findNewMenus(voted);
    expect(next.rounds).toHaveLength(2);
    expect(next.rounds[0]).toEqual(voted.rounds[0]);
    const seen = new Set(voted.rounds[0].map((menu) => menu.id));
    expect(currentMenus(next).some((menu) => seen.has(menu.id))).toBe(false);
  });

  it("stops when the group has seen everything", () => {
    // One menu costs exactly the budget, so there is nothing else to find.
    const cheapest = Math.min(...currentMenus(planGathering({ ...brunch, budgetCents: undefined })).map((menu) => menu.estimatedCostCents));
    let gathering = planGathering({ ...brunch, budgetCents: cheapest });
    for (let round = 0; round < 60 && findNewMenus(gathering) !== gathering; round += 1) gathering = findNewMenus(gathering);
    expect(findNewMenus(gathering)).toBe(gathering);
  });

  it("splits the shopping for the first menu, and again for the chosen one", () => {
    const [first, second] = currentMenus(supper);
    const cost = (groceries: typeof supper.groceries) => groceries.reduce((sum, item) => sum + (item.estimatedCostCents ?? 0), 0);
    expect(cost(supper.groceries)).toBe(first.estimatedCostCents);
    expect(new Set(supper.groceries.map((item) => item.id)).size).toBe(supper.groceries.length);
    for (const { id, canBring, preference } of supper.guests) {
      const share = cost(supper.groceries.filter((item) => item.assignedToGuestId === id));
      expect(share).toBeLessThanOrEqual(canBring ? (preference.maxBudgetCents ?? Infinity) : 0);
    }

    const chosen = chooseMenu(supper, second.id);
    expect(chosenMenu(chosen)?.title).toBe(second.title);
    expect(cost(chosen.groceries)).toBe(second.estimatedCostCents);
    expect(chosenMenu(chooseMenu(chosen))).toBeUndefined();

    const [item] = chosen.groceries;
    const changed = changeGrocery(changeGrocery(chosen, item.id, { checked: true }), item.id, { assignedToGuestId: undefined });
    expect(changed.groceries[0]).toMatchObject({ id: item.id, checked: true, assignedToGuestId: undefined });
    expect(changed.groceries.slice(1)).toEqual(chosen.groceries.slice(1));
  });

  it("has menus for every format and group size of the example form", () => {
    for (const eventType of eventTypes) {
      for (const count of [2, 9, 30]) {
        const gathering = planGathering({ ...supper, eventType, budgetCents: undefined, guests: sampleGuests("new", count) });
        expect(currentMenus(gathering), `${eventType} for ${count}`).toHaveLength(3);
        expect(gathering.guests).toHaveLength(count);
      }
    }
  });

  it("never lies in the past", () => {
    expect(sampleGatherings(today).map((gathering) => gathering.date)).toEqual(["2027-01-09", "2027-01-10", "2027-01-16"]);
    expect(nextDay(new Date(2027, 0, 9), 6, 0)).toBe("2027-01-09");
    expect(nextDay(new Date(2027, 0, 10), 6, 0)).toBe("2027-01-16");
  });
});
