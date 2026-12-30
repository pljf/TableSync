/**
 * Measures whether voting helps a group find a menu that nobody vetoes.
 *
 *   npm run measure:votes                             print the table only
 *   npm run measure:votes -- --out docs/evidence/votes/second-round.json --label second-round
 *   npm run measure:votes -- --rooms 40               a quick look
 *
 * The groups are the seeded rooms of the menu measurements. How the made-up
 * guests vote is explained in scripts/lib/vote-measurement/voting.ts. It is a
 * test of the method with invented votes; it says nothing about real groups.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { eventFormatLabel } from "../src/lib/event-formats";
import { dishCatalog, eventTypes } from "../src/lib/seed-data";
import { DEFAULT_BASE_SEED, workloadProfile } from "./lib/measurement/guest-groups";
import {
  measureVoting,
  ROUNDS,
  summarizeVoting,
  votingMethods,
  type VotingMethod,
  type VotingSummary
} from "./lib/vote-measurement/voting";

const { values: flags } = parseArgs({
  options: { rooms: { type: "string" }, seed: { type: "string" }, label: { type: "string" }, out: { type: "string" }, help: { type: "boolean" } }
});

function wholeNumber(name: string, value: string | undefined, fallback: number, minimum: number): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum) {
    throw new Error(`--${name} must be a whole number of ${minimum} or more, received "${value}".`);
  }
  return parsed;
}

function gitState(): { commit: string | null; uncommittedChanges: boolean | null } {
  try {
    const run = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
    return { commit: run("rev-parse", "HEAD"), uncommittedChanges: run("status", "--porcelain").length > 0 };
  } catch {
    return { commit: null, uncommittedChanges: null };
  }
}

function print(name: string, summary: VotingSummary): void {
  for (const method of Object.keys(votingMethods) as VotingMethod[]) {
    const first = method === "same-again";
    const cells = summary.found[method].map(({ percent }) => (percent === null ? "-" : `${percent.toFixed(1)}%`).padStart(7));
    console.log(
      `${(first ? name : "").padEnd(9)}${(first ? String(summary.roomsWhereItIsPossible) : "").padStart(6)}  ${method.padEnd(12)}${cells.join("")}`
    );
  }
}

function main(): void {
  if (flags.help) {
    console.log("Usage: npm run measure:votes -- [--rooms N] [--seed N] [--label TEXT] [--out FILE]");
    return;
  }
  const rooms = wholeNumber("rooms", flags.rooms, 300, 1);
  const baseSeed = wholeNumber("seed", flags.seed, DEFAULT_BASE_SEED, 0);
  console.log(`Seed ${baseSeed}, ${rooms} made-up rooms per format, up to ${ROUNDS} rounds of voting`);
  console.log("Share of the rooms that were offered a menu nobody vetoes, after 1, 2, ... rounds\n");
  console.log(`Format    Rooms  Method      ${Array.from({ length: ROUNDS }, (_, index) => `round ${index + 1}`.padStart(7)).join("")}`);

  const cases = eventTypes.map((eventType) => ({ eventType, measured: measureVoting(eventType, dishCatalog, rooms, baseSeed) }));
  const formats = cases.map(({ eventType, measured }) => ({ eventType, ...summarizeVoting(measured) }));
  formats.forEach((summary) => print(eventFormatLabel(summary.eventType), summary));
  const all = summarizeVoting(cases.flatMap(({ measured }) => measured));
  print("All", all);
  console.log("\n'Rooms' counts the rooms where such a menu exists at all.");

  if (!flags.out) {
    console.log("Nothing was saved. Add --out FILE to keep these results.");
    return;
  }
  const document = {
    meta: {
      schema: 1,
      label: flags.label ?? "unnamed",
      methods: votingMethods,
      generatedAt: new Date().toISOString(),
      ...gitState(),
      settings: { baseSeed, roomsPerFormat: rooms, rounds: ROUNDS, menusPerRound: 3 },
      catalogDishes: dishCatalog.length,
      foodWords: workloadProfile.foodWords,
      howToRead: [
        "Rooms, guests and votes are made up from a fixed seed. They describe this test, not real groups.",
        "Every guest secretly dislikes one of the food words, one they did not write in their preferences. They veto every menu that serves it in a main dish or a side they could eat, and answer Neutral to every other menu.",
        "'roomsWhereItIsPossible' counts the rooms where at least one menu that fits the group would be vetoed by nobody. The percentages are of these rooms.",
        "'found' says in how many of them such a menu was among the menus offered after 1, 2, ... rounds. All methods share the first round.",
        "All results are the same on every machine for the same commit, seed and settings."
      ]
    },
    results: { all, formats }
  };
  const target = path.resolve(flags.out);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`);
  console.log(`Saved to ${flags.out}`);
}

main();
