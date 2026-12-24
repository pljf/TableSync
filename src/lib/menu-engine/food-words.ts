// Coconut milk is not milk, and rice flour is not wheat.
const plantBased = /\b(almond|cashew|cocoa|coconut|hazelnut|nut|oat|pea|peanut|rice|soy) (?:butter|cream|milk|yogurt)s?\b/g;
const plantFlour = /\b(almond|chickpea|coconut|corn|oat|potato|rice|tapioca) flours?\b/g;

const fillerWords = new Set([
  "a", "all", "allergic", "allergy", "an", "any", "dish", "food", "intolerance", "intolerant", "known", "n", "na",
  "nil", "no", "none", "nothing", "of", "product", "sensitivity", "severe", "the", "to", "very", "with"
]);

function singular(word: string): string {
  if (word.length > 4 && /ies?$/.test(word)) return word.replace(/ies?$/, "y");
  if (/(?:ch|sh|ss|x|o)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && /[^su]s$/.test(word)) return word.slice(0, -1);
  return word;
}

/** Whole, singular, lower-case words. "Gluten-free" stays one word so it never reads as gluten. */
export function foodWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(plantBased, "$1")
    .replace(plantFlour, "$1")
    .replace(/(\p{L}+)[- ]free\b/gu, "$1_free")
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean)
    .map(singular);
}

/** One entry can name several foods, such as "mushrooms and olives". */
export function splitFoods(entry: string): string[] {
  return entry.split(/[,;/\n]|\s(?:and|or|&|\+)\s/i).map((food) => food.trim()).filter(Boolean);
}

/** The words that matter in what a guest typed. */
export function guestFoodWords(food: string): string[] {
  return foodWords(food).filter((word) => !fillerWords.has(word));
}
