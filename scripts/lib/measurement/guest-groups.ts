import type { DietType, DinnerRoom, EventType, Guest, SpiceLevel } from "../../../src/lib/domain";
import { eventFormatLabel } from "../../../src/lib/event-formats";
import { createSeededRandom, seedFrom, type SeededRandom } from "./seeded-random";

/** The seed every saved measurement starts from, unless another one is passed in. */
export const DEFAULT_BASE_SEED = 20261224;

/**
 * Every number that shapes the made-up guest groups, in one place.
 *
 * These are NOT statistics about real people. They are chosen so the workload
 * mixes easy rooms, tight budgets and rooms where no menu is possible, and they
 * are written down here so a write-up can quote them exactly.
 */
export const workloadProfile = {
  /** How many guests have joined the room. */
  guestCount: { min: 2, max: 10 },
  /** Sometimes the host expects more people than have joined so far. */
  extraExpectedGuests: { probability: 0.3, min: 1, max: 3 },
  dietWeights: [
    ["OMNIVORE", 55],
    ["VEGETARIAN", 12],
    ["VEGAN", 8],
    ["PESCATARIAN", 6],
    ["HALAL", 7],
    ["KOSHER", 4],
    ["GLUTEN_FREE", 8]
  ] as ReadonlyArray<readonly [DietType, number]>,
  spiceWeights: [
    ["NONE", 15],
    ["MILD", 35],
    ["MEDIUM", 35],
    ["HOT", 15]
  ] as ReadonlyArray<readonly [SpiceLevel, number]>,
  /** One guest in five has an allergy; a quarter of those have a second one. */
  allergy: {
    probability: 0.2,
    secondProbability: 0.25,
    terms: ["peanut", "nuts", "milk", "egg", "soy", "sesame", "shellfish", "fish", "wheat", "gluten", "mushrooms", "tomato"]
  },
  likes: { min: 0, max: 3 },
  dislikes: { min: 0, max: 2 },
  /** Likes and dislikes are drawn from words that appear in the dish catalog, so they can match. */
  foodWords: [
    "rice", "chicken", "beef", "tofu", "mushrooms", "pasta", "curry", "beans", "chickpeas", "lentils",
    "salmon", "shrimp", "seafood", "cheese", "avocado", "potatoes", "spinach", "broccoli", "tomato", "cucumber",
    "corn", "fruit", "apples", "taco", "spicy", "garlic", "noodles", "bread", "coconut",
    "italian", "mexican", "korean", "chinese", "mediterranean"
  ],
  /** One room in five has no group budget; the rest get an amount per expected guest. */
  roomBudget: { noBudgetProbability: 0.2, perGuestCents: { min: 600, max: 2400, step: 50 } },
  /** Half of the guests state a personal shopping limit. */
  guestBudget: { noLimitProbability: 0.5, cents: { min: 1000, max: 6000, step: 500 } },
  canBringProbability: 0.7
} as const;

/** A guest never "likes" a food their own diet or allergy rules out. */
const wordsRuledOut: Readonly<Record<string, readonly string[]>> = {
  VEGETARIAN: ["chicken", "beef", "salmon", "shrimp", "seafood"],
  VEGAN: ["chicken", "beef", "salmon", "shrimp", "seafood", "cheese"],
  PESCATARIAN: ["chicken", "beef"],
  KOSHER: ["shrimp"],
  GLUTEN_FREE: ["pasta", "noodles", "bread"],
  milk: ["cheese"],
  soy: ["tofu"],
  shellfish: ["shrimp", "seafood"],
  fish: ["salmon", "seafood"],
  wheat: ["pasta", "noodles", "bread"],
  gluten: ["pasta", "noodles", "bread"],
  mushrooms: ["mushrooms"],
  tomato: ["tomato"]
};

const FIXED_TIMESTAMP = "2026-01-01T00:00:00.000Z";

