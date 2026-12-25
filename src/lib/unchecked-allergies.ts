import { allergensIn, allergyWords, ingredientFoods, namesFood } from "@/lib/menu-engine/allergens";
import { splitFoods } from "@/lib/menu-engine/food-words";
import { ingredients } from "@/lib/seed-data";

const catalogFoods = Object.values(ingredients).flatMap(ingredientFoods);

/** Allergies that match no allergen or ingredient we know, so people can check them by hand. */
export function uncheckedAllergies(allergies: string[]): string[] {
  const unchecked = allergies.flatMap(splitFoods).filter((food) => {
    const words = allergyWords(food);
    return words.length > 0 && allergensIn(words).length === 0 && !catalogFoods.some((known) => namesFood(words, known));
  });
  return [...new Map(unchecked.map((food) => [food.toLowerCase(), food])).values()];
}
