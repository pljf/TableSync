import { describe, expect, it } from "vitest";
import type { EventType, GeneratedPlan, Guest } from "@/lib/domain";
import { generateMenuPlansWithStats } from "@/lib/menu-engine/generate-menu-plans";
import { courseSatisfaction, dishPointsForGuest, planSatisfaction } from "@/lib/menu-engine/guest-satisfaction";
import { demoGuests, demoRoom, dishCatalog, eventTypes } from "@/lib/seed-data";
import { scaleCatalog } from "../../scripts/lib/measurement/catalogs";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";
import {
  compareRankings,
  compareWithReference,
  digestOf,
  measureCase,
  measureCasesAcrossEngines,
  measureFormat,
  measureFormatAcrossEngines,
  measureGrowth,
  stableStringify,
  summarizeFormat,
  varietyOf,
  type CaseMeasurement,
  type MeasurableMenuEngine
} from "../../scripts/lib/measurement/menu-measurement";
import { choose, countPossibleMenus } from "../../scripts/lib/measurement/search-space";
import { mean, median, percentile, rounded } from "../../scripts/lib/measurement/statistics";
import { generateMenuPlansByTryingEverythingWithStats, smallEnoughToDouble } from "../reference/compare-engines";
import { generateMenuPlansExhaustiveWithStats } from "../reference/exhaustive-menu-plans";

/** A clock that reports the given run lengths, one after another. */
function clockWithRuns(...durations: number[]): () => number {
  const ticks = durations.flatMap((duration) => [0, duration]);
  let index = 0;
  return () => ticks[Math.min(index++, ticks.length - 1)];
}

const solvedCase = generateCases("BRUNCH", 40).find(
  (item) => item.room.totalBudgetCents !== undefined && generateMenuPlansWithStats({ ...item, dishes: dishCatalog }).result.kind === "success"
)!;
const unsolvedCase = generateCases("BRUNCH", 40).find(
  (item) => generateMenuPlansWithStats({ ...item, dishes: dishCatalog }).result.kind === "no-solution"
)!;

describe("summary numbers", () => {
  it("returns null instead of NaN for an empty list", () => {
    expect([mean([]), median([]), percentile([], 0.95), rounded(null, 2)]).toEqual([null, null, null, null]);
  });

  it("computes the mean, the median and nearest-rank percentiles", () => {
    const oneToTen = [10, 3, 7, 1, 9, 2, 8, 4, 6, 5];
    expect(mean(oneToTen)).toBe(5.5);
    expect(median(oneToTen)).toBe(5.5);
    expect(median([3, 1, 2])).toBe(2);
    expect(percentile(oneToTen, 0.95)).toBe(10);
    expect(percentile(oneToTen, 0.5)).toBe(5);
    expect(percentile(oneToTen, 0)).toBe(1);
    expect(oneToTen[0]).toBe(10);
    expect(() => percentile(oneToTen, 1.5)).toThrow(RangeError);
    expect(rounded(12.3456, 2)).toBe(12.35);
  });
});

