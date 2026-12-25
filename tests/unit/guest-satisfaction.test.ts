import { describe, expect, it } from "vitest";
import type { Guest } from "@/lib/domain";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import {
  courseOfDish,
  courseSatisfaction,
  dishPointsForGuest,
  guestCoursePoints,
  guestSatisfaction,
  menuCourses,
  planSatisfaction,
  rateDishForGuest,
  satisfactionScale
} from "@/lib/menu-engine/guest-satisfaction";
import { demoGuests, dishCatalog, eventTypes } from "@/lib/seed-data";
import { generateCases } from "../../scripts/lib/measurement/guest-groups";

function dish(id: string) {
  const match = dishCatalog.find((item) => item.id === id);
  if (!match) {
    throw new Error(`Missing test dish ${id}`);
  }
  return match;
}

function guestWith(id: string, overrides: Partial<Guest["preference"]> = {}): Guest {
  return {
    ...demoGuests[0],
    id,
    name: id,
    preference: {
      ...demoGuests[0].preference,
      id: `${id}-preference`,
      guestId: id,
      dietType: "OMNIVORE",
      allergies: [],
      likes: [],
      dislikes: [],
      spiceLevel: "HOT",
      ...overrides
    }
  };
}

describe("one guest rating one dish", () => {
  it("uses a ladder with equal steps: cannot eat, dislikes, fine, likes", () => {
    const { cannotEat, canEat, likedBonus, dislikedPenalty, best } = satisfactionScale;
    expect([cannotEat, canEat - dislikedPenalty, canEat, canEat + likedBonus]).toEqual([0, 2, 4, 6]);
    expect(best).toBe(canEat + likedBonus);
  });

  it("gives 4 points to a dish the guest can eat and has no opinion about", () => {
    expect(dishPointsForGuest(dish("steamed-rice"), guestWith("plain"))).toBe(4);
  });

  it("gives 6 points when the dish matches a like and 2 when it matches a dislike", () => {
    expect(dishPointsForGuest(dish("steamed-rice"), guestWith("fan", { likes: ["rice"] }))).toBe(6);
    expect(dishPointsForGuest(dish("steamed-rice"), guestWith("critic", { dislikes: ["rice"] }))).toBe(2);
  });

  it("lets a like and a dislike in the same dish cancel out, and counts several likes only once", () => {
    expect(dishPointsForGuest(dish("steamed-rice"), guestWith("torn", { likes: ["rice"], dislikes: ["steamed"] }))).toBe(4);
    expect(dishPointsForGuest(dish("beef-bulgogi-rice-bowl"), guestWith("keen", { likes: ["beef", "rice", "korean"] }))).toBe(6);
  });

  it("takes one point off when the spicy part has to be served separately", () => {
    const bulgogi = dish("beef-bulgogi-rice-bowl");
    expect(bulgogi).toMatchObject({ spiceLevel: "MEDIUM", spiceAdjustable: true });
    expect(dishPointsForGuest(bulgogi, guestWith("mild", { spiceLevel: "MILD" }))).toBe(3);
    expect(dishPointsForGuest(bulgogi, guestWith("mild fan", { spiceLevel: "MILD", likes: ["beef"] }))).toBe(5);
    expect(dishPointsForGuest(bulgogi, guestWith("medium", { spiceLevel: "MEDIUM" }))).toBe(4);
  });

  it("gives 0 points to a dish the guest cannot eat, even if it contains something they like", () => {
    const bulgogi = dish("beef-bulgogi-rice-bowl");
    expect(dishPointsForGuest(bulgogi, guestWith("vegetarian", { dietType: "VEGETARIAN", likes: ["rice"] }))).toBe(0);
    expect(dishPointsForGuest(bulgogi, guestWith("allergic", { allergies: ["sesame"], likes: ["beef"] }))).toBe(0);
    // Chickpea curry is hot and its spice cannot be left out.
    expect(dishPointsForGuest(dish("chickpea-curry"), guestWith("no spice", { spiceLevel: "NONE", likes: ["curry"] }))).toBe(0);
  });

  it("always stays between 0 and 6 and above 0 for any dish the guest can eat", () => {
    const guests = eventTypes.flatMap((eventType) => generateCases(eventType, 10)).flatMap((item) => item.guests);
    for (const guest of guests) {
      for (const item of dishCatalog) {
        const points = dishPointsForGuest(item, guest);
        expect(Number.isInteger(points)).toBe(true);
        expect(points).toBeGreaterThanOrEqual(0);
        expect(points).toBeLessThanOrEqual(satisfactionScale.best);
      }
    }
    expect(satisfactionScale.canEat - satisfactionScale.dislikedPenalty - satisfactionScale.spiceAdjustmentPenalty).toBeGreaterThan(
      satisfactionScale.cannotEat
    );
  });
});

