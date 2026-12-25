import { describe, expect, it } from "vitest";
import type { EventType } from "@/lib/domain";
import { dishMatchesAllergens, dishMatchesTerms } from "@/lib/menu-engine/constraints";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { dishCatalog, eventTypes } from "@/lib/seed-data";
import { DEFAULT_BASE_SEED, generateCase, generateCases, workloadProfile } from "../../scripts/lib/measurement/guest-groups";

const manyCases = eventTypes.flatMap((eventType) => generateCases(eventType, 60));
const manyGuests = manyCases.flatMap((item) => item.guests);

describe("made-up guest groups for measurements", () => {
  it("rebuilds exactly the same case from the same format, number and seed", () => {
    expect(generateCase("DINNER", 17)).toEqual(generateCase("DINNER", 17));
    expect(generateCase("DINNER", 17)).toEqual(generateCase("DINNER", 17, DEFAULT_BASE_SEED));
    expect(generateCase("DINNER", 17)).not.toEqual(generateCase("DINNER", 18));
    expect(generateCase("DINNER", 17).guests).not.toEqual(generateCase("HOTPOT", 17).guests);
    expect(generateCase("DINNER", 17, 1).guests).not.toEqual(generateCase("DINNER", 17, 2).guests);
  });

  it("does not change earlier cases when more cases are requested", () => {
    expect(generateCases("BBQ", 25).slice(0, 10)).toEqual(generateCases("BBQ", 10));
  });

  it.each(eventTypes)("builds %s rooms the app itself would accept", (eventType: EventType) => {
    for (const item of generateCases(eventType, 60)) {
      expect(item.room.eventType).toBe(eventType);
      expect(item.guests.length).toBeGreaterThanOrEqual(workloadProfile.guestCount.min);
      expect(item.guests.length).toBeLessThanOrEqual(workloadProfile.guestCount.max);
      // The room form accepts 2 to 50 expected guests.
      expect(item.room.expectedGuests).toBeGreaterThanOrEqual(Math.max(2, item.guests.length));
      expect(item.room.expectedGuests).toBeLessThanOrEqual(50);
      if (item.room.totalBudgetCents !== undefined) {
        expect(Number.isInteger(item.room.totalBudgetCents)).toBe(true);
        expect(item.room.totalBudgetCents).toBeGreaterThan(0);
      }
      expect(new Set(item.guests.map((guest) => guest.id)).size).toBe(item.guests.length);
      expect(new Set(item.guests.map((guest) => guest.name)).size).toBe(item.guests.length);
      expect(item.guests.filter((guest) => guest.isHostGuest)).toHaveLength(1);
      expect(item.guests.every((guest) => guest.roomId === item.room.id && guest.preference.guestId === guest.id)).toBe(true);
    }
  });

  it("keeps each guest's likes, dislikes and restrictions consistent", () => {
    for (const guest of manyGuests) {
      const { likes, dislikes, allergies, dietType, maxBudgetCents } = guest.preference;
      expect(likes.filter((word) => dislikes.includes(word))).toEqual([]);
      expect(new Set(likes).size).toBe(likes.length);
      expect(new Set(dislikes).size).toBe(dislikes.length);
      expect(new Set(allergies).size).toBe(allergies.length);
      if (dietType === "VEGETARIAN" || dietType === "VEGAN") {
        expect(likes.filter((word) => ["chicken", "beef", "salmon", "shrimp", "seafood"].includes(word))).toEqual([]);
      }
      if (allergies.includes("shellfish")) {
        expect(likes).not.toContain("shrimp");
      }
      if (maxBudgetCents !== undefined) {
        expect(maxBudgetCents).toBeGreaterThanOrEqual(workloadProfile.guestBudget.cents.min);
        expect(maxBudgetCents).toBeLessThanOrEqual(workloadProfile.guestBudget.cents.max);
      }
    }
  });

  it("covers every diet, spice level and kind of budget across the workload", () => {
    expect(new Set(manyGuests.map((guest) => guest.preference.dietType)).size).toBe(workloadProfile.dietWeights.length);
    expect(new Set(manyGuests.map((guest) => guest.preference.spiceLevel)).size).toBe(workloadProfile.spiceWeights.length);
    expect(manyGuests.some((guest) => guest.preference.allergies.length === 1)).toBe(true);
    expect(manyGuests.some((guest) => guest.preference.allergies.length === 2)).toBe(true);
    expect(manyGuests.some((guest) => guest.preference.maxBudgetCents === undefined)).toBe(true);
    expect(manyGuests.some((guest) => guest.preference.maxBudgetCents !== undefined)).toBe(true);
    expect(manyGuests.some((guest) => guest.canBring) && manyGuests.some((guest) => !guest.canBring)).toBe(true);
    expect(manyCases.some((item) => item.room.totalBudgetCents === undefined)).toBe(true);
    expect(manyCases.some((item) => item.room.totalBudgetCents !== undefined)).toBe(true);
    expect(manyCases.some((item) => item.room.expectedGuests! > item.guests.length)).toBe(true);
  });

  it("only uses food words and allergies that some dish in the catalog can match", () => {
    for (const word of workloadProfile.foodWords) {
      expect(dishCatalog.some((dish) => dishMatchesTerms(dish, [word]).length > 0), `no dish matches "${word}"`).toBe(true);
    }
    for (const allergy of workloadProfile.allergy.terms) {
      expect(dishCatalog.some((dish) => dishMatchesAllergens(dish, [allergy]).length > 0), `no dish contains "${allergy}"`).toBe(true);
    }
  });

  it.each(eventTypes)("gives the %s engine both solvable and unsolvable rooms", (eventType: EventType) => {
    const outcomes = generateCases(eventType, 30).map(
      (item) => generateMenuPlans({ room: item.room, guests: item.guests, dishes: dishCatalog }).kind
    );
    expect(outcomes).toContain("success");
    expect(outcomes).toContain("no-solution");
  });
});
