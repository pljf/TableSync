import { describe, expect, it } from "vitest";
import type { GuestNeed, MenuBlocker, NoSolutionReport } from "@/lib/domain";
import { describeBlocker, introduceBlockers, withoutGuestNames } from "@/lib/no-menu-text";

const allergy = (term: string, ...guestNames: string[]): GuestNeed => ({ kind: "ALLERGY", allergy: term, guestNames });
const vegan = (...guestNames: string[]): GuestNeed => ({ kind: "DIET", diet: "VEGAN", guestNames });
const noSpice = (...guestNames: string[]): GuestNeed => ({ kind: "SPICE", spiceLevel: "NONE", guestNames });

function blocker(needs: GuestNeed[], details: Partial<MenuBlocker> = {}): MenuBlocker {
  return { needs, problem: "TOO_FEW", part: "sauce", needed: 2, left: 0, available: 2, ...details };
}

describe("a reason in one sentence", () => {
  it("says what a need takes away, and how much the format takes", () => {
    expect(describeBlocker(blocker([allergy("soy", "Cy")]), "HOTPOT")).toBe(
      "Cy's allergy to soy rules out every sauce, and a Hotpot needs 2."
    );
    expect(describeBlocker(blocker([allergy("tomato", "Ana", "Ben")], { part: "shareable main", left: 1, available: 4 }), "POTLUCK")).toBe(
      "Ana and Ben's allergy to tomato leaves only 1 of 4 shareable mains, and a Potluck needs 2."
    );
    expect(describeBlocker(blocker([vegan("Ana", "Ben", "Cy")], { problem: "NOT_SHARED", part: "broth", needed: 1 }), "HOTPOT")).toBe(
      "Ana, Ben and Cy's vegan diet rules out every broth that the whole table can share."
    );
  });

  it("names the guest who has nothing to eat, when it is one", () => {
    const main = { problem: "NOT_FOR_EVERYONE", part: "main dish", needed: 1, left: 8, available: 11 } as const;
    expect(describeBlocker(blocker([allergy("mushrooms", "Hana"), vegan("Hana"), noSpice("Hana")], main), "DINNER")).toBe(
      "Hana's allergy to mushrooms, vegan diet and no-spice limit together leave Hana without a main dish."
    );
    expect(describeBlocker(blocker([allergy("soy", "Dana"), vegan("Ida"), noSpice("Ida")], main), "DINNER")).toBe(
      "Dana's allergy to soy, and Ida's vegan diet and no-spice limit together leave Ida without a main dish."
    );
    expect(describeBlocker(blocker([allergy("soy", "Dana"), vegan("Ida")], main), "DINNER")).toBe(
      "Dana's allergy to soy and Ida's vegan diet together leave Ida without a main dish."
    );
    expect(describeBlocker(blocker([vegan("Ida"), noSpice("Ben")], main), "DINNER")).toBe(
      "Ida's vegan diet and Ben's no-spice limit together leave at least one guest without a main dish."
    );
  });

  it("introduces one reason, several, and one with several needs differently", () => {
    const one = blocker([allergy("soy", "Cy")]);
    expect(introduceBlockers([one], "OTHER")).toBe("This leaves no menu for a shared buffet, whatever the budget.");
    expect(introduceBlockers([one, one], "BBQ")).toBe("Each of these alone leaves no menu for a BBQ, whatever the budget.");
    expect(introduceBlockers([blocker([allergy("soy", "Cy"), vegan("Ana")])], "DINNER")).toBe(
      "Each need is fine on its own, but together they leave no menu for a Dinner, whatever the budget."
    );
  });
});

describe("the report for readers who may not know whose needs it is about", () => {
  const report: NoSolutionReport = {
    eventType: "HOTPOT",
    summary: "No menu.",
    issues: [{ code: "MISSING_REQUIRED_DISH", message: "Needs 2 sauces.", affectedGuestNames: ["Cy", "Hana"] }],
    blockers: [
      blocker([allergy("soy", "Cy")]),
      blocker([allergy("egg", "Hana"), vegan("Hana"), noSpice("Cy")], { problem: "NOT_FOR_EVERYONE", part: "protein" })
    ]
  };

  it("keeps the needs and leaves out every name", () => {
    const anonymous = withoutGuestNames(report);
    expect(JSON.stringify(anonymous)).not.toMatch(/Cy|Hana/);
    expect(anonymous.blockers?.map((item) => describeBlocker(item, "HOTPOT"))).toEqual([
      "An allergy to soy rules out every sauce, and a Hotpot needs 2.",
      "An allergy to egg, a vegan diet and a no-spice limit together leave at least one guest without a protein."
    ]);
    expect(JSON.stringify(report)).toMatch(/Cy.*Hana/);
  });

  it("also works for a report that was saved before there were reasons", () => {
    const old = { ...report, blockers: undefined };
    expect(withoutGuestNames(old).blockers).toBeUndefined();
    expect(withoutGuestNames(old).issues).toEqual([{ ...report.issues[0], affectedGuestNames: [] }]);
  });
});
