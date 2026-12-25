import { describe, expect, it } from "vitest";
import type { GeneratedShoppingItem, Guest } from "@/lib/domain";
import { demoGuests, ingredients } from "@/lib/seed-data";
import {
  compareIds,
  compareSplitQuality,
  fairShares,
  isUsableCost,
  qualityOfPayments,
  splitQuality,
  volunteersOf,
  type Volunteer
} from "@/lib/shopping-engine/fair-shares";
import { createSeededRandom } from "../../scripts/lib/measurement/seeded-random";

function volunteer(id: string, limitCents = Infinity, startCents = 0): Volunteer {
  return { id, limitCents, startCents };
}

/** Fair shares in plain cents. */
function shares(volunteers: Volunteer[], totalCents: number): number[] {
  const { scale, scaledShares } = fairShares(volunteers, totalCents);
  return scaledShares.map((share) => share / scale);
}

function guest(id: string, maxBudgetCents?: number, canBring = true): Guest {
  return { ...demoGuests[0], id, name: id, canBring, preference: { ...demoGuests[0].preference, maxBudgetCents } };
}

function item(cost: number | undefined, assignedToGuestId?: string): GeneratedShoppingItem {
  return { ingredient: ingredients.rice, quantity: 1, unit: "cup", estimatedCostCents: cost, assignedToGuestId };
}

const ana = volunteer("ana", 1000);
const ben = volunteer("ben", 4000);
const cy = volunteer("cy");

describe("fair shares: equal dollars per volunteer, within each limit", () => {
  it("lets the others share what a limit leaves over", () => {
    // $15 each would be equal, but Ana stops at $10, so Ben and Cy share the other $35.
    expect(shares([ana, ben, cy], 4500)).toEqual([1000, 1750, 1750]);
  });

  it("is an equal split while no limit is reached", () => {
    expect(shares([ana, ben, cy], 2400)).toEqual([800, 800, 800]);
    expect(shares([ana, ben, cy], 3000)).toEqual([1000, 1000, 1000]);
  });

  it("treats a volunteer without a limit like everyone else until the limits are reached", () => {
    // Ana and Ben are both at their limits; only Cy can take the rest.
    expect(shares([ana, ben, cy], 12000)).toEqual([1000, 4000, 7000]);
  });

  it("never asks for less than a claimed Potluck dish already costs", () => {
    // Ana's dish cost $30. Of $60 in total she pays no groceries; Ben and Cy share the other $30.
    expect(shares([volunteer("ana", Infinity, 3000), volunteer("ben"), volunteer("cy")], 6000)).toEqual([3000, 1500, 1500]);
    // Once the equal amount passes $30, she joins in again.
    expect(shares([volunteer("ana", Infinity, 3000), volunteer("ben"), volunteer("cy")], 12000)).toEqual([4000, 4000, 4000]);
  });

  it("leaves a volunteer whose claimed dish already exceeds their limit where they are", () => {
    expect(shares([volunteer("ana", 500, 700), volunteer("ben")], 2700)).toEqual([700, 2000]);
  });

  it("returns what is already paid when nothing is placed, and the limits when everything is used", () => {
    expect(shares([volunteer("ana", 1000, 500), volunteer("ben", 2000)], 500)).toEqual([500, 0]);
    expect(shares([volunteer("ana", 1000), volunteer("ben", 2000)], 3000)).toEqual([1000, 2000]);
    expect(fairShares([], 0)).toEqual({ scale: 1, scaledShares: [] });
  });

  it("keeps a share of a fraction of a cent exact by scaling", () => {
    // $10 between three people: 333.33... cents each, returned as 1000 with a scale of 3.
    expect(fairShares([volunteer("a"), volunteer("b"), volunteer("c")], 1000)).toEqual({ scale: 3, scaledShares: [1000, 1000, 1000] });
    // Ana is held at her $2 limit and is scaled as well: 2 x 200.
    expect(fairShares([volunteer("ana", 200), volunteer("b"), volunteer("c")], 1001)).toEqual({ scale: 2, scaledShares: [400, 801, 801] });
  });

  it("adds up to the total, respects every bound and uses one common level, on 20,000 seeded inputs", () => {
    const random = createSeededRandom("fair shares");
    for (let round = 0; round < 20000; round += 1) {
      const volunteers = Array.from({ length: random.int(1, 8) }, (_, index) =>
        volunteer(`v${index}`, random.chance(0.4) ? Infinity : random.int(0, 60) * 100, random.chance(0.3) ? random.int(0, 4000) : 0));
      const lowest = volunteers.map((entry) => entry.startCents);
      const highest = volunteers.map((entry) => Math.max(entry.limitCents, entry.startCents));
      const least = lowest.reduce((sum, value) => sum + value, 0);
      const most = highest.reduce((sum, value) => sum + value, 0);
      const total = most === Infinity ? least + random.int(0, 30000) : random.int(least, most);

      const { scale, scaledShares } = fairShares(volunteers, total);
      expect(scaledShares.every(Number.isInteger), `round ${round}: whole numbers`).toBe(true);
      expect(scaledShares.reduce((sum, share) => sum + share, 0), `round ${round}: adds up`).toBe(scale * total);

      // The level is the share of anyone who is strictly between their two bounds.
      const between = scaledShares.filter((share, index) => share > scale * lowest[index] && share < scale * highest[index]);
      expect(new Set(between).size, `round ${round}: one level`).toBeLessThanOrEqual(1);
      scaledShares.forEach((share, index) => {
        expect(share, `round ${round}: at least what is already paid`).toBeGreaterThanOrEqual(scale * lowest[index]);
        expect(share, `round ${round}: at most the limit`).toBeLessThanOrEqual(scale * highest[index]);
        if (between.length > 0 && share < between[0]) {
          expect(share, `round ${round}: below the level only at the limit`).toBe(scale * highest[index]);
        }
        if (between.length > 0 && share > between[0]) {
          expect(share, `round ${round}: above the level only at what is already paid`).toBe(scale * lowest[index]);
        }
      });
    }
  });
});

