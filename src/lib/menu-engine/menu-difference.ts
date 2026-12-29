/**
 * How the app keeps the menus it offers from being the same meal three times.
 *
 * The best menu always comes first. The second and the third are looked for in
 * steps: the first step asks for the biggest difference from the menus already
 * offered, and every next step asks for a little less. The search stops at the
 * first step where it finds a menu, and offers the best one there.
 */
import type { Dish } from "@/lib/domain";

/**
 * A different meal may cost the least satisfied guest at most this many points
 * compared with the best menu: one step on the rating scale in one course, such
 * as a liked dish becoming a merely fine one.
 */
export const DIVERSITY_WINDOW_POINTS = 2;

export type DifferenceStep = {
  /** The difference this step asks for, in words. */
  asksFor: string;
  /** The dishes this step looks at. */
  looksAt: (dish: Dish) => boolean;
  /**
   * Whether a menu is different enough from the menus already offered. Both
   * sides hold only the ids of the dishes this step looks at.
   */
  isDifferentEnough: (dishIds: string[], offered: ReadonlySet<string>[]) => boolean;
  /** Whether the menu must stay within the diversity window of the best one. */
  keepsToWindow: boolean;
};

const isMain = (dish: Dish) => dish.category === "MAIN";
const isDrinkOrSauce = (dish: Dish) =>
  dish.category === "DRINK" || dish.category === "SAUCE" || dish.hotpotRole === "SAUCE";

const isNew = (dishId: string, offered: ReadonlySet<string>[]) => offered.every((menu) => !menu.has(dishId));

/** True when no menu already offered has exactly these dishes. */
const isAnotherSet = (dishIds: string[], offered: ReadonlySet<string>[]) =>
  offered.every((menu) => menu.size !== dishIds.length || dishIds.some((dishId) => !menu.has(dishId)));

/** From the biggest difference to the smallest. A menu that passes one step also passes every later one. */
export const differenceSteps: DifferenceStep[] = [
  {
    asksFor: "no main dish of the menus already offered",
    looksAt: isMain,
    isDifferentEnough: (mains, offered) => mains.length > 0 && mains.every((main) => isNew(main, offered)),
    keepsToWindow: true
  },
  {
    asksFor: "at least one main dish that none of them has",
    looksAt: isMain,
    isDifferentEnough: (mains, offered) => mains.some((main) => isNew(main, offered)),
    keepsToWindow: true
  },
  {
    asksFor: "not the same main dishes as any one of them",
    looksAt: isMain,
    isDifferentEnough: isAnotherSet,
    keepsToWindow: true
  },
  {
    asksFor: "the same main dishes, but another side or dessert",
    looksAt: (dish) => !isDrinkOrSauce(dish),
    isDifferentEnough: isAnotherSet,
    keepsToWindow: true
  },
  {
    asksFor: "any other menu, even if only the drink or a sauce is different",
    looksAt: () => true,
    isDifferentEnough: isAnotherSet,
    keepsToWindow: false
  }
];