describe("guest and plan satisfaction", () => {
  const menu = [dish("beef-bulgogi-rice-bowl"), dish("steamed-rice"), dish("lemonade")];

  it("turns a guest's points into a share of the best possible", () => {
    const vegetarian = guestWith("vegetarian", { dietType: "VEGETARIAN", likes: ["rice"] });
    // Bulgogi 0 (cannot eat) + rice 6 (likes) + lemonade 4 (fine) = 10 of 18.
    expect(guestSatisfaction(menu, vegetarian)).toEqual({
      guestId: "vegetarian",
      guestName: "vegetarian",
      points: 10,
      bestPossiblePoints: 18,
      satisfaction: (10 * 100) / 18
    });
    expect(guestSatisfaction(menu, guestWith("fan", { likes: ["beef", "rice", "lemonade"] })).satisfaction).toBe(100);
  });

  it("shows the unhappy guest that the average hides", () => {
    const beefFans = ["a", "b", "c"].map((id) => guestWith(id, { likes: ["beef", "rice"] }));
    const vegan = guestWith("vegan", { dietType: "VEGAN" });
    const result = planSatisfaction(menu, [...beefFans, vegan]);
    // Each fan: 6 + 6 + 4 = 16 of 18. The vegan: 0 + 4 + 4 = 8 of 18.
    expect(result.guests.map((item) => item.points)).toEqual([16, 16, 16, 8]);
    expect(result.average).toBeCloseTo(77.78, 2);
    expect(result.lowest).toBeCloseTo(44.44, 2);
    expect(result.guests.find((item) => item.satisfaction === result.lowest)?.guestName).toBe("vegan");
  });

  it("gives the same numbers whatever order the dishes and guests come in", () => {
    const guests = generateCases("DINNER", 3).flatMap((item) => item.guests);
    const forwards = planSatisfaction(menu, guests);
    const backwards = planSatisfaction([...menu].reverse(), [...guests].reverse());
    expect(backwards.lowest).toBe(forwards.lowest);
    expect(backwards.average).toBe(forwards.average);
    expect([...backwards.guests].reverse()).toEqual(forwards.guests);
  });

  it("handles an empty menu and an empty guest list", () => {
    expect(guestSatisfaction([], guestWith("anyone"))).toMatchObject({ points: 0, bestPossiblePoints: 0, satisfaction: 0 });
    expect(planSatisfaction(menu, [])).toEqual({ guests: [], lowest: 100, average: 100 });
  });

  it.each(eventTypes)("stays between 0 and 100 for real %s plans, and never 0 because every guest is covered", (eventType) => {
    for (const item of generateCases(eventType, 15)) {
      const result = generateMenuPlans({ room: item.room, guests: item.guests, dishes: dishCatalog });
      if (result.kind !== "success") continue;
      for (const plan of result.plans) {
        const satisfaction = planSatisfaction(plan.dishes.map(({ dish: planDish }) => planDish), item.guests);
        expect(satisfaction.lowest).toBeGreaterThan(0);
        expect(satisfaction.lowest).toBeLessThanOrEqual(satisfaction.average);
        expect(satisfaction.average).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe("courses, and satisfaction counted course by course", () => {
  const vegan = guestWith("vegan", { dietType: "VEGAN" });
  const riceFan = guestWith("rice-fan", { likes: ["rice"] });
  const plain = guestWith("plain");

  it("says a guest can eat a dish exactly when they give it more than 0 points", () => {
    const guests = eventTypes.flatMap((eventType) => generateCases(eventType, 3).flatMap((item) => item.guests));
    for (const guest of guests) {
      for (const item of dishCatalog) {
        const rating = rateDishForGuest(item, guest);
        expect(rating.points, `${guest.id} and ${item.id}`).toBe(dishPointsForGuest(item, guest));
        expect(rating.safe, `${guest.id} and ${item.id}`).toBe(rating.points > 0);
      }
    }
  });

  it("lists the courses of every format, counting Brunch's savory side and fruit side as one course", () => {
    expect(menuCourses("DINNER")).toEqual(["MAIN", "SIDE", "DESSERT", "DRINK"]);
    expect(menuCourses("HOTPOT")).toEqual(["BROTH", "PROTEIN", "VEGETABLE", "STAPLE", "SAUCE", "DRINK"]);
    expect(menuCourses("POTLUCK")).toEqual(["MAIN", "SIDE", "DESSERT", "DRINK"]);
    expect(menuCourses("BBQ")).toEqual(["MAIN", "SIDE", "SAUCE", "DRINK"]);
    expect(menuCourses("PICNIC")).toEqual(["MAIN", "SIDE", "DESSERT", "DRINK"]);
    expect(menuCourses("BRUNCH")).toEqual(["MAIN", "SIDE", "DRINK"]);
    expect(menuCourses("OTHER")).toEqual(["MAIN", "SIDE", "APPETIZER", "DRINK"]);
  });

  it("serves a dish in its hotpot role at a Hotpot and in its category everywhere else", () => {
    expect(courseOfDish(dish("hotpot-tofu"), "HOTPOT")).toBe("PROTEIN");
    expect(courseOfDish(dish("hotpot-tofu"), "DINNER")).toBe("MAIN");
    expect(courseOfDish(dish("steamed-rice"), "DINNER")).toBe("SIDE");
  });

  it("gives a guest their best dish in each course", () => {
    // Sides: steamed rice is liked (6), garlic bread is fine (4): the course counts 6, not 10 and not 5.
    const dishes = [dish("gluten-free-pasta-bake"), dish("steamed-rice"), dish("garlic-bread"), dish("lemonade"), dish("fruit-platter")];
    expect(dishes.map((item) => dishPointsForGuest(item, riceFan))).toEqual([4, 6, 4, 4, 4]);
    expect(guestCoursePoints(dishes, riceFan, "DINNER")).toBe(4 + 6 + 4 + 4);
    expect(guestCoursePoints([...dishes].reverse(), riceFan, "DINNER")).toBe(18);
  });

  it("counts a course with nothing the guest can eat, and a course that is not served, as 0", () => {
    const beefOnly = [dish("beef-bulgogi-rice-bowl"), dish("steamed-rice"), dish("lemonade")];
    expect(dishPointsForGuest(dish("beef-bulgogi-rice-bowl"), vegan)).toBe(0);
    // Main 0 (cannot eat it), side 4, drink 4, and no dessert on the table.
    expect(guestCoursePoints(beefOnly, vegan, "DINNER")).toBe(0 + 4 + 0 + 4);
    expect(guestCoursePoints([], vegan, "DINNER")).toBe(0);
  });

  it("ignores a dish that is not part of any course of the format", () => {
    const withSauce = [dish("steamed-rice"), dish("bbq-tomato-sauce")];
    expect(guestCoursePoints(withSauce, plain, "DINNER")).toBe(4);
    expect(guestCoursePoints(withSauce, plain, "BBQ")).toBe(8);
  });

  it("does not count a guest as unhappy about a dish they would not pick, unlike the whole-table view", () => {
    // Two mains: one the vegan cannot eat, one they can. They have a main, so the course is fine for them.
    const dishes = [dish("beef-bulgogi-rice-bowl"), dish("chickpea-curry"), dish("steamed-rice"), dish("lemonade"), dish("fruit-platter")];
    expect(dishes.map((item) => dishPointsForGuest(item, vegan))).toEqual([0, 4, 4, 4, 4]);
    const byCourse = courseSatisfaction("DINNER", dishes, [vegan, plain]);
    const wholeTable = planSatisfaction(dishes, [vegan, plain]);
    expect(byCourse.guests[0].points).toBe(16);
    expect(byCourse.guests[0].bestPossiblePoints).toBe(24);
    expect(byCourse.lowest).toBeCloseTo((16 * 100) / 24, 10);
    expect(wholeTable.lowest).toBeCloseTo((16 * 100) / 30, 10);
    expect(byCourse.lowest).toBeGreaterThan(wholeTable.lowest);
  });

  it("measures every guest against the same best possible: 6 points in every course of the format", () => {
    const dishes = [dish("steamed-rice")];
    const result = courseSatisfaction("DINNER", dishes, [riceFan, plain]);
    expect(result.guests.map((guest) => guest.bestPossiblePoints)).toEqual([24, 24]);
    expect(result.guests.map((guest) => guest.satisfaction)).toEqual([25, (4 * 100) / 24]);
    expect(result.lowest).toBe((4 * 100) / 24);
    expect(result.average).toBe((10 * 100) / 48);
    expect(courseSatisfaction("DINNER", dishes, [])).toEqual({ guests: [], lowest: 100, average: 100 });
  });

  it("never drops when a dish is added to the menu", () => {
    for (const eventType of eventTypes) {
      for (const item of generateCases(eventType, 6)) {
        const result = generateMenuPlans({ room: item.room, guests: item.guests, dishes: dishCatalog });
        if (result.kind !== "success") {
          continue;
        }
        const dishes = result.plans[0].dishes.map((planDish) => planDish.dish);
        const full = courseSatisfaction(eventType, dishes, item.guests);
        for (let skip = 0; skip < dishes.length; skip += 1) {
          const fewer = courseSatisfaction(eventType, dishes.filter((_, index) => index !== skip), item.guests);
          full.guests.forEach((guest, index) => {
            expect(guest.points, `${item.id} without dish ${skip}`).toBeGreaterThanOrEqual(fewer.guests[index].points);
          });
        }
      }
    }
  });
});