describe("the volunteers of a shopping split", () => {
  it("are the guests who can bring groceries, ordered by id whatever order they arrive in", () => {
    const guests = [guest("cy"), guest("zed", 900, false), guest("ana", 1000), guest("ben", 4000)];
    const expected = [
      { id: "ana", startCents: 0, limitCents: 1000 },
      { id: "ben", startCents: 250, limitCents: 4000 },
      { id: "cy", startCents: 0, limitCents: Infinity }
    ];
    expect(volunteersOf(guests, { ben: 250, zed: 400, nobody: 100 })).toEqual(expected);
    expect(volunteersOf([...guests].reverse(), { ben: 250, zed: 400, nobody: 100 })).toEqual(expected);
  });

  it("do not pick up a claimed-dish cost from a guest id that looks like a built-in property", () => {
    expect(volunteersOf([guest("constructor"), guest("toString")])).toEqual([
      { id: "constructor", startCents: 0, limitCents: Infinity },
      { id: "toString", startCents: 0, limitCents: Infinity }
    ]);
  });

  it("orders ids like the greedy pass did and never lets two different ids tie", () => {
    expect(compareIds("a", "b")).toBeLessThan(0);
    expect(compareIds("b", "a")).toBeGreaterThan(0);
    expect(compareIds("a", "a")).toBe(0);
    expect(Math.sign(compareIds("guest-10", "guest-2"))).toBe(Math.sign("guest-10".localeCompare("guest-2")));
    // The same letter written in two ways: equal for localeCompare, still ordered here.
    expect("\u00e9".localeCompare("e\u0301")).toBe(0);
    expect(compareIds("\u00e9", "e\u0301")).not.toBe(0);
    expect(compareIds("\u00e9", "e\u0301")).toBe(-compareIds("e\u0301", "\u00e9"));
  });

  it("accept a cost only when it is a known amount of 0 or more", () => {
    expect([0, 1, 2500].every(isUsableCost)).toBe(true);
    expect([undefined, -1, Number.NaN, Number.POSITIVE_INFINITY].some(isUsableCost)).toBe(false);
  });
});