describe("answer fingerprints", () => {
  it("gives equal text for equal values whatever the key order, and keeps list order", () => {
    expect(stableStringify({ b: 1, a: { d: [2, 1], c: null } })).toBe('{"a":{"c":null,"d":[2,1]},"b":1}');
    expect(stableStringify({ a: 1, b: undefined })).toBe(stableStringify({ a: 1 }));
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]));
    expect(digestOf("tablesync")).toBe(digestOf("tablesync"));
    expect(digestOf("tablesync")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("search space size by formula", () => {
  it("counts ways to choose", () => {
    expect([choose(5, 2), choose(4, 0), choose(4, 4), choose(3, 5), choose(52, 5)]).toEqual([10, 1, 1, 0, 2598960]);
  });

  const unrestricted: Guest = {
    ...demoGuests[0],
    preference: { ...demoGuests[0].preference, dietType: "OMNIVORE", allergies: [], likes: [], dislikes: [], spiceLevel: "HOT" }
  };
  // The reference in tests/reference builds every possible menu, so its count is the size of the search space.
  const combinationsFor = (eventType: EventType, dishes: typeof dishCatalog) =>
    generateMenuPlansByTryingEverythingWithStats({ room: { ...demoRoom, eventType, totalBudgetCents: undefined }, guests: [unrestricted], dishes })
      .stats.combinationsChecked;

  it.each(eventTypes)("matches what trying everything really checks for an unrestricted %s group", (eventType) => {
    expect(countPossibleMenus(eventType, dishCatalog)).toBeGreaterThan(0);
    expect(countPossibleMenus(eventType, dishCatalog)).toBe(combinationsFor(eventType, dishCatalog));
  });

  it.each(eventTypes.filter((eventType) => eventType !== "DINNER"))("still matches trying everything on a doubled %s catalog", (eventType) => {
    const doubled = scaleCatalog(smallEnoughToDouble(eventType), 2);
    expect(countPossibleMenus(eventType, doubled)).toBe(combinationsFor(eventType, doubled));
  });

  it("grows much faster than the catalog and is zero for an unknown format", () => {
    expect(countPossibleMenus("DINNER", scaleCatalog(dishCatalog, 2))).toBeGreaterThan(countPossibleMenus("DINNER", dishCatalog) * 50);
    expect(countPossibleMenus("FESTIVAL" as EventType, dishCatalog)).toBe(0);
  });
});

describe("comparing the menus offered to one room", () => {
  const menu = (...ids: string[]): GeneratedPlan => ({
    title: "",
    summary: "",
    score: 0,
    estimatedCostCents: 0,
    warnings: [],
    dishes: ids.map((id) => ({ dish: dishCatalog.find((dish) => dish.id === id)!, servings: 4 }))
  });

  it("counts sets of mains, mains served twice, drinks and dishes", () => {
    expect(
      varietyOf([
        menu("black-bean-chili", "steamed-rice", "iced-tea"),
        menu("salmon-rice-bowl", "chickpea-curry", "steamed-rice", "lemonade"),
        menu("chickpea-curry", "salmon-rice-bowl", "garlic-bread", "lemonade")
      ])
    ).toEqual({ setsOfMains: 2, noMainTwice: false, drinks: 2, dishes: 7 });
    expect(
      varietyOf([
        menu("black-bean-chili", "iced-tea"),
        menu("salmon-rice-bowl", "iced-tea"),
        menu("chickpea-curry", "iced-tea")
      ])
    ).toEqual({ setsOfMains: 3, noMainTwice: true, drinks: 1, dishes: 4 });
  });

  it("has nothing to compare unless there are three menus", () => {
    expect(varietyOf([])).toBeNull();
    expect(varietyOf([menu("black-bean-chili"), menu("salmon-rice-bowl")])).toBeNull();
  });
});

describe("measuring one room", () => {
  it("records what the engine returned for a room with a plan", () => {
    const { result, stats } = generateMenuPlansWithStats({ ...solvedCase, dishes: dishCatalog });
    if (result.kind !== "success") throw new Error("expected a plan");
    const measured = measureCase(generateMenuPlansWithStats, solvedCase, dishCatalog, { repeats: 3, now: clockWithRuns(5, 1, 3) });
    const topDishes = result.plans[0].dishes.map(({ dish }) => dish);
    const satisfaction = planSatisfaction(topDishes, solvedCase.guests);
    const byCourse = courseSatisfaction("BRUNCH", topDishes, solvedCase.guests);

    expect(measured).toEqual({
      caseId: solvedCase.id,
      planFound: true,
      noSolutionReasons: [],
      plansReturned: result.plans.length,
      combinationsChecked: stats.combinationsChecked,
      branchesCut: stats.branchesCut,
      lowestCourseSatisfaction: byCourse.lowest,
      averageCourseSatisfaction: byCourse.average,
      lowestGuestSatisfaction: satisfaction.lowest,
      averageGuestSatisfaction: satisfaction.average,
      topPlanKey: topDishes.map((dish) => dish.id).sort().join("|"),
      topPlanDishes: topDishes.length,
      topPlanCostCents: result.plans[0].estimatedCostCents,
      topPlanHasDishSomeoneCannotEat: topDishes.some((dish) => solvedCase.guests.some((guest) => dishPointsForGuest(dish, guest) === 0)),
      budgetUsePercent: (result.plans[0].estimatedCostCents * 100) / solvedCase.room.totalBudgetCents!,
      variety: varietyOf(result.plans),
      runtimeMs: 3,
      resultDigest: digestOf(stableStringify(result))
    });
    expect(measured.budgetUsePercent).toBeLessThanOrEqual(100);
  });

  it("records the reasons and leaves plan numbers empty for a room without a plan", () => {
    const measured = measureCase(generateMenuPlansWithStats, unsolvedCase, dishCatalog, { repeats: 1 });
    expect(measured).toMatchObject({
      planFound: false,
      plansReturned: 0,
      lowestGuestSatisfaction: null,
      averageGuestSatisfaction: null,
      budgetUsePercent: null,
      variety: null
    });
    expect(measured.noSolutionReasons.length).toBeGreaterThan(0);
    expect(new Set(measured.noSolutionReasons).size).toBe(measured.noSolutionReasons.length);
  });

  it("leaves budget use empty when the room has no budget", () => {
    const withoutBudget = { ...solvedCase, room: { ...solvedCase.room, totalBudgetCents: undefined } };
    expect(measureCase(generateMenuPlansWithStats, withoutBudget, dishCatalog, { repeats: 1 })).toMatchObject({
      planFound: true,
      budgetUsePercent: null
    });
  });

  it("times a slow run only once", () => {
    let calls = 0;
    const counting: MeasurableMenuEngine = (input) => {
      calls += 1;
      return generateMenuPlansWithStats(input);
    };
    const measured = measureCase(counting, solvedCase, dishCatalog, { repeats: 5, singleRunAboveMs: 250, now: clockWithRuns(300) });
    expect(calls).toBe(1);
    expect(measured.runtimeMs).toBe(300);
    measureCase(counting, solvedCase, dishCatalog, { repeats: 5, singleRunAboveMs: 250, now: clockWithRuns(2, 2, 2, 2, 2) });
    expect(calls).toBe(6);
  });

  it("refuses an engine that answers the same room in two different ways", () => {
    let calls = 0;
    const unstable: MeasurableMenuEngine = (input) => {
      const outcome = generateMenuPlansWithStats(input);
      calls += 1;
      return calls % 2 === 0 ? { ...outcome, result: { kind: "success", plans: [] } } : outcome;
    };
    expect(() => measureCase(unstable, solvedCase, dishCatalog, { repeats: 2 })).toThrow(/two different answers/);
  });
});

describe("summarizing a format", () => {
  const room = (overrides: Partial<CaseMeasurement>): CaseMeasurement => ({
    caseId: "x",
    planFound: true,
    noSolutionReasons: [],
    plansReturned: 3,
    combinationsChecked: 100,
    branchesCut: { budget: 4, coverage: 2, score: 10, similar: 6 },
    lowestCourseSatisfaction: 55,
    averageCourseSatisfaction: 75,
    lowestGuestSatisfaction: 50,
    averageGuestSatisfaction: 70,
    topPlanKey: "main|side",
    topPlanDishes: 5,
    topPlanCostCents: 4000,
    topPlanHasDishSomeoneCannotEat: false,
    budgetUsePercent: 80,
    variety: { setsOfMains: 3, noMainTwice: true, drinks: 3, dishes: 14 },
    runtimeMs: 2,
    resultDigest: "d",
    ...overrides
  });
  const unsolved = (id: string, reasons: CaseMeasurement["noSolutionReasons"], runtimeMs: number) =>
    room({
      caseId: id,
      planFound: false,
      noSolutionReasons: reasons,
      plansReturned: 0,
      combinationsChecked: 40,
      branchesCut: { budget: 8, coverage: 0, score: 0, similar: 0 },
      lowestCourseSatisfaction: null,
      averageCourseSatisfaction: null,
      lowestGuestSatisfaction: null,
      averageGuestSatisfaction: null,
      topPlanKey: null,
      topPlanDishes: null,
      topPlanCostCents: null,
      topPlanHasDishSomeoneCannotEat: null,
      budgetUsePercent: null,
      variety: null,
      runtimeMs
    });

  it("adds up rooms, reasons, work, satisfaction, budget use and time", () => {
    const summary = summarizeFormat("DINNER", [
      room({ caseId: "a", lowestCourseSatisfaction: 50, averageCourseSatisfaction: 70, lowestGuestSatisfaction: 40, averageGuestSatisfaction: 60, budgetUsePercent: 90, runtimeMs: 1 }),
      room({ caseId: "b", plansReturned: 2, combinationsChecked: 300, lowestCourseSatisfaction: 70, averageCourseSatisfaction: 90, lowestGuestSatisfaction: 60, averageGuestSatisfaction: 80, budgetUsePercent: null, runtimeMs: 4 }),
      unsolved("c", ["BUDGET_LIMIT"], 2),
      unsolved("d", ["GUEST_COVERAGE", "BUDGET_LIMIT"], 3)
    ]);

    expect(summary.eventType).toBe("DINNER");
    expect(summary.rooms).toBe(4);
    expect(summary.results).toMatchObject({
      plansFound: 2,
      plansFoundPercent: 50,
      noSolutionReasons: { BUDGET_LIMIT: 2, GUEST_COVERAGE: 1 },
      plansPerSolvedRoom: 2.5,
      combinationsChecked: { mean: 120, median: 70, max: 300, total: 480 },
      branchesCutPerRoom: { budget: 6, coverage: 1, score: 5, similar: 3 },
      lowestCourseSatisfaction: { mean: 60, worstRoom: 50 },
      averageCourseSatisfaction: { mean: 80 },
      lowestGuestSatisfaction: { mean: 50, worstRoom: 40 },
      averageGuestSatisfaction: { mean: 70 },
      budgetUsePercent: { mean: 90, rooms: 1 }
    });
    expect(summary.timing).toEqual({ medianMs: 2.5, p95Ms: 4, maxMs: 4, totalMs: 10 });
  });

  it("counts how different the three offered menus are, only over the rooms that got three", () => {
    const { variety } = summarizeFormat("DINNER", [
      room({ caseId: "a" }),
      room({ caseId: "b", variety: { setsOfMains: 3, noMainTwice: false, drinks: 2, dishes: 11 } }),
      room({ caseId: "c", variety: { setsOfMains: 1, noMainTwice: false, drinks: 1, dishes: 8 } }),
      room({ caseId: "d", plansReturned: 2, variety: null }),
      unsolved("e", ["BUDGET_LIMIT"], 1)
    ]).results;
    expect(variety).toEqual({
      rooms: 3,
      threeSetsOfMains: { rooms: 2, percent: 66.7 },
      sameMainsEveryTime: { rooms: 1, percent: 33.3 },
      noMainTwice: { rooms: 1, percent: 33.3 },
      threeDrinks: { rooms: 1, percent: 33.3 },
      dishes: 11
    });
  });

  it("compares the first plan of every room under two rankings", () => {
    const before = [
      room({ caseId: "a", lowestCourseSatisfaction: 50, averageCourseSatisfaction: 60, lowestGuestSatisfaction: 40, averageGuestSatisfaction: 50, topPlanKey: "x", topPlanDishes: 6, topPlanCostCents: 5000, topPlanHasDishSomeoneCannotEat: true, budgetUsePercent: 90 }),
      room({ caseId: "b", lowestCourseSatisfaction: 70, averageCourseSatisfaction: 80, lowestGuestSatisfaction: 60, averageGuestSatisfaction: 70, topPlanKey: "y", topPlanDishes: 5, topPlanCostCents: 3000, topPlanHasDishSomeoneCannotEat: false, budgetUsePercent: null }),
      room({ caseId: "c", lowestCourseSatisfaction: 60, averageCourseSatisfaction: 60, lowestGuestSatisfaction: 60, averageGuestSatisfaction: 60, topPlanKey: "z", topPlanDishes: 5, topPlanCostCents: 4000, topPlanHasDishSomeoneCannotEat: true, budgetUsePercent: 80 }),
      unsolved("d", ["BUDGET_LIMIT"], 1)
    ];
    const after = [
      room({ caseId: "a", lowestCourseSatisfaction: 75, averageCourseSatisfaction: 80, lowestGuestSatisfaction: 55, averageGuestSatisfaction: 60, topPlanKey: "x2", topPlanDishes: 5, topPlanCostCents: 4000, topPlanHasDishSomeoneCannotEat: false, budgetUsePercent: 72 }),
      room({ caseId: "b", lowestCourseSatisfaction: 70, averageCourseSatisfaction: 85, lowestGuestSatisfaction: 60, averageGuestSatisfaction: 75, topPlanKey: "y2", topPlanDishes: 5, topPlanCostCents: 3200, topPlanHasDishSomeoneCannotEat: false, budgetUsePercent: null }),
      room({ caseId: "c", lowestCourseSatisfaction: 60, averageCourseSatisfaction: 60, lowestGuestSatisfaction: 60, averageGuestSatisfaction: 60, topPlanKey: "z", topPlanDishes: 5, topPlanCostCents: 4000, topPlanHasDishSomeoneCannotEat: true, budgetUsePercent: 80 }),
      unsolved("d", ["BUDGET_LIMIT"], 1)
    ];

    expect(compareRankings("DINNER", before, after)).toEqual({
      eventType: "DINNER",
      rooms: 4,
      samePlanFound: true,
      roomsWithPlans: 3,
      firstPlanDiffers: { rooms: 2, percent: 66.7 },
      leastSatisfiedGuest: { before: 60, after: 68.33, betterRooms: 1, sameRooms: 2, worseRooms: 0, gainWhereBetter: 25 },
      averageGuest: { before: 66.67, after: 75 },
      wholeTable: { lowest: { before: 53.33, after: 58.33 }, average: { before: 60, after: 65 } },
      withDishSomeoneCannotEatPercent: { before: 66.7, after: 33.3 },
      dishesPerPlan: { before: 5.33, after: 5 },
      costCents: { before: 4000, after: 3733 },
      budgetUsePercent: { before: 85, after: 76, rooms: 2 }
    });
  });

  it("says so when one ranking finds a plan where the other does not, or when the rooms do not match", () => {
    const solved = room({ caseId: "a" });
    const comparison = compareRankings("DINNER", [solved, unsolved("b", ["BUDGET_LIMIT"], 1)], [solved, room({ caseId: "b" })]);
    expect(comparison.samePlanFound).toBe(false);
    expect(comparison.roomsWithPlans).toBe(1);
    expect(() => compareRankings("DINNER", [solved], [room({ caseId: "other" })])).toThrow("same rooms");
    expect(() => compareRankings("DINNER", [solved], [])).toThrow("same rooms");
  });

  it("stays valid when no room got a plan", () => {
    const summary = summarizeFormat("HOTPOT", [unsolved("a", ["MISSING_REQUIRED_DISH"], 1)]);
    expect(summary.results).toMatchObject({
      plansFound: 0,
      plansFoundPercent: 0,
      plansPerSolvedRoom: null,
      lowestGuestSatisfaction: { mean: null, worstRoom: null },
      averageGuestSatisfaction: { mean: null },
      budgetUsePercent: { mean: null, rooms: 0 },
      variety: { rooms: 0, threeSetsOfMains: { rooms: 0, percent: null }, dishes: null }
    });
    expect(() => JSON.parse(JSON.stringify(summary))).not.toThrow();
  });

  it("changes the output fingerprint when any room's answer changes", () => {
    const rooms = [room({ caseId: "a", resultDigest: "1" }), room({ caseId: "b", resultDigest: "2" })];
    const changed = [rooms[0], { ...rooms[1], resultDigest: "3" }];
    expect(summarizeFormat("DINNER", rooms).results.outputDigest).toBe(summarizeFormat("DINNER", rooms).results.outputDigest);
    expect(summarizeFormat("DINNER", changed).results.outputDigest).not.toBe(summarizeFormat("DINNER", rooms).results.outputDigest);
  });
});

describe("measuring a whole format", () => {
  const options = { rooms: 12, repeats: 1, baseSeed: 7 };

  it("gives identical results on every run; only the timing may differ", () => {
    const first = measureFormat(generateMenuPlansWithStats, "PICNIC", dishCatalog, options);
    const second = measureFormat(generateMenuPlansWithStats, "PICNIC", dishCatalog, options);
    expect(second.results).toEqual(first.results);
    expect(first.rooms).toBe(12);
    expect(first.results.plansFound).toBeGreaterThan(0);
    expect(first.results.combinationsChecked.max).toBeLessThanOrEqual(countPossibleMenus("PICNIC", dishCatalog));
  });

  it("notices an engine that returns different plans", () => {
    const fewerPlans: MeasurableMenuEngine = (input) => {
      const outcome = generateMenuPlansWithStats(input);
      return outcome.result.kind === "success"
        ? { ...outcome, result: { kind: "success", plans: outcome.result.plans.slice(0, 1) } }
        : outcome;
    };
    const real = measureFormat(generateMenuPlansWithStats, "PICNIC", dishCatalog, options);
    const changed = measureFormat(fewerPlans, "PICNIC", dishCatalog, options);
    expect(changed.results.outputDigest).not.toBe(real.results.outputDigest);
    expect(changed.results.plansFound).toBe(real.results.plansFound);
  });

  it("measures two engines on the same rooms and reports that their answers are identical", () => {
    const summaries = measureFormatAcrossEngines(
      { reference: generateMenuPlansByTryingEverythingWithStats, app: generateMenuPlansWithStats },
      "PICNIC",
      dishCatalog,
      options
    );
    const comparison = compareWithReference(summaries.reference, summaries.app);
    expect(summaries.app.results.outputDigest).toBe(summaries.reference.results.outputDigest);
    expect(comparison).toMatchObject({ eventType: "PICNIC", rooms: 12, identicalAnswers: true });
    expect(comparison.combinationsChecked.candidate).toBeLessThan(comparison.combinationsChecked.reference);
    expect(comparison.combinationsChecked.timesFewer).toBeGreaterThan(1);
    expect(summaries.reference.results.branchesCutPerRoom).toEqual({ budget: 0, coverage: 0, score: 0, similar: 0 });
    // Measured alone, each engine gives the same reproducible results as when measured side by side.
    expect(measureFormat(generateMenuPlansWithStats, "PICNIC", dishCatalog, options).results).toEqual(summaries.app.results);
  });

  it("compares the original ranking with the new one on real rooms: same rooms solved, nobody's least satisfied guest worse off", () => {
    const cases = measureCasesAcrossEngines(
      { original: generateMenuPlansExhaustiveWithStats, app: generateMenuPlansWithStats },
      "PICNIC",
      dishCatalog,
      { rooms: 40, repeats: 1, baseSeed: 7 }
    );
    expect(cases.app.map((item) => item.caseId)).toEqual(cases.original.map((item) => item.caseId));
    expect(summarizeFormat("PICNIC", cases.app).results).toEqual(
      measureFormat(generateMenuPlansWithStats, "PICNIC", dishCatalog, { rooms: 40, repeats: 1, baseSeed: 7 }).results
    );

    const comparison = compareRankings("PICNIC", cases.original, cases.app);
    expect(comparison.samePlanFound).toBe(true);
    expect(comparison.roomsWithPlans).toBeGreaterThan(10);
    expect(comparison.leastSatisfiedGuest.worseRooms).toBe(0);
    expect(comparison.leastSatisfiedGuest.betterRooms + comparison.leastSatisfiedGuest.sameRooms).toBe(comparison.roomsWithPlans);
    expect(comparison.leastSatisfiedGuest.after!).toBeGreaterThanOrEqual(comparison.leastSatisfiedGuest.before!);
  });

  it("reports that answers differ when a single room's answer differs", () => {
    let calls = 0;
    // After the ten warm-up calls, every second run of a room returns something else.
    const unstable: MeasurableMenuEngine = (input) => {
      const outcome = generateMenuPlansWithStats(input);
      calls += 1;
      return calls > 10 && calls % 2 === 0 && outcome.result.kind === "success" ? { ...outcome, result: { kind: "success", plans: [] } } : outcome;
    };
    const stable: MeasurableMenuEngine = (input) => generateMenuPlansWithStats(input);
    const first = measureFormat(stable, "BBQ", dishCatalog, options);
    expect(compareWithReference(first, measureFormat(stable, "BBQ", dishCatalog, options)).identicalAnswers).toBe(true);
    expect(() => measureFormat(unstable, "BBQ", dishCatalog, { ...options, repeats: 2 })).toThrow(/two different answers/);
    expect(compareWithReference(first, { ...first, results: { ...first.results, outputDigest: "something else" } }).identicalAnswers).toBe(false);
    expect(compareWithReference(first, { ...first, rooms: first.rooms + 1 }).identicalAnswers).toBe(false);
  });

  it("measures the same rooms on a larger made-up catalog", () => {
    const plain = measureGrowth(generateMenuPlansWithStats, "BRUNCH", dishCatalog, { catalogSize: 1, rooms: 4, repeats: 1, baseSeed: 7 });
    const doubled = measureGrowth(generateMenuPlansWithStats, "BRUNCH", dishCatalog, { catalogSize: 2, rooms: 4, repeats: 1, baseSeed: 7 });
    expect(plain).toMatchObject({ eventType: "BRUNCH", catalogSize: 1, dishes: dishCatalog.length, rooms: 4 });
    expect(doubled).toMatchObject({ catalogSize: 2, dishes: dishCatalog.length * 2, rooms: 4 });
    expect(doubled.possibleMenus).toBe(countPossibleMenus("BRUNCH", scaleCatalog(dishCatalog, 2, 7)));
    expect(doubled.combinationsChecked.max!).toBeLessThanOrEqual(doubled.possibleMenus);
    expect(doubled.combinationsChecked.mean!).toBeGreaterThan(plain.combinationsChecked.mean!);
    expect(doubled.plansFound).toBeGreaterThanOrEqual(plain.plansFound);
  });
});
