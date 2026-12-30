import { describe, expect, it } from "vitest";
import type { Dish, EventType } from "@/lib/domain";
import { dishCatalog, eventTypes } from "@/lib/seed-data";
import { scaleCatalog } from "../../scripts/lib/measurement/catalogs";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";
import { createSeededRandom, seedFrom } from "../../scripts/lib/measurement/seeded-random";
import { expectSameAnswer, newTally, smallEnoughToDouble, twinsOf, variantsOf } from "../reference/compare-engines";

const slotFormats: EventType[] = ["HOTPOT", "POTLUCK", "BBQ", "PICNIC", "BRUNCH", "OTHER"];
const dinner = (category: Dish["category"]) =>
  dishCatalog.filter((dish) => dish.supportedEventTypes.includes("DINNER") && dish.category === category);

/**
 * The same comparison as menu-engine-equivalence.test.ts, branch and bound
 * against trying everything, on catalogs chosen to be harder than the real
 * one: larger, full of exact ties, with holes in them, and with dishes that
 * fit two slots at once.
 * Dinner gets smaller additions than the other formats because trying
 * everything is slow on a fully doubled Dinner catalog.
 */
describe("the menu engine matches the try-everything reference on harder catalogs", () => {
  it.each(slotFormats)("for %s on a catalog twice the size", (eventType) => {
    const doubled = scaleCatalog(smallEnoughToDouble(eventType), 2);
    const tally = newTally();
    for (const item of generateCases(eventType, 4, 21)) {
      expectSameAnswer({ room: item.room, guests: item.guests, dishes: doubled }, `${item.id} on the doubled catalog`, tally);
    }
    expect(tally.plans).toBeGreaterThan(0);
  });

  it("for Dinner with twice as many mains, and with twice as many sides and desserts", () => {
    const moreMains = [...dishCatalog, ...variantsOf(dinner("MAIN"), 1)];
    const moreSides = [...dishCatalog, ...variantsOf([...dinner("SIDE"), ...dinner("DESSERT")], 1)];
    const tally = newTally();
    for (const item of generateCases("DINNER", 3, 21)) {
      expectSameAnswer({ room: item.room, guests: item.guests, dishes: moreMains }, `${item.id} with more mains`, tally);
      expectSameAnswer({ room: item.room, guests: item.guests, dishes: moreSides }, `${item.id} with more sides and desserts`, tally);
    }
    expect(tally.plans).toBeGreaterThan(0);
  });

  it.each(slotFormats)("for %s when every dish has an identical twin, so menus tie everywhere", (eventType) => {
    const dishes = smallEnoughToDouble(eventType);
    const withTwins = [...dishes, ...twinsOf(dishes)];
    const tally = newTally();
    for (const item of generateCases(eventType, 4, 33)) {
      expectSameAnswer({ room: item.room, guests: item.guests, dishes: withTwins }, `${item.id} with twins`, tally);
    }
    expect(tally.plans).toBeGreaterThan(0);
  });

  it("for Dinner when mains, or sides and drinks, have identical twins", () => {
    const twinMains = [...dishCatalog, ...twinsOf(dinner("MAIN"))];
    const twinSidesAndDrinks = [...dishCatalog, ...twinsOf([...dinner("SIDE").slice(0, 4), ...dinner("DRINK")])];
    for (const item of generateCases("DINNER", 2, 33)) {
      expectSameAnswer({ room: item.room, guests: item.guests, dishes: twinMains }, `${item.id} with twin mains`);
      expectSameAnswer({ room: item.room, guests: item.guests, dishes: twinSidesAndDrinks }, `${item.id} with twin sides and drinks`);
    }
  });

  it.each(eventTypes)("for %s when a random part of the catalog is missing", (eventType) => {
    const tally = newTally();
    generateCases(eventType, 30, 47).forEach((item, index) => {
      const random = createSeededRandom(seedFrom("missing dishes", eventType, index));
      const keepShare = 0.55 + 0.4 * random.next();
      const partial = dishCatalog.filter(() => random.chance(keepShare));
      expectSameAnswer({ room: item.room, guests: item.guests, dishes: partial }, `${item.id} with ${partial.length} dishes`, tally);
    });
    expect(tally.plans).toBeGreaterThan(0);
    expect(tally.noSolution).toBeGreaterThan(0);
  });

  it("for Brunch when the same sides can fill both the savory and the fruit slot", () => {
    const bothSlots = dishCatalog.map((dish) =>
      dish.supportedEventTypes.includes("BRUNCH") && dish.category === "SIDE"
        ? { ...dish, tags: [...new Set([...dish.tags, "savory", "fruit"])] }
        : dish
    );
    const tally = newTally();
    for (const item of generateCases("BRUNCH", 12, 59)) {
      expectSameAnswer({ room: item.room, guests: item.guests, dishes: bothSlots }, `${item.id} with shared slots`, tally);
    }
    expect(tally.plans).toBeGreaterThan(0);
  });

  it.each(eventTypes)("for %s when every dish costs the same, so only preferences separate the menus", (eventType) => {
    const flatPrices = dishCatalog.map((dish) => ({ ...dish, estimatedCostCents: 1000, prepTimeMinutes: 20 }));
    for (const item of generateCases(eventType, 6, 71)) {
      expectSameAnswer({ room: item.room, guests: item.guests, dishes: flatPrices }, `${item.id} with flat prices`);
    }
  });
});
