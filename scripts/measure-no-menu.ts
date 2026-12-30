/**
 * Measures how often a group gets no menu, why, and whether the report has
 * something else to offer.
 *
 *   npm run measure:no-menu                             print the table only
 *   npm run measure:no-menu -- --out docs/evidence/no-menu/reasons.json --label reasons
 *   npm run measure:no-menu -- --rooms 40               a quick look
 *
 * The groups are the seeded rooms of the menu measurements. They are made up on
 * purpose with tight budgets and many allergies; they say nothing about how
 * often a real group is left without a menu.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { eventFormatLabel } from "../src/lib/event-formats";
import { dishCatalog, eventTypes } from "../src/lib/seed-data";
import { DEFAULT_BASE_SEED } from "./lib/measurement/guest-groups";
import { addedDishes, measureNoMenu, summarizeNoMenu, type NoMenuSummary } from "./lib/no-menu-measurement/no-menu";

const { values: flags } = parseArgs({
  options: { rooms: { type: "string" }, seed: { type: "string" }, label: { type: "string" }, out: { type: "string" }, help: { type: "boolean" } }
});

const catalogs = {
  before: { label: `without the ${addedDishes.length} added dishes`, dishes: dishCatalog.filter((dish) => !addedDishes.includes(dish.id)) },
  now: { label: "all dishes (the app)", dishes: dishCatalog }
};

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

function printRow(name: string, { results }: NoMenuSummary): void {
  const cells = [results.rooms, results.withMenu, results.onlyTheBudgetIsTooLow, results.needsLeaveNoMenuAtAnyPrice, results.anotherFormatHasAMenu];
  console.log(`${name.padEnd(9)}${cells.map((cell) => String(cell).padStart(12)).join("")}`);
}

function main(): void {
  if (flags.help) {
    console.log("Usage: npm run measure:no-menu -- [--rooms N] [--seed N] [--label TEXT] [--out FILE]");
    return;
  }
  const rooms = wholeNumber("rooms", flags.rooms, 300, 1);
  const baseSeed = wholeNumber("seed", flags.seed, DEFAULT_BASE_SEED, 0);
  console.log(`Seed ${baseSeed}, ${rooms} made-up rooms per format\n`);

  const measured = Object.fromEntries(Object.entries(catalogs).map(([name, { label, dishes }]) => {
    console.log(`${label}, ${dishes.length} dishes`);
    console.log(`${"Format".padEnd(9)}${["Rooms", "Menu", "Too costly", "Needs", "Other format"].map((title) => title.padStart(12)).join("")}`);
    const cases = eventTypes.map((eventType) => ({ eventType, rooms: measureNoMenu(eventType, dishes, rooms, baseSeed) }));
    const formats = cases.map((item) => ({ eventType: item.eventType, ...summarizeNoMenu(item.rooms) }));
    formats.forEach((summary) => printRow(eventFormatLabel(summary.eventType), summary));
    const all = summarizeNoMenu(cases.flatMap((item) => item.rooms));
    printRow("All", all);
    console.log(`Time per report: median ${all.timing.medianMs} ms, slowest ${all.timing.maxMs} ms\n`);
    return [name, { label, dishes: dishes.length, all, formats }];
  }));

  if (!flags.out) {
    console.log("Nothing was saved. Add --out FILE to keep these results.");
    return;
  }
  const document = {
    meta: {
      schema: 1,
      label: flags.label ?? "unnamed",
      generatedAt: new Date().toISOString(),
      ...gitState(),
      machine: { cpu: os.cpus()[0]?.model ?? "unknown", node: process.version, platform: `${process.platform} ${process.arch}` },
      settings: { baseSeed, roomsPerFormat: rooms },
      addedDishes,
      howToRead: [
        "Rooms and guests are made up from a fixed seed, with tight budgets and many allergies on purpose. They describe this test, not real groups.",
        "'before' and 'now' run the same code on the same rooms. Only the dishes in 'addedDishes' are left out of 'before'.",
        "'onlyTheBudgetIsTooLow' and 'needsLeaveNoMenuAtAnyPrice' add up to 'withoutMenu'. 'needsInTheReason' says how many needs the reason has: 'one' when a single need of the group is enough on its own.",
        "'anotherFormatHasAMenu' counts the rooms without a menu whose guests would get one in another format, with the same budget.",
        "'results' are the same on every machine for the same commit, seed and settings. 'timing' depends on the machine."
      ]
    },
    catalogs: measured
  };
  const target = path.resolve(flags.out);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`);
  console.log(`Saved to ${flags.out}`);
}

main();
