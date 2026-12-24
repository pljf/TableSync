import { foodWords, guestFoodWords } from "@/lib/menu-engine/food-words";

const wheatFoods = [
  "wheat", "bread", "breadcrumb", "bulgur", "couscous", "farro", "flour", "seitan", "semolina", "spelt",
  "soy sauce" // Brewed with wheat, unlike tamari.
];

/**
 * Foods that point to each allergen. Guests and dishes are read with the same
 * list, so "lactose" from a guest and "mozzarella" in a dish both mean milk.
 * A food that could mean two allergens is listed under both.
 */
const allergenFoods = {
  milk: [
    "milk", "butter", "buttermilk", "casein", "cheddar", "cheese", "cream", "dairy", "feta", "ghee", "kefir",
    "lactose", "mozzarella", "paneer", "parmesan", "ricotta", "whey", "yoghurt", "yogurt",
    "mochi" // Frozen mochi is often filled with ice cream.
  ],
  egg: [
    "egg", "aioli", "albumin", "mayo", "mayonnaise", "meringue",
    "brownie" // Most box mixes need eggs.
  ],
  fish: ["fish", "anchovy", "cod", "halibut", "mackerel", "salmon", "sardine", "tilapia", "trout", "tuna"],
  shellfish: [
    "shellfish", "shell fish", "calamari", "clam", "crab", "crawfish", "crayfish", "crustacean", "lobster",
    "mollusc", "mollusk", "mussel", "octopus", "oyster", "prawn", "scallop", "shrimp", "squid"
  ],
  treeNut: ["nut", "almond", "cashew", "hazelnut", "macadamia", "marzipan", "pecan", "pistachio", "praline", "walnut"],
  peanut: ["peanut", "groundnut", "nut"],
  wheat: wheatFoods,
  gluten: ["gluten", "barley", "celiac", "coeliac", "malt", "rye", ...wheatFoods],
  soy: ["soy", "soya", "soybean", "edamame", "miso", "tamari", "tempeh", "tofu"],
  sesame: [
    "sesame", "halva", "tahini",
    "hummus" // Made with tahini.
  ],
  corn: [
    "corn", "cornstarch", "maize", "polenta",
    "tortilla chip" // The catalog's chips are gluten-free, so corn.
  ]
} as const;

export type Allergen = keyof typeof allergenFoods;

const phrase = (words: string[]) => ` ${words.join(" ")} `;

const allergenPhrases = Object.entries(allergenFoods).map(
  ([allergen, foods]) => [allergen as Allergen, foods.map((food) => phrase(foodWords(food)))] as const
);

export function allergensIn(words: string[]): Allergen[] {
  const text = phrase(words);
  return allergenPhrases.filter(([, foods]) => foods.some((food) => text.includes(food))).map(([allergen]) => allergen);
}

/** Whether a food's words appear together, so "black pepper" is not found in "bell pepper". */
export function includesFood(words: string[], food: string[]): boolean {
  return food.length > 0 && phrase(words).includes(phrase(food));
}

/** What a guest's allergy entry asks us to keep out. */
export function allergyWords(food: string): string[] {
  return guestFoodWords(food)
    .map((word) => word.replace(/_free$/, "")) // "Gluten-free" here means no gluten.
    .flatMap((word) => word === "seafood" ? ["fish", "shellfish"] : word);
}
