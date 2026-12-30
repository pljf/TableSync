/**
 * The interactive example, without a page and without a server: every step takes
 * a gathering and returns the next one. The people are made up. The menus, the
 * reasons and the shopping list are not: they come from the same code as in the
 * app and are worked out in the browser of the reader.
 */
import type { DinnerRoom, EventType, GeneratedPlan, GeneratedShoppingItem, Guest, NoSolutionReport, Vote, VoteValue } from "@/lib/domain";
import { explainNoMenu } from "@/lib/menu-engine/explain-no-menu";
import { generateMenuPlansWithStats } from "@/lib/menu-engine/generate-menu-plans";
import { objectionsFromVotes } from "@/lib/menu-engine/vote-objections";
import { dishCatalog } from "@/lib/seed-data";
import { generateShoppingList } from "@/lib/shopping-engine/generate-shopping-list";

/** What a reader can set. Everything else follows from it. */
export type GatheringDetails = {
  id: string;
  title: string;
  eventType: EventType;
  /** A day, for example "2027-01-09". */
  date: string;
  location: string;
  budgetCents?: number;
  photoId: string;
  /** The first guest is the reader. */
  guests: Guest[];
};

export type ExampleMenu = GeneratedPlan & { id: string; votes: Vote[] };
export type ExampleGrocery = GeneratedShoppingItem & { id: string; checked: boolean };

export type Gathering = GatheringDetails & {
  /** The menus of every round, the newest round last. Empty when no menu fits. */
  rounds: ExampleMenu[][];
  /** Why no menu fits. */
  report?: NoSolutionReport;
  /** How many complete menus the last search had to build. */
  menusBuilt: number;
  chosenMenuId?: string;
  /** For the chosen menu, and for the first one as long as none is chosen. */
  groceries: ExampleGrocery[];
  /** How the gathering was set up, to go back to. */
  setUp: GatheringDetails;
};

const someTime = "2026-12-29T12:00:00.000Z";

function roomOf({ id, title, eventType, location, budgetCents, guests }: GatheringDetails): DinnerRoom {
  return {
    id, title, eventType, location,
    hostId: "example-host",
    totalBudgetCents: budgetCents,
    expectedGuests: guests.length,
    status: "PLANNING",
    isPublicShareable: false,
    createdAt: someTime,
    updatedAt: someTime
  };
}

const withVotes = (plans: GeneratedPlan[]): ExampleMenu[] =>
  plans.map((plan) => ({ ...plan, id: plan.dishes.map(({ dish }) => dish.id).sort().join("+"), votes: [] }));

export const currentMenus = ({ rounds }: Pick<Gathering, "rounds">): ExampleMenu[] => rounds.at(-1) ?? [];
export const chosenMenu = ({ rounds, chosenMenuId }: Gathering): ExampleMenu | undefined => rounds.flat().find((menu) => menu.id === chosenMenuId);

function withGroceries(gathering: Gathering): Gathering {
  const menu = chosenMenu(gathering) ?? currentMenus(gathering)[0];
  if (!menu) {
    return { ...gathering, groceries: [] };
  }
  const room = roomOf(gathering);
  const plan = { ...menu, roomId: room.id, status: "FINALIZED" as const, createdAt: someTime, updatedAt: someTime };
  const items = generateShoppingList({ room, guests: gathering.guests, plan });
  return { ...gathering, groceries: items.map((item) => ({ ...item, id: `${item.ingredient.id}-${item.unit}`, checked: false })) };
}

/** Looks for menus from scratch: for a new gathering, and after any change to what the menus are based on. */
export function planGathering({ id, title, eventType, date, location, budgetCents, photoId, guests, setUp }: GatheringDetails & { setUp?: GatheringDetails }): Gathering {
  const details = { id, title, eventType, date, location, budgetCents, photoId, guests };
  const input = { room: roomOf(details), guests, dishes: dishCatalog };
  const { result, stats } = generateMenuPlansWithStats(input);
  const planned = { ...details, setUp: setUp ?? details, menusBuilt: stats.combinationsChecked, groceries: [] };
  return result.kind === "success"
    ? withGroceries({ ...planned, rounds: [withVotes(result.plans)] })
    : { ...planned, rounds: [], report: { ...result.report, ...explainNoMenu(input) } };
}

export const startOver = (gathering: Gathering): Gathering => planGathering(gathering.setUp);

/** What a change did to the menus, in one sentence. */
export function describeChange(before: Gathering, after: Gathering): string {
  const menus = currentMenus(after);
  if (menus.length === 0) {
    return "Now no menu fits any more. The menu page says why, and what does.";
  }
  const known = new Set(currentMenus(before).map((menu) => menu.id));
  const added = menus.filter((menu) => !known.has(menu.id)).length;
  if (added === 0) {
    return "The menus stay the same.";
  }
  return added === menus.length ? "All menus are new." : `${added} of ${menus.length} menus ${added === 1 ? "is" : "are"} new.`;
}

/** Three menus nobody has seen yet, which take the vetoes into account. Returns the same gathering when there are none left. */
export function findNewMenus(gathering: Gathering): Gathering {
  const seen = gathering.rounds.flat();
  const { result, stats } = generateMenuPlansWithStats({
    room: roomOf(gathering),
    guests: gathering.guests,
    dishes: dishCatalog,
    earlier: { menus: seen, objections: objectionsFromVotes(seen) }
  });
  if (result.kind !== "success" || result.plans.length === 0) {
    return gathering;
  }
  const rounds = [...gathering.rounds, withVotes(result.plans)];
  return withGroceries({ ...gathering, rounds, chosenMenuId: undefined, menusBuilt: stats.combinationsChecked });
}

/** The reader's vote for a menu. */
export function castVote(gathering: Gathering, menuId: string, value: VoteValue, reason?: string): Gathering {
  const guestId = gathering.guests[0].id;
  const vote: Vote = { id: `vote-${menuId}`, planId: menuId, guestId, value, reason, createdAt: someTime, updatedAt: someTime };
  return {
    ...gathering,
    rounds: gathering.rounds.map((menus) => menus.map((menu) => (menu.id === menuId ? { ...menu, votes: [vote] } : menu)))
  };
}

/** Chooses a menu, or takes the choice back, and writes the shopping list for it. */
export function chooseMenu(gathering: Gathering, menuId?: string): Gathering {
  return withGroceries({ ...gathering, chosenMenuId: menuId });
}

/** Hands an item to another shopper, or marks it as bought. */
export function changeGrocery(gathering: Gathering, groceryId: string, change: Partial<Pick<ExampleGrocery, "assignedToGuestId" | "checked">>): Gathering {
  return { ...gathering, groceries: gathering.groceries.map((item) => (item.id === groceryId ? { ...item, ...change } : item)) };
}
