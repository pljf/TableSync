import { describe, expect, it } from "vitest";
import { formatAmount, formatCount, groceryCategoryLabel } from "@/lib/format";
import { dishCatalog } from "@/lib/seed-data";

describe("formatCount", () => {
  it("uses the singular only for exactly one", () => {
    expect([0, 1, 2].map((count) => formatCount(count, "veto", "vetoes"))).toEqual(["0 vetoes", "1 veto", "2 vetoes"]);
  });
});

describe("formatAmount", () => {
  it.each([
    [5, "can", "5 cans"],
    [1, "can", "1 can"],
    [0.5, "loaf", "0.5 loaf"],
    [2.5, "loaf", "2.5 loaves"],
    [3, "bunch", "3 bunches"],
    [2, "lb", "2 lb"],
    [12.5, "tbsp", "12.5 tbsp"],
    [3, "each", "3"],
    [200, "g", "200 g"]
  ])("writes %s %s as %s", (quantity, unit, text) => {
    expect(formatAmount(quantity, unit)).toBe(text);
  });

  it("knows every unit in the dish catalog", () => {
    const units = new Set(dishCatalog.flatMap((dish) => dish.ingredients.map((item) => item.unit)));
    const unchanged = [...units].filter((unit) => formatAmount(2, unit) === `2 ${unit}`);
    expect(unchanged.sort()).toEqual(["lb", "oz", "tbsp"]);
  });
});

describe("groceryCategoryLabel", () => {
  it("names the sections of the grocery list", () => {
    expect(["PRODUCE", "MEAT_SEAFOOD", "DAIRY", "PANTRY", "FROZEN", "DRINKS", "SUPPLIES", "OTHER"].map(groceryCategoryLabel)).toEqual([
      "Produce", "Meat and seafood", "Dairy", "Pantry", "Frozen", "Drinks", "Supplies", "Other"
    ]);
  });
});
