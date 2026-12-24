import { describe, expect, it } from "vitest";
import { evaluateDishForGuest } from "@/lib/menu-engine/constraints";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { dishCatalog, eventTypes } from "@/lib/seed-data";
import { catalogVariation, scaleCatalog } from "../../scripts/lib/measurement/catalogs";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";

const tripled = scaleCatalog(dishCatalog, 3);
const originalOf = (variantId: string) => dishCatalog.find((dish) => dish.id === variantId.replace(/-v\d+$/, ""))!;
const variants = tripled.slice(dishCatalog.length);

describe("larger made-up dish catalogs", () => {
  it("returns the catalog itself at size 1 and rejects sizes that are not whole numbers of 1 or more", () => {
    expect(scaleCatalog(dishCatalog, 1)).toEqual(dishCatalog);
    expect(() => scaleCatalog(dishCatalog, 0)).toThrow(RangeError);
    expect(() => scaleCatalog(dishCatalog, 1.5)).toThrow(RangeError);
  });

  it("multiplies the number of dishes and keeps every id unique", () => {
    expect(tripled).toHaveLength(dishCatalog.length * 3);
    expect(new Set(tripled.map((dish) => dish.id)).size).toBe(tripled.length);
    expect(new Set(tripled.map((dish) => dish.name)).size).toBe(tripled.length);
  });

  it("starts with the untouched originals and nests smaller catalogs inside larger ones", () => {
    const before = structuredClone(dishCatalog);
    const scaled = scaleCatalog(dishCatalog, 4);
    expect(dishCatalog).toEqual(before);
    expect(scaled.slice(0, dishCatalog.length).every((dish, index) => dish === dishCatalog[index])).toBe(true);
    expect(scaled.slice(0, dishCatalog.length * 2)).toEqual(scaleCatalog(dishCatalog, 2));
  });

  it("builds the same variants for the same seed and different ones for another seed", () => {
    expect(scaleCatalog(dishCatalog, 3)).toEqual(tripled);
    expect(scaleCatalog(dishCatalog, 3, 1).map((dish) => dish.estimatedCostCents)).not.toEqual(
      scaleCatalog(dishCatalog, 3, 2).map((dish) => dish.estimatedCostCents)
    );
  });

  it("changes only the id, name, price and preparation time of a variant", () => {
    for (const variant of variants) {
      const original = originalOf(variant.id);
      expect(variant).toEqual({
        ...original,
        id: variant.id,
        name: variant.name,
        estimatedCostCents: variant.estimatedCostCents,
        prepTimeMinutes: variant.prepTimeMinutes
      });
      expect(variant.name.startsWith(original.name)).toBe(true);
    }
  });

  it("keeps prices and preparation times inside the stated limits, and really varies them", () => {
    const { cost, prepTime } = catalogVariation;
    for (const variant of variants) {
      const original = originalOf(variant.id);
      expect(variant.estimatedCostCents % cost.stepCents).toBe(0);
      expect(variant.estimatedCostCents).toBeGreaterThanOrEqual(cost.minimumCents);
      expect(variant.estimatedCostCents).toBeGreaterThanOrEqual(original.estimatedCostCents * cost.minFactor - cost.stepCents / 2);
      expect(variant.estimatedCostCents).toBeLessThanOrEqual(original.estimatedCostCents * cost.maxFactor + cost.stepCents / 2);
      expect(variant.prepTimeMinutes).toBeGreaterThanOrEqual(
        Math.max(prepTime.minimumMinutes, Math.round(original.prepTimeMinutes * prepTime.minFactor))
      );
      expect(variant.prepTimeMinutes).toBeLessThanOrEqual(
        Math.max(prepTime.minimumMinutes, Math.round(original.prepTimeMinutes * prepTime.maxFactor))
      );
    }
    expect(variants.some((variant) => variant.estimatedCostCents !== originalOf(variant.id).estimatedCostCents)).toBe(true);
    expect(variants.some((variant) => variant.prepTimeMinutes !== originalOf(variant.id).prepTimeMinutes)).toBe(true);
  });

  it("leaves every guest's safety answer the same as for the original dish", () => {
    const guests = eventTypes.flatMap((eventType) => generateCases(eventType, 5)).flatMap((item) => item.guests);
    for (const variant of variants) {
      const original = originalOf(variant.id);
      for (const guest of guests) {
        expect(evaluateDishForGuest(variant, guest).safe).toBe(evaluateDishForGuest(original, guest).safe);
      }
    }
  });

  it.each(eventTypes)("gives %s three times as many dishes to choose from", (eventType) => {
    const supports = (dishes: typeof dishCatalog) => dishes.filter((dish) => dish.supportedEventTypes.includes(eventType)).length;
    expect(supports(tripled)).toBe(supports(dishCatalog) * 3);
  });

  it("still produces a normal engine answer on a doubled catalog", () => {
    const doubled = scaleCatalog(dishCatalog, 2);
    for (const item of generateCases("BRUNCH", 5)) {
      const result = generateMenuPlans({ room: item.room, guests: item.guests, dishes: doubled });
      expect(["success", "no-solution"]).toContain(result.kind);
      if (result.kind === "success") {
        expect(result.plans.length).toBeGreaterThan(0);
        expect(result.plans.every((plan) => plan.dishes.every(({ dish }) => doubled.includes(dish)))).toBe(true);
      }
    }
  });
});
