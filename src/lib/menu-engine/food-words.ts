// Coconut milk is not milk, and rice flour is not wheat.
const plantBased = /\b(almond|cashew|cocoa|coconut|hazelnut|nut|oat|pea|peanut|rice|soya?)(?:-|\s+)(?:butter|cream|milk|yogh?urt)s?\b/g;
const plantFlour = /\b(almond|buckwheat|chickpea|coconut|corn|oat|potato|rice|soya?|tapioca)(?:-|\s+)flours?\b/g;

// Spellings that would otherwise read as a different food.
const spellings: Array<[RegExp, string]> = [
  [/\b(?:besan|chick peas?|garbanzo beans?|garbanzos?|gram flour)\b/g, "chickpea"],
  [/\b(?:black|white) pepper\b/g, "peppercorn"],
  [/\bshell fish\b/g, "shellfish"],
  [/\bsoya? beans?\b/g, "soybean"]
];

const fillerWords = new Set([
  "a", "all", "allergic", "allergy", "am", "an", "and", "any", "can", "cannot", "dish", "do", "don", "eat", "food",
  "hate", "i", "intolerance", "intolerant", "known", "like", "n", "na", "nil", "no", "none", "not", "nothing", "of",
  "or", "product", "seasonal", "sensitivity", "severe", "t", "the", "to", "very", "with"
]);

function singular(word: string): string {
  if (word.length > 4 && /ies?$/.test(word)) return word.replace(/ies?$/, "y");
  if (/(?:ch|sh|ss|x|o)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && /[^su]s$/.test(word)) return word.slice(0, -1);
  return word;
}

/** Whole, singular, lower-case words. "Gluten-free" stays one word so it never reads as gluten. */
function wordsIn(text: string): string[] {
  return spellings
    .reduce((result, [spelling, food]) => result.replace(spelling, food), text)
    .replace(/(\p{L}+)[- ]free\b/gu, (_, word: string) => `${singular(word)}_free`)
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean)
    .map(singular);
}

export function foodWords(text: string): string[] {
  return wordsIn(text.toLowerCase().replace(plantBased, "$1").replace(plantFlour, "$1"));
}

/** One entry can name several foods, such as "mushrooms and olives". */
export function splitFoods(entry: string): string[] {
  return entry.split(/[,;/\n]|\s(?:and|or|&|\+)\s/i).map((food) => food.trim()).filter(Boolean);
}

/** The words that matter in what a guest typed. */
export function guestFoodWords(food: string): string[] {
  const words = foodWords(food).filter((word) => !fillerWords.has(word));
  if (words.length < 2) return words;
  // "Soy milk" is one food, but "soy milk wheat" is probably a list without commas.
  return wordsIn(food.toLowerCase()).filter((word) => !fillerWords.has(word));
}
