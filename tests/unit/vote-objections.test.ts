import { describe, expect, it } from "vitest";
import type { MenuPlan, Vote, VoteValue } from "@/lib/domain";
import { objectionsFromVotes } from "@/lib/menu-engine/vote-objections";
import { dishCatalog } from "@/lib/seed-data";

const [tacos, chili, salmon, rice, salad, tea] = dishCatalog;

function menu(dishes: typeof dishCatalog, votes: Record<string, VoteValue>): Pick<MenuPlan, "dishes" | "votes"> {
  return {
    dishes: dishes.map((dish) => ({ dish, servings: 4 })),
    votes: Object.entries(votes).map(([guestId, value]): Vote => ({
      id: `${guestId}-vote`,
      planId: "plan",
      guestId,
      value,
      createdAt: "2026-12-29T00:00:00.000Z",
      updatedAt: "2026-12-29T00:00:00.000Z"
    }))
  };
}
const asLists = (objections: Map<string, Set<string>>) =>
  Object.fromEntries([...objections].map(([guestId, dishIds]) => [guestId, [...dishIds]]));

describe("what a guest may object to", () => {
  it("is every dish of a menu they vetoed, when that is all we know", () => {
    expect(asLists(objectionsFromVotes([menu([tacos, rice, tea], { ann: "VETO" })]))).toEqual({
      ann: [tacos.id, rice.id, tea.id]
    });
  });

  it("leaves out the dishes they accepted in another menu, with a Like or a Neutral", () => {
    expect(
      asLists(
        objectionsFromVotes([
          menu([tacos, rice, tea], { ann: "VETO" }),
          menu([chili, rice, salad], { ann: "NEUTRAL" }),
          menu([salmon, salad, tea], { ann: "LIKE" })
        ])
      )
    ).toEqual({ ann: [tacos.id] });
  });

  it("adds up several vetoes, whatever the order of the menus", () => {
    const menus = [
      menu([tacos, rice], { ann: "VETO" }),
      menu([chili, rice], { ann: "VETO" }),
      menu([salmon, rice], { ann: "LIKE" })
    ];
    expect(asLists(objectionsFromVotes(menus))).toEqual({ ann: [tacos.id, chili.id] });
    expect(new Set(objectionsFromVotes([...menus].reverse()).get("ann"))).toEqual(new Set([tacos.id, chili.id]));
  });

  it("keeps the guests apart", () => {
    expect(
      asLists(
        objectionsFromVotes([
          menu([tacos, rice], { ann: "VETO", bo: "LIKE" }),
          menu([chili, rice], { ann: "LIKE", bo: "VETO" })
        ])
      )
    ).toEqual({ ann: [tacos.id], bo: [chili.id] });
  });

  it("says nothing about guests who vetoed nothing, or only dishes they also accepted", () => {
    expect(objectionsFromVotes([]).size).toBe(0);
    expect(objectionsFromVotes([menu([tacos, rice], {}), menu([chili], { ann: "LIKE", bo: "NEUTRAL" })]).size).toBe(0);
    expect(
      objectionsFromVotes([menu([tacos, rice], { ann: "VETO" }), menu([tacos, rice, tea], { ann: "NEUTRAL" })]).size
    ).toBe(0);
  });
});
