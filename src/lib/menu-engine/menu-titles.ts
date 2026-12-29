/** How menus are named: after what is cooked, and so that two options never have the same name. */
import type { Dish, GeneratedPlan } from "@/lib/domain";
import { combinations } from "@/lib/menu-engine/menu-search";

/** A dish name inside a title or a sentence: in lower case, but an abbreviation such as BBQ keeps its capitals. */
export function nameInText(dish: Pick<Dish, "name">): string {
  return dish.name
    .split(" ")
    .map((word) => (/^[A-Z]{2,}\b/.test(word) ? word : word.toLowerCase()))
    .join(" ");
}

/** Names a menu after its main dishes, for example "Dinner: black bean chili + salmon rice bowl". */
export function menuTitle(format: string, mains: Dish[]): string {
  return `${format}: ${mains.map(nameInText).join(" + ")}`;
}

const isDrinkOrSauce = (dish: Dish) => dish.category === "DRINK" || dish.category === "SAUCE";

/**
 * When several menus have the same title, adds what tells them apart: one dish
 * if one is enough, otherwise two, and food rather than a drink or a sauce. A
 * menu that has nothing the others lack keeps its title, because then the others
 * have something to add.
 */
export function withDistinctTitles(plans: GeneratedPlan[], joinedBy = " with "): GeneratedPlan[] {
  return plans.map((plan) => {
    const others = plans.filter((other) => other !== plan && other.title === plan.title);
    if (others.length === 0) {
      return plan;
    }
    const dishes = plan.dishes.map(({ dish }) => dish);
    const food = dishes.filter((dish) => !isDrinkOrSauce(dish));
    const choices = [food, dishes].flatMap((list) => [...combinations(list, 1), ...combinations(list, 2)]);
    const onlyHere = choices.find((choice) =>
      others.every((other) => choice.some((dish) => !other.dishes.some((item) => item.dish.id === dish.id)))
    );
    return onlyHere ? { ...plan, title: `${plan.title}${joinedBy}${onlyHere.map(nameInText).join(" + ")}` } : plan;
  });
}
