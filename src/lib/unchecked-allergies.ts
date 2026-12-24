import { allergensIn, allergyWords, includesFood } from "@/lib/menu-engine/allergens";
import { dishSearchTerms } from "@/lib/menu-engine/constraints";
import { foodWords, splitFoods } from "@/lib/menu-engine/food-words";
import { dishCatalog, ingredients } from "@/lib/seed-data";

const knownFoods = [
  ...Object.values(ingredients).flatMap(({ name, tags }) => [name, ...tags]),
  ...dishCatalog.flatMap(dishSearchTerms)
].map(foodWords);

/** Allergies the menu check does not recognize, so people know to check them by hand. */
export function uncheckedAllergies(allergies: string[]): string[] {
  const unchecked = allergies.flatMap(splitFoods).filter((food) => {
    const words = allergyWords(food);
    return words.length > 0 && allergensIn(words).length === 0 && !knownFoods.some((known) => includesFood(known, words));
  });
  return [...new Map(unchecked.map((food) => [food.toLowerCase(), food])).values()];
}
