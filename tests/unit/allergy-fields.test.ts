import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AllergyFields } from "@/components/rooms/allergy-fields";
import { commonAllergies, splitSavedAllergies } from "@/lib/common-allergies";
import { allergensIn, allergyWords } from "@/lib/menu-engine/allergens";

describe("allergy fields", () => {
  it("ticks saved common allergies and keeps the rest as text", () => {
    expect(splitSavedAllergies(["Peanut", "egg", "lactose", "kiwi", "Tree Nuts"])).toEqual({
      common: ["eggs", "peanuts", "tree nuts"], other: ["lactose", "kiwi"]
    });
    expect(splitSavedAllergies([])).toEqual({ common: [], other: [] });
  });

  it("renders every option once and submits them with the text field", () => {
    const html = renderToStaticMarkup(createElement(AllergyFields, { saved: ["peanut", "kiwi", "mango"] }));
    expect(html).toContain("<legend>Allergies</legend>");
    expect(html.match(/type="checkbox"/g)).toHaveLength(commonAllergies.length);
    expect(html.match(/name="allergies"/g)).toHaveLength(commonAllergies.length + 1);
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="peanuts"/);
    expect(html).toContain('value="kiwi, mango"');
  });

  it("offers only allergies the menu check understands", () => {
    for (const { value } of commonAllergies) expect(allergensIn(allergyWords(value)), value).not.toEqual([]);
  });
});
