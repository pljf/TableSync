import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GuestFitList, OwnFit } from "@/components/menu/guest-fit-list";
import type { Guest, Preference } from "@/lib/domain";
import { describeFit, guestFits } from "@/lib/menu-engine/guest-fit";
import { demoGuests, dishCatalog } from "@/lib/seed-data";

function guest(name: string, needs: Partial<Preference> = {}): Guest {
  return {
    ...demoGuests[0],
    id: name,
    name,
    preference: { ...demoGuests[0].preference, dietType: "OMNIVORE", spiceLevel: "HOT", allergies: [], likes: [], dislikes: [], ...needs }
  };
}
const dishes = (...ids: string[]) => ids.map((id) => dishCatalog.find((dish) => dish.id === id)!);
const lines = (menu: string[], ...guests: Guest[]) => guestFits("DINNER", dishes(...menu), guests).map((fit) => describeFit(fit));
const menu = ["chickpea-curry", "beef-bulgogi-rice-bowl", "kimchi-side", "garlic-bread", "brownies", "lemonade"];

describe("how a menu suits a guest", () => {
  it("names the dishes they like, but none that they cannot have", () => {
    expect(lines(menu, guest("Ana", { likes: ["curry", "lemonade"] }), guest("Ben", { likes: ["beef"], dietType: "VEGETARIAN" }))).toEqual([
      "Likes chickpea coconut curry and lemonade.",
      "Fine with this menu."
    ]);
  });

  it("says which course has nothing for them", () => {
    // Kimchi is often made with fish sauce and a brownie mix needs eggs.
    expect(lines(menu, guest("Cy", { dietType: "VEGAN", likes: ["chickpeas"] }))).toEqual([
      "Likes chickpea coconut curry. No side or dessert they can have."
    ]);
  });

  it("only counts a disliked dish when the course has nothing better", () => {
    expect(lines(menu, guest("Dana", { dislikes: ["kimchi"] }))).toEqual(["Fine with this menu."]);
    expect(lines(menu, guest("Eve", { dislikes: ["kimchi", "bread"] }))).toEqual([
      "Dislikes kimchi and garlic bread, the only sides they can have."
    ]);
    // Bread is not gluten-free, so kimchi is the only side left.
    expect(lines(menu, guest("Finn", { dislikes: ["kimchi"], allergies: ["gluten"] }))[0]).toContain("Dislikes kimchi");
    // Liked and disliked at the same time is neither.
    expect(lines(menu, guest("Gus", { likes: ["curry"], dislikes: ["chickpeas"] }))).toEqual(["Fine with this menu."]);
  });

  it("speaks to a guest who reads their own line", () => {
    const [fit] = guestFits("DINNER", dishes(...menu), [guest("Hana", { likes: ["curry"], dislikes: ["lemonade"], dietType: "VEGAN" })]);
    const html = renderToStaticMarkup(createElement(OwnFit, { fit }));
    expect(html).toContain("<strong>For you</strong> You like chickpea coconut curry. You dislike lemonade, the only drink you can have.");
    expect(html).not.toContain("Hana");
  });

  it("sums up a group in one line", () => {
    const summary = (...guests: Guest[]) =>
      renderToStaticMarkup(createElement(GuestFitList, { fits: guestFits("DINNER", dishes(...menu), guests) })).match(/<summary>(.*)<\/summary>/)?.[1];
    expect(summary(guest("Ana", { likes: ["curry"] }), guest("Ben"))).toBe("1 of 2 guests gets a dish they like");
    expect(summary(guest("Ana", { likes: ["curry"] }), guest("Cy", { likes: ["curry"], dietType: "VEGAN" }))).toBe(
      "2 of 2 guests get a dish they like, 1 misses a course"
    );
    expect(renderToStaticMarkup(createElement(GuestFitList, { fits: [] }))).toBe("");
  });
});
