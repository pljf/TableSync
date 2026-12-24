import type { Dish, DishCategory, EventType, HotpotRole } from "../../../src/lib/domain";
import { eventFormats } from "../../../src/lib/event-formats";

/** How many ways there are to pick `picked` items out of `total`. */
export function choose(total: number, picked: number): number {
  if (picked < 0 || picked > total) {
    return 0;
  }
  let result = 1;
  for (let index = 0; index < picked; index += 1) {
    result = (result * (total - index)) / (index + 1);
  }
  return Math.round(result);
}

/**
 * The number of complete menus a meal format allows with a given catalog when
 * no guest rules out any dish: the size of the search space, by formula.
 *
 * An engine that tries everything checks exactly this many menus for a group
 * without restrictions, and fewer when guests' diets or allergies remove dishes.
 * Counting by formula tells us how large a catalog is before we try to run it.
 *
 * The slot formats multiply their slots together, which is exact as long as no
 * dish can fill two different slots of the same format (true for the shipped
 * catalog and for catalogs made from it; a unit test checks this).
 */
export function countPossibleMenus(eventType: EventType, dishes: readonly Dish[]): number {
  const supported = dishes.filter((dish) => dish.supportedEventTypes.includes(eventType));

  if (eventType === "DINNER") {
    const count = (category: DishCategory) => supported.filter((dish) => dish.category === category).length;
    const mains = count("MAIN");
    // 1 or 2 mains, 2 sides, 1 drink, and 1 dessert or none.
    return (mains + choose(mains, 2)) * choose(count("SIDE"), 2) * count("DRINK") * (count("DESSERT") + 1);
  }

  if (eventType === "HOTPOT") {
    const count = (role: HotpotRole) => supported.filter((dish) => dish.hotpotRole === role).length;
    // 1 broth, 2 proteins, 2 vegetables, 1 staple, 2 sauces, 1 drink.
    return (
      count("BROTH") *
      choose(count("PROTEIN"), 2) *
      choose(count("VEGETABLE"), 2) *
      count("STAPLE") *
      choose(count("SAUCE"), 2) *
      count("DRINK")
    );
  }

  const slots = eventFormats[eventType]?.slots;
  if (!slots) {
    return 0;
  }
  return slots.reduce((product, slot) => {
    const pool = supported.filter(
      (dish) => dish.category === slot.category && (!slot.requiredTag || dish.tags.includes(slot.requiredTag))
    ).length;
    let ways = 0;
    for (let size = slot.min; size <= slot.max; size += 1) {
      ways += choose(pool, size);
    }
    return product * ways;
  }, 1);
}