export type MeasuredCase = {
  /** Readable and unique, for example "DINNER-17". */
  id: string;
  /** The seed this case was built from; the same seed always rebuilds the same case. */
  seed: number;
  room: DinnerRoom;
  guests: Guest[];
};

function steppedAmount(random: SeededRandom, range: { min: number; max: number; step: number }): number {
  return range.min + range.step * random.int(0, (range.max - range.min) / range.step);
}

function generateGuest(random: SeededRandom, roomId: string, position: number): Guest {
  const profile = workloadProfile;
  const id = `${roomId}-guest-${position + 1}`;
  const dietType = random.weighted(profile.dietWeights);
  const spiceLevel = random.weighted(profile.spiceWeights);
  const allergies = random.chance(profile.allergy.probability)
    ? random.sample(profile.allergy.terms, random.chance(profile.allergy.secondProbability) ? 2 : 1)
    : [];
  const ruledOut = new Set([dietType, ...allergies].flatMap((reason) => wordsRuledOut[reason] ?? []));
  const likes = random
    .sample(profile.foodWords, random.int(profile.likes.min, profile.likes.max))
    .filter((word) => !ruledOut.has(word));
  const dislikes = random
    .sample(profile.foodWords, random.int(profile.dislikes.min, profile.dislikes.max))
    .filter((word) => !likes.includes(word));
  const maxBudgetCents = random.chance(profile.guestBudget.noLimitProbability)
    ? undefined
    : steppedAmount(random, profile.guestBudget.cents);
  const canBring = random.chance(profile.canBringProbability);

  return {
    id,
    roomId,
    name: `Guest ${position + 1}`,
    isHostGuest: position === 0,
    canBring,
    createdAt: FIXED_TIMESTAMP,
    updatedAt: FIXED_TIMESTAMP,
    preference: {
      id: `${id}-preference`,
      guestId: id,
      dietType,
      allergies,
      dislikes,
      likes,
      spiceLevel,
      ...(maxBudgetCents === undefined ? {} : { maxBudgetCents })
    }
  };
}

/**
 * Builds one made-up room with its guests. The result depends only on the
 * format, the case number and the base seed, never on other cases.
 */
export function generateCase(eventType: EventType, index: number, baseSeed: number = DEFAULT_BASE_SEED): MeasuredCase {
  const profile = workloadProfile;
  const seed = seedFrom(baseSeed, eventType, index);
  const random = createSeededRandom(seed);
  const id = `${eventType}-${index}`;
  const roomId = `measure-${id.toLowerCase()}`;

  const guestCount = random.int(profile.guestCount.min, profile.guestCount.max);
  const expectedGuests =
    guestCount +
    (random.chance(profile.extraExpectedGuests.probability)
      ? random.int(profile.extraExpectedGuests.min, profile.extraExpectedGuests.max)
      : 0);
  const totalBudgetCents = random.chance(profile.roomBudget.noBudgetProbability)
    ? undefined
    : steppedAmount(random, profile.roomBudget.perGuestCents) * expectedGuests;
  const guests = Array.from({ length: guestCount }, (_, position) => generateGuest(random, roomId, position));

  return {
    id,
    seed,
    room: {
      id: roomId,
      hostId: "measure-host",
      title: `Measured ${eventFormatLabel(eventType)} ${index}`,
      eventType,
      ...(totalBudgetCents === undefined ? {} : { totalBudgetCents }),
      expectedGuests,
      status: "PLANNING",
      isPublicShareable: false,
      createdAt: FIXED_TIMESTAMP,
      updatedAt: FIXED_TIMESTAMP
    },
    guests
  };
}

/** Cases 0 to count-1 for one format. Asking for more cases never changes the earlier ones. */
export function generateCases(eventType: EventType, count: number, baseSeed: number = DEFAULT_BASE_SEED): MeasuredCase[] {
  return Array.from({ length: count }, (_, index) => generateCase(eventType, index, baseSeed));
}
