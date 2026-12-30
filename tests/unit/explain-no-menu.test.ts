import { describe, expect, it } from "vitest";
import { explainNoMenu } from "@/lib/menu-engine/explain-no-menu";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { demoGuests, demoRoom, dishCatalog, eventTypes } from "@/lib/seed-data";

const cannotEatRice = demoGuests.map((guest) =>
  guest.name === "Sam" ? { ...guest, preference: { ...guest.preference, allergies: ["rice"] } } : guest
);

describe("what a group learns when no menu fits", () => {
  it("names the need, and only formats that have a menu for the same guests and budget", () => {
    const input = { room: { ...demoRoom, eventType: "HOTPOT" as const, totalBudgetCents: 9000 }, guests: cannotEatRice, dishes: dishCatalog };
    expect(generateMenuPlans(input).kind).toBe("no-solution");
    const { blockers, otherFormats } = explainNoMenu(input);
    expect(blockers).toMatchObject([{ needs: [{ allergy: "rice", guestNames: ["Sam"] }], part: "staple", left: 0 }]);

    expect(otherFormats.length).toBeGreaterThan(0);
    for (const eventType of eventTypes.filter((type) => type !== "HOTPOT")) {
      const result = generateMenuPlans({ ...input, room: { ...input.room, eventType } });
      const found = otherFormats.find((format) => format.eventType === eventType);
      expect(found?.estimatedCostCents, eventType).toBe(result.kind === "success" ? result.plans[0].estimatedCostCents : undefined);
      expect(found?.estimatedCostCents ?? 0).toBeLessThanOrEqual(9000);
    }
  });

  it("does not suggest a format that is over the budget too", () => {
    const input = { room: { ...demoRoom, totalBudgetCents: 100 }, guests: demoGuests, dishes: dishCatalog };
    expect(explainNoMenu(input)).toEqual({ blockers: [], otherFormats: [] });
  });
});
