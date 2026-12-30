import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NoSolutionPanel } from "@/components/menu/no-solution-panel";
import type { NoSolutionReport } from "@/lib/domain";

const show = (report: Partial<NoSolutionReport>, editRoomHref?: string) =>
  renderToStaticMarkup(
    createElement(NoSolutionPanel, {
      report: { eventType: "HOTPOT", summary: "The summary.", issues: [], ...report },
      editRoomHref
    })
  );

const overBudget = {
  issues: [{ code: "BUDGET_LIMIT" as const, message: "The least expensive plan is over budget by $12.00.", affectedGuestNames: ["Cy"] }],
  closestOverBudgetPlan: { title: "Tofu hotpot", estimatedCostCents: 5200, budgetCents: 4000, overByCents: 1200, dishNames: ["Tofu", "Rice"] }
};

describe("the report that no menu fits", () => {
  it("shows whose needs are the reason instead of the general issues", () => {
    const html = show({
      issues: [{ code: "MISSING_REQUIRED_DISH", message: "The safe Hotpot catalog needs 2 sauces.", affectedGuestNames: ["Cy"] }],
      blockers: [
        { needs: [{ kind: "ALLERGY", allergy: "soy", guestNames: ["Cy"] }], problem: "TOO_FEW", part: "sauce", needed: 2, left: 0, available: 2 }
      ]
    });
    expect(html).toContain("This leaves no menu for a Hotpot, whatever the budget.");
    expect(html).toContain("Cy&#x27;s allergy to soy rules out every sauce, and a Hotpot needs 2.");
    expect(html).not.toContain("catalog needs 2 sauces");
  });

  it("says once that only the budget is too low", () => {
    const html = show({ ...overBudget, blockers: [] });
    expect(html).toContain("There are menus for this group, but none within the budget.");
    expect(html).toContain("<strong>$52</strong>, which is <strong>$12</strong> above the $40 budget");
    expect(html).not.toContain("over budget by");
    expect(html).not.toContain("<ul");
  });

  it("still shows the general issues of a report that was saved without reasons", () => {
    const html = show({ issues: [{ code: "GUEST_COVERAGE", message: "One guest has no safe side.", affectedGuestNames: ["Cy"] }] });
    expect(html).toContain("The summary.");
    expect(html).toContain("One guest has no safe side.");
  });

  it("offers the formats that do have a menu, as links for someone who can change the room", () => {
    const otherFormats = [{ eventType: "DINNER" as const, estimatedCostCents: 6210 }, { eventType: "OTHER" as const, estimatedCostCents: 4000 }];
    const forHost = show({ blockers: [], otherFormats }, "/rooms/room-1/edit");
    expect(forHost).toContain("These formats have menus for you");
    expect(forHost).toMatch(/href="\/rooms\/room-1\/edit\?eventType=DINNER"[^>]*>Dinner · \$62.10</);
    expect(forHost).toMatch(/href="\/rooms\/room-1\/edit\?eventType=OTHER"[^>]*>Other \(shared buffet\) · \$40</);
    const forGuest = show({ blockers: [], otherFormats });
    expect(forGuest).toContain("Dinner · $62.10");
    expect(forGuest).not.toContain("href");
  });

  it("switches the format right away in the interactive example", () => {
    const html = renderToStaticMarkup(
      createElement(NoSolutionPanel, {
        report: { eventType: "HOTPOT", summary: "", issues: [], blockers: [], otherFormats: [{ eventType: "DINNER", estimatedCostCents: 6210 }] },
        onChooseFormat: () => undefined
      })
    );
    expect(html).toMatch(/<button[^>]*>Dinner · \$62.10<\/button>/);
    expect(html).not.toContain("href");
  });

  it("says so when no other format has a menu, but not when nobody looked", () => {
    expect(show({ blockers: [], otherFormats: [] })).toContain("No other format has a menu either");
    expect(show({ blockers: [] })).not.toContain("format has a menu");
  });

  it("links to the room details only for someone who can change them", () => {
    expect(show(overBudget)).not.toContain("href");
    expect(show(overBudget, "/rooms/room-1/edit")).toContain('href="/rooms/room-1/edit"');
  });
});
