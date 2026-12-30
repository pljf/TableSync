import type { ActivityType, DietType, EventType, RoomStatus, SpiceLevel, VoteValue } from "@/lib/domain";

export function formatMoney(cents?: number): string {
  if (typeof cents !== "number") {
    return "Not set";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2
  }).format(cents / 100);
}

/** "1 veto", "2 vetoes". */
export function formatCount(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "rice", "rice and beans", "rice, beans and corn". */
export function joinWords(words: string[], lastJoinedBy = "and"): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${lastJoinedBy} ${words.at(-1)}`;
}

/** Units that change when there is more than one. Short units like lb and tbsp never do. */
const pluralUnits: Record<string, string> = {
  bag: "bags", block: "blocks", bottle: "bottles", box: "boxes", bunch: "bunches", can: "cans", carton: "cartons",
  case: "cases", cup: "cups", head: "heads", jar: "jars", loaf: "loaves", pack: "packs", pint: "pints", tub: "tubs"
};

/** An amount the way people say it: "5 cans", "1 loaf", "2 lb", and just "3" for food counted one by one. */
export function formatAmount(quantity: number, unit: string): string {
  if (unit === "each") {
    return String(quantity);
  }
  return `${quantity} ${quantity > 1 ? (pluralUnits[unit] ?? unit) : unit}`;
}

export function formatDate(value?: string): string {
  if (!value) {
    return "Date TBD";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

export function humanize(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** The name of a section of the grocery list. */
export function groceryCategoryLabel(category: string): string {
  return category === "MEAT_SEAFOOD" ? "Meat and seafood" : humanize(category);
}

export function statusTone(status: RoomStatus): "neutral" | "info" | "success" | "warning" {
  if (status === "FINALIZED") {
    return "success";
  }
  if (status === "VOTING" || status === "PLANNING") {
    return "warning";
  }
  if (status === "COLLECTING_PREFERENCES") {
    return "info";
  }
  return "neutral";
}

export const eventTypeLabels: Record<EventType, string> = {
  DINNER: "Dinner",
  POTLUCK: "Potluck",
  HOTPOT: "Hotpot",
  BBQ: "BBQ",
  PICNIC: "Picnic",
  BRUNCH: "Brunch",
  OTHER: "Other"
};

export const dietLabels: Record<DietType, string> = {
  OMNIVORE: "Omnivore",
  VEGETARIAN: "Vegetarian",
  VEGAN: "Vegan",
  PESCATARIAN: "Pescatarian",
  HALAL: "Halal",
  KOSHER: "Kosher",
  GLUTEN_FREE: "Gluten-free"
};

export const spiceLabels: Record<SpiceLevel, string> = {
  NONE: "No spice",
  MILD: "Mild",
  MEDIUM: "Medium",
  HOT: "Hot"
};

export const voteLabels: Record<VoteValue, string> = {
  LIKE: "Like",
  NEUTRAL: "Neutral",
  VETO: "Veto"
};

export const activityLabels: Record<ActivityType, string> = {
  ROOM_CREATED: "Room created",
  GUEST_JOINED: "Guest joined",
  PREFERENCE_UPDATED: "Preference updated",
  PLANS_GENERATED: "Plans generated",
  PLAN_GENERATION_FAILED: "Plan generation needs attention",
  PREFERENCES_REOPENED: "Preferences reopened",
  VOTE_CAST: "Vote cast",
  PLAN_FINALIZED: "Plan finalized",
  FINALIZATION_UNDONE: "Finalization undone",
  SHOPPING_GENERATED: "Shopping generated",
  ITEM_ASSIGNED: "Item assigned",
  ITEM_CHECKED: "Item checked",
  CONTRIBUTION_ASSIGNED: "Contribution updated",
  CONTRIBUTION_READY: "Contribution readiness updated"
};