describe("how a split is judged", () => {
  const guests = [guest("ana", 1000), guest("ben", 4000), guest("cy")];

  it("counts placed items and cents and measures the distance from the fair shares", () => {
    // $45 of groceries: Ana $10, Ben $12 + $5, Cy $8 + $6 + $4. Fair shares are $10, $17.50, $17.50.
    const split = [item(1000, "ana"), item(1200, "ben"), item(500, "ben"), item(800, "cy"), item(600, "cy"), item(400, "cy")];
    const quality = splitQuality(split, guests);
    expect(quality).toMatchObject({ itemsPlaced: 6, centsPlaced: 4500, paidCents: [1000, 1700, 1800], scale: 2 });
    // Ben is 50 cents under and Cy 50 cents over: (2 x 50)^2 twice at scale 2, and sqrt((0 + 2500 + 2500) / 3) cents.
    expect(quality.scaledSquaredGap).toBe(20000);
    expect(quality.fairnessGapCents).toBeCloseTo(40.82, 2);
  });

  it("is perfectly fair when everyone pays their fair share", () => {
    const quality = splitQuality([item(1000, "ana"), item(1750, "ben"), item(1750, "cy")], guests);
    expect(quality).toMatchObject({ scaledSquaredGap: 0, fairnessGapCents: 0 });
  });

  it("starts each volunteer at what their claimed Potluck dishes cost", () => {
    const quality = splitQuality([item(1500, "ben"), item(1500, "cy")], guests.map((entry) => ({ ...entry, preference: { ...entry.preference, maxBudgetCents: undefined } })), { ana: 3000 });
    expect(quality).toMatchObject({ itemsPlaced: 2, centsPlaced: 3000, paidCents: [3000, 1500, 1500], fairnessGapCents: 0 });
  });

  it("leaves unassigned items out, and counts an assigned item without a known cost as placed for 0 cents", () => {
    const quality = splitQuality([item(700), item(undefined, "ben"), item(300, "someone-else")], guests);
    expect(quality).toMatchObject({ itemsPlaced: 2, centsPlaced: 300, paidCents: [0, 0, 0] });
  });

  it("has nothing to measure without volunteers", () => {
    expect(splitQuality([item(700)], [guest("ana", 1000, false)])).toMatchObject({ itemsPlaced: 0, centsPlaced: 0, fairnessGapCents: 0, paidCents: [] });
  });

  it("prefers more items, then more cents, then the smaller distance from the fair shares", () => {
    const volunteers = [volunteer("a"), volunteer("b")];
    const moreItems = qualityOfPayments(volunteers, [100, 900], 3, 1000);
    const moreCents = qualityOfPayments(volunteers, [1000, 1000], 2, 2000);
    const fairer = qualityOfPayments(volunteers, [1000, 1000], 2, 2000);
    const lessFair = qualityOfPayments(volunteers, [900, 1100], 2, 2000);
    const fewerCents = qualityOfPayments(volunteers, [950, 950], 2, 1900);
    expect(compareSplitQuality(moreItems, moreCents)).toBeGreaterThan(0);
    expect(compareSplitQuality(moreCents, moreItems)).toBeLessThan(0);
    expect(compareSplitQuality(lessFair, fewerCents)).toBeGreaterThan(0);
    expect(compareSplitQuality(fairer, lessFair)).toBeGreaterThan(0);
    expect(compareSplitQuality(lessFair, fairer)).toBeLessThan(0);
    expect(compareSplitQuality(fairer, moreCents)).toBe(0);
  });

  it("compares two splits exactly even when their fair shares are fractions of a cent", () => {
    // $10 between three people. Both splits are 1 cent away from 333.33..., in different places.
    const volunteers = [volunteer("a"), volunteer("b"), volunteer("c")];
    const first = qualityOfPayments(volunteers, [334, 333, 333], 3, 1000);
    const second = qualityOfPayments(volunteers, [333, 333, 334], 3, 1000);
    const worse = qualityOfPayments(volunteers, [335, 333, 332], 3, 1000);
    expect(first.scaledSquaredGap).toBe(6);
    expect(compareSplitQuality(first, second)).toBe(0);
    expect(compareSplitQuality(first, worse)).toBeGreaterThan(0);
  });
});
