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
    expect(uncheckedAllergies(["peanutt", "Mustard", "milk"])).toEqual(["peanutt", "Mustard"]);
    expect(uncheckedAllergies(["shrimp and papaya", "mustard/celery"])).toEqual(["papaya", "mustard"]);
    expect(uncheckedAllergies(["black pepper", "花生"])).toEqual(["black pepper", "花生"]);
    expect(uncheckedAllergies(["vegan", "spicy food"])).toEqual(["vegan", "spicy food"]);
  });

  it("lists a food once when several guests name it", () => {
    expect(uncheckedAllergies(["mustard", "Mustard", "MUSTARD"])).toHaveLength(1);
  });

  it("stays quiet for known allergens, catalog foods and empty answers", () => {
    expect(uncheckedAllergies(commonAllergies.map(({ value }) => value))).toEqual([]);
    expect(uncheckedAllergies(["lactose", "Celiac disease", "tahini", "seafood", "mushroom allergy", "tomato sauce", "kiwi"])).toEqual([]);
    expect(uncheckedAllergies(Object.values(ingredients).map(({ name }) => name))).toEqual([]);
    expect(uncheckedAllergies(["none", "N/A", "no allergies", ""])).toEqual([]);
  });

  it("warns that menus may still include the food", () => {
    expect(noteFor("milk", "peanutt")).toContain("Not checked: peanutt.");
    expect(noteFor("milk", "peanutt")).toContain("this allergy, so menus may still include it");
    expect(noteFor("mustard", "papaya")).toContain("Not checked: mustard, papaya.");
    expect(noteFor("mustard", "papaya")).toContain("these allergies, so menus may still include them");
    expect(noteFor("milk", "peanuts")).toBe("");
  });
});
