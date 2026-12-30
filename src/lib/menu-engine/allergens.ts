import type { Ingredient } from "@/lib/domain";
import { foodWords, guestFoodWords } from "@/lib/menu-engine/food-words";

const wheatNames = [
  "wheat", "bread", "breadcrumb", "bulgur", "couscous", "farro", "flour", "seitan", "semolina", "spelt",
  "soy sauce" // Brewed with wheat, unlike tamari.
];

/**
 * Names that point to each allergen. Guests and dishes are read with the same
 * list, so "lactose" from a guest and "mozzarella" in a dish both mean milk.
 * A name that could mean two allergens is listed under both.
 */
const allergenNames = {
  milk: [
    "milk", "butter", "buttermilk", "casein", "cheddar", "cheese", "cream", "dairy", "feta", "ghee", "kefir",
    "lactose", "mozzarella", "paneer", "parmesan", "ricotta", "whey", "yoghurt", "yogurt"
  ],
  egg: ["egg", "aioli", "albumin", "mayo", "mayonnaise", "meringue"],
  fish: ["fish", "anchovy", "cod", "halibut", "mackerel", "salmon", "sardine", "tilapia", "trout", "tuna"],
  shellfish: [
    "shellfish", "calamari", "clam", "crab", "crawfish", "crayfish", "crustacean", "lobster",
    "mollusc", "mollusk", "mussel", "octopus", "oyster", "prawn", "scallop", "shrimp", "squid"
  ],
  treeNut: ["nut", "almond", "cashew", "hazelnut", "macadamia", "marzipan", "pecan", "pistachio", "praline", "walnut"],
  peanut: ["peanut", "groundnut", "nut"],
  wheat: wheatNames,
  gluten: ["gluten", "barley", "celiac", "coeliac", "malt", "rye", ...wheatNames],
  soy: ["soy", "soya", "soybean", "edamame", "miso", "tamari", "tempeh", "tofu"],
  sesame: ["sesame", "halva", "tahini"],
  corn: ["corn", "cornstarch", "maize", "polenta"]
} as const;

/**
 * What catalog ingredients usually contain, or are also called, beyond their own name.
 * Labels vary, so this leans towards leaving a dish out.
 */
export const hiddenFoods: Record<string, string[]> = {
  apples: ["fruit"],
  beef: ["meat"],
  "bell-pepper": ["pepper"],
  "black-beans": ["bean"],
  broth: ["carrot", "celery", "garlic", "onion"],
  "brown-rice": ["rice"],
  "brownie-mix": ["chocolate", "cocoa", "egg", "milk", "soy"],
  "certified-oats": ["oat"],
  chicken: ["meat", "poultry"],
  chickpeas: ["bean"],
  "corn-tortillas": ["tortilla"],
  "curry-paste": ["chili", "garlic", "ginger", "onion", "pepper", "shellfish"],
  fruit: [
    "apple", "banana", "berry", "blueberry", "cantaloupe", "cherry", "citrus", "fruit", "grape", "kiwi", "mango",
    "melon", "orange", "peach", "pear", "pineapple", "plum", "raspberry", "strawberry", "watermelon"
  ],
  "gluten-free-pasta": ["corn", "pasta", "rice"],
  grapes: ["fruit"],
  hummus: ["chickpea", "garlic", "lemon", "sesame"],
  "ice-cream": ["egg"],
  "iced-tea": ["tea"],
  kimchi: ["cabbage", "chili", "fish", "garlic", "ginger", "onion", "pepper", "shellfish"],
  lemon: ["citrus", "fruit"],
  lemonade: ["citrus", "lemon"],
  mochi: ["egg", "milk", "rice"], // Frozen mochi is often filled with ice cream.
  "olive-oil": ["olive"],
  oranges: ["citrus", "fruit"],
  "peanut-sauce": ["chili", "garlic", "pepper", "soy"],
  pork: ["meat"],
  "tortilla-chips": ["corn", "tortilla"],
  tortillas: ["tortilla"],
  "wheat-pasta": ["pasta"]
};

/** Foods a guest may name without knowing which part they react to. */
const guestFoods: Record<string, string[]> = {
  hummus: ["hummus", "chickpea", "sesame"],
  seafood: ["fish", "shellfish"]
};

export type Allergen = keyof typeof allergenNames;

const phrase = (words: string[]) => ` ${words.join(" ")} `;

const allergenPhrases = Object.entries(allergenNames).map(
  ([allergen, names]) => [allergen as Allergen, names.map((name) => phrase(foodWords(name)))] as const
);

export function allergensIn(words: string[]): Allergen[] {
  const text = phrase(words);
  return allergenPhrases.filter(([, names]) => names.some((name) => text.includes(name))).map(([allergen]) => allergen);
}

/** Whether a food's words appear together, so "black pepper" is not found in "bell pepper". */
export function includesFood(words: string[], food: string[]): boolean {
  return food.length > 0 && phrase(words).includes(phrase(food));
}

/** "Pepper" can mean bell pepper, and "tomato sauce" means tomatoes. */
export function namesFood(words: string[], food: string[]): boolean {
  return includesFood(food, words) || includesFood(words, food);
}

export function ingredientFoods({ id, name }: Pick<Ingredient, "id" | "name">): string[][] {
  return [name, ...(hiddenFoods[id] ?? [])].map(foodWords);
}

/** What a guest's allergy entry asks us to keep out. */
export function allergyWords(food: string): string[] {
  return guestFoodWords(food)
    .map((word) => word.replace(/_free$/, "")) // "Gluten-free" here means no gluten.
    .flatMap((word) => guestFoods[word] ?? word);
}
