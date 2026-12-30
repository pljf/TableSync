/** The made-up people and gatherings of the interactive example. */
import type { EventType, Guest, Preference } from "@/lib/domain";
import type { GatheringDetails } from "@/lib/example/gathering";

type Person = { name: string; note: string; canBring?: boolean } & Partial<Preference>;

const people: Person[] = [
  { name: "Jamie", note: "Host · You", likes: ["chickpeas", "fruit"], canBring: true, maxBudgetCents: 4000 },
  { name: "Alex", note: "Ready to help with groceries", dietType: "VEGETARIAN", likes: ["pasta"], canBring: true, maxBudgetCents: 3500 },
  { name: "Morgan", note: "Likes a little spice", allergies: ["peanuts"], likes: ["curry"], spiceLevel: "HOT" },
  { name: "Taylor", note: "Always up for dessert", likes: ["brownies"], dislikes: ["mushrooms"] },
  { name: "Sam", note: "Happy to try something new", likes: ["rice"], spiceLevel: "MILD", canBring: true, maxBudgetCents: 2500 },
  { name: "Riley", note: "Ready to help with groceries", dietType: "VEGETARIAN", likes: ["spinach"], canBring: true, maxBudgetCents: 3000 },
  { name: "Casey", note: "Never says no to a grill", likes: ["chicken"] },
  { name: "Jordan", note: "Brings the good mood", dietType: "GLUTEN_FREE", likes: ["potatoes"] }
];

/** Guests of a gathering: the sample people first, and after them as many as needed who eat everything. */
export function sampleGuests(gatheringId: string, count: number): Guest[] {
  return Array.from({ length: count }, (_, index): Guest => {
    const { name, note, canBring = false, ...needs }: Person = people[index] ?? { name: `Guest ${index + 1}`, note: "Example guest" };
    const id = `${gatheringId}-guest-${index + 1}`;
    return {
      id, name, canBring,
      roomId: gatheringId,
      isHostGuest: index === 0,
      createdAt: "", updatedAt: "",
      preference: { id: `${id}-needs`, guestId: id, dietType: "OMNIVORE", spiceLevel: "MEDIUM", allergies: [], likes: [], dislikes: [], notes: note, ...needs }
    };
  });
}

/** The same guests, with other needs for one of them. */
export function withNeeds(guests: Guest[], name: string, needs: Partial<Preference>): Guest[] {
  return guests.map((guest) => (guest.name === name ? { ...guest, preference: { ...guest.preference, ...needs } } : guest));
}

/** Changes to try with one click. They need Alex and Morgan at the table. */
export const experiments: Array<{ label: string; change: (gathering: GatheringDetails) => Partial<GatheringDetails> }> = [
  { label: "Alex turns vegan", change: ({ guests }) => ({ guests: withNeeds(guests, "Alex", { dietType: "VEGAN" }) }) },
  { label: "A BBQ for only $55", change: () => ({ eventType: "BBQ", budgetCents: 5500 }) },
  {
    label: "A Hotpot, but Morgan can’t eat rice",
    change: ({ guests }) => ({ eventType: "HOTPOT", guests: withNeeds(guests, "Morgan", { allergies: ["peanuts", "rice"] }) })
  }
];

/** The first Saturday (6) or Sunday (0) at least `days` days from now, so that the example never lies in the past. */
export function nextDay(today: Date, weekday: number, days: number): string {
  const date = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + days));
  date.setUTCDate(date.getUTCDate() + ((weekday - date.getUTCDay() + 7) % 7));
  return date.toISOString().slice(0, 10);
}

export function sampleGatherings(today: Date): GatheringDetails[] {
  const gathering = (id: string, title: string, eventType: EventType, date: string, location: string, budgetCents: number, guestCount: number, photoId: string) =>
    ({ id, title, eventType, date, location, budgetCents, photoId, guests: sampleGuests(id, guestCount) });
  return [
    gathering("supper", "Saturday supper club", "DINNER", nextDay(today, 6, 7), "Jamie’s place", 12000, 6, "shared-table"),
    gathering("brunch", "A slow Sunday brunch", "BRUNCH", nextDay(today, 0, 7), "Alex’s kitchen", 7000, 4, "brunch-avocado-bean-toast"),
    gathering("potluck", "Garden potluck", "POTLUCK", nextDay(today, 6, 14), "The community garden", 15000, 8, "vegetarian-pasta-bake")
  ];
}
