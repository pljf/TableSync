/** How a menu suits each guest, in the words of their own preferences. */
import type { Dish, EventType, Guest } from "@/lib/domain";
import { joinWords } from "@/lib/format";
import { dishMatchesTerms, evaluateDishForGuest } from "@/lib/menu-engine/constraints";
import { courseOfDish, menuCourses } from "@/lib/menu-engine/guest-satisfaction";
import { nameInText } from "@/lib/menu-engine/menu-titles";

export type GuestFit = {
  guestId: string;
  guestName: string;
  /** Dishes they can have and like. */
  likes: Dish[];
  /** Courses where everything they can have is something they dislike. */
  settlesFor: Array<{ course: string; dishes: Dish[] }>;
  /** Courses on the menu without anything they can have. */
  missing: string[];
};

/** Like the ranking, this goes by the best a guest can have in each course: a dish they would not pick does not count against a menu. */
export function guestFits(eventType: EventType, dishes: Dish[], guests: Guest[]): GuestFit[] {
  const courses = menuCourses(eventType)
    .map((course) => ({ course: course.toLowerCase(), served: dishes.filter((dish) => courseOfDish(dish, eventType) === course) }))
    .filter(({ served }) => served.length > 0);

  return guests.map((guest) => {
    const matches = (dish: Dish, terms: string[]) => dishMatchesTerms(dish, terms).length > 0;
    const likes = (dish: Dish) => matches(dish, guest.preference.likes);
    const dislikes = (dish: Dish) => matches(dish, guest.preference.dislikes);
    const fit: GuestFit = { guestId: guest.id, guestName: guest.name, likes: [], settlesFor: [], missing: [] };
    for (const { course, served } of courses) {
      const canHave = served.filter((dish) => evaluateDishForGuest(dish, guest).safe);
      if (canHave.length === 0) {
        fit.missing.push(course);
      } else if (canHave.every((dish) => dislikes(dish) && !likes(dish))) {
        fit.settlesFor.push({ course, dishes: canHave });
      }
      fit.likes.push(...canHave.filter((dish) => likes(dish) && !dislikes(dish)));
    }
    return fit;
  });
}

/** One guest's line, for example "Likes chickpea curry. No dessert they can have." */
export function describeFit({ likes, settlesFor, missing }: GuestFit, readerIsGuest = false): string {
  const names = (dishes: Dish[]) => joinWords(dishes.map(nameInText));
  const who = readerIsGuest ? "you" : "they";
  const sentences = [
    ...(likes.length > 0 ? [`${readerIsGuest ? "You like" : "Likes"} ${names(likes)}.`] : []),
    ...settlesFor.map(({ course, dishes }) =>
      `${readerIsGuest ? "You dislike" : "Dislikes"} ${names(dishes)}, the only ${course}${dishes.length > 1 ? "s" : ""} ${who} can have.`),
    ...(missing.length > 0 ? [`No ${joinWords(missing, "or")} ${who} can have.`] : [])
  ];
  return sentences.join(" ") || (readerIsGuest ? "This menu is fine for you." : "Fine with this menu.");
}
