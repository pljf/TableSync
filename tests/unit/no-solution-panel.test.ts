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

  it("links to the room details only for someone who can change them", () => {
    expect(show(overBudget)).not.toContain("href");
    expect(show(overBudget, "/rooms/room-1/edit")).toContain('href="/rooms/room-1/edit"');
  });
});
