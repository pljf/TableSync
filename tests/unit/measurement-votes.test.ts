import { describe, expect, it } from "vitest";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { demoGuests, dishCatalog } from "@/lib/seed-data";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";
import {
  bothers,
  measureVoting,
  measureVotingCase,
  ROUNDS,
  secretDislikes,
  summarizeVoting,
  type VotingCase
} from "../../scripts/lib/vote-measurement/voting";

const dish = (id: string) => dishCatalog.find((item) => item.id === id)!;

describe("the made-up voters", () => {
  it("get the same secret on every run, and never one they wrote in their preferences", () => {
    for (const item of generateCases("DINNER", 40)) {
      const secrets = secretDislikes(item);
      expect(secretDislikes(item)).toEqual(secrets);
      for (const guest of item.guests) {
        expect([...guest.preference.likes, ...guest.preference.dislikes]).not.toContain(secrets.get(guest.id));
        expect(secrets.get(guest.id)).toBeTruthy();
      }
    }
  });

  it("are bothered by their food in a main or a side they could eat, and by nothing else", () => {
    const guest = { ...demoGuests[0], preference: { ...demoGuests[0].preference, dietType: "OMNIVORE" as const, allergies: [], spiceLevel: "HOT" as const } };
    const vegan = { ...guest, preference: { ...guest.preference, dietType: "VEGAN" as const } };
    expect(bothers(dish("beef-bulgogi-rice-bowl"), guest, "beef")).toBe(true);
    expect(bothers(dish("beef-bulgogi-rice-bowl"), guest, "tofu")).toBe(false);
    // A vegan would not eat the beef anyway, so it is no reason to veto.
    expect(bothers(dish("beef-bulgogi-rice-bowl"), vegan, "beef")).toBe(false);
    expect(bothers(dish("steamed-rice"), guest, "rice")).toBe(true);
    expect(bothers(dish("coconut-rice-pudding"), guest, "rice")).toBe(false);
  });
});

describe("measuring rounds of votes", () => {
  it("gives every method the same first round, and the old way nothing after it", () => {
    for (const item of generateCases("POTLUCK", 30)) {
      const measured = measureVotingCase(item, dishCatalog);
      if (measured === null) {
        expect(generateMenuPlans({ room: item.room, guests: item.guests, dishes: dishCatalog }).kind).toBe("no-solution");
        continue;
      }
      const { "same-again": again, "new-menus": fresh, "votes-count": learned } = measured.foundInRound;
      expect([1, null]).toContain(again);
      expect(fresh === 1).toBe(again === 1);
      expect(learned === 1).toBe(again === 1);
      // Nobody can find a menu that does not exist.
      if (!measured.possible) expect([again, fresh, learned]).toEqual([null, null, null]);
    }
  });

  it("adds up in how many rooms a menu nobody vetoes was offered after each round", () => {
    const found = (possible: boolean, again: number | null, fresh: number | null, learned: number | null): VotingCase => ({
      caseId: "x",
      possible,
      foundInRound: { "same-again": again, "new-menus": fresh, "votes-count": learned }
    });
    const summary = summarizeVoting([found(true, 1, 1, 1), found(true, null, 3, 2), found(true, null, null, 5), found(false, null, null, null)]);
    expect(summary.roomsWithMenus).toBe(4);
    expect(summary.roomsWhereItIsPossible).toBe(3);
    expect(summary.found["same-again"].map(({ rooms }) => rooms)).toEqual([1, 1, 1, 1, 1]);
    expect(summary.found["new-menus"].map(({ rooms }) => rooms)).toEqual([1, 1, 2, 2, 2]);
    expect(summary.found["votes-count"].map(({ rooms }) => rooms)).toEqual([1, 2, 2, 2, 3]);
    expect(summary.found["votes-count"][1]).toEqual({ rounds: 2, rooms: 2, percent: 66.7 });
    expect(summarizeVoting([]).found["votes-count"][0].percent).toBeNull();
  });

  it("finds such a menu in more rooms when the vetoes count", () => {
    const { found } = summarizeVoting(measureVoting("BRUNCH", dishCatalog, 60, 20261224));
    const last = ROUNDS - 1;
    expect(found["votes-count"][1].rooms).toBeGreaterThan(found["same-again"][last].rooms);
    expect(found["votes-count"][last].rooms).toBeGreaterThanOrEqual(found["new-menus"][last].rooms);
  });
});
