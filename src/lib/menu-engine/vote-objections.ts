import type { MenuPlan } from "@/lib/domain";

/**
 * What the votes say about single dishes: for each guest, the ids of the dishes
 * they may object to.
 *
 * A veto is cast on a whole menu, so it does not say which dish is the problem.
 * The guest's other votes narrow it down: a dish that is also in a menu they
 * accepted, with a Like or a Neutral, cannot be the reason. The dishes that are
 * left may all be fine but one, so an objection is a hint and never a hard rule
 * like an allergy.
 */
export function objectionsFromVotes(menus: Pick<MenuPlan, "dishes" | "votes">[]): Map<string, Set<string>> {
  const vetoed = new Map<string, Set<string>>();
  const accepted = new Map<string, Set<string>>();
  for (const menu of menus) {
    for (const vote of menu.votes) {
      const dishIdsByGuest = vote.value === "VETO" ? vetoed : accepted;
      const dishIds = dishIdsByGuest.get(vote.guestId) ?? new Set<string>();
      for (const { dish } of menu.dishes) {
        dishIds.add(dish.id);
      }
      dishIdsByGuest.set(vote.guestId, dishIds);
    }
  }

  const objections = new Map<string, Set<string>>();
  for (const [guestId, dishIds] of vetoed) {
    const fine = accepted.get(guestId);
    const suspects = [...dishIds].filter((dishId) => !fine?.has(dishId));
    if (suspects.length > 0) {
      objections.set(guestId, new Set(suspects));
    }
  }
  return objections;
}
