import { foodWords } from "@/lib/menu-engine/food-words";

export const commonAllergies = [
  { value: "milk", label: "Milk" },
  { value: "eggs", label: "Eggs" },
  { value: "fish", label: "Fish" },
  { value: "shellfish", label: "Shellfish" },
  { value: "peanuts", label: "Peanuts" },
  { value: "tree nuts", label: "Tree nuts" },
  { value: "wheat", label: "Wheat" },
  { value: "gluten", label: "Gluten" },
  { value: "soy", label: "Soy" },
  { value: "sesame", label: "Sesame" }
];

function sameFood(left: string, right: string): boolean {
  return foodWords(left).join(" ") === foodWords(right).join(" ");
}

/** Saved allergies that have a checkbox, and the rest for the text field. */
export function splitSavedAllergies(saved: string[]): { common: string[]; other: string[] } {
  return {
    common: commonAllergies.filter(({ value }) => saved.some((entry) => sameFood(entry, value))).map(({ value }) => value),
    other: saved.filter((entry) => !commonAllergies.some(({ value }) => sameFood(entry, value)))
  };
}
