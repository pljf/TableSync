import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UncheckedAllergiesNote } from "@/components/menu/unchecked-allergies-note";
import { commonAllergies } from "@/lib/common-allergies";
import { demoGuests, ingredients } from "@/lib/seed-data";
import { uncheckedAllergies } from "@/lib/unchecked-allergies";

function noteFor(...allergies: string[]): string {
  const guest = { preference: { ...demoGuests[0].preference, allergies } };
  return renderToStaticMarkup(createElement(UncheckedAllergiesNote, { guests: [guest] }));
}

describe("allergies the menu check does not recognize", () => {
  it("lists misspelled and unknown foods in the guest's own words", () => {
    expect(uncheckedAllergies(["peanutt", "Kiwi", "milk"])).toEqual(["peanutt", "Kiwi"]);
    expect(uncheckedAllergies(["shrimp and mango", "mustard/celery"])).toEqual(["mango", "mustard", "celery"]);
    expect(uncheckedAllergies(["black pepper", "花生"])).toEqual(["black pepper", "花生"]);
  });

  it("lists a food once when several guests name it", () => {
    expect(uncheckedAllergies(["kiwi", "Kiwi", "KIWI"])).toHaveLength(1);
  });

  it("stays quiet for known allergens, catalog foods and empty answers", () => {
    expect(uncheckedAllergies(commonAllergies.map(({ value }) => value))).toEqual([]);
    expect(uncheckedAllergies(["lactose", "Celiac disease", "tahini", "seafood", "mushroom allergy"])).toEqual([]);
    expect(uncheckedAllergies(Object.values(ingredients).map(({ name }) => name))).toEqual([]);
    expect(uncheckedAllergies(["none", "N/A", "no allergies", ""])).toEqual([]);
  });

  it("warns that menus may still include the food", () => {
    expect(noteFor("milk", "peanutt")).toContain("Not checked: peanutt.");
    expect(noteFor("milk", "peanutt")).toContain("this allergy, so menus may still include it");
    expect(noteFor("kiwi", "mango")).toContain("Not checked: kiwi, mango.");
    expect(noteFor("kiwi", "mango")).toContain("these allergies, so menus may still include them");
    expect(noteFor("milk", "peanuts")).toBe("");
  });
});
