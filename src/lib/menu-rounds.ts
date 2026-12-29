import type { MenuPlan } from "@/lib/domain";

/** With this many menus a room gets no new round (five rounds of three), so that a room and its page stay small. */
export const ENOUGH_MENUS = 15;

/** The menus of the current round, and the finalized one: everything that is still on the table. */
export function currentMenus<Plan extends Pick<MenuPlan, "status">>(plans: Plan[]): Plan[] {
  return plans.filter((plan) => plan.status !== "REJECTED");
}

/** The menus of earlier rounds, in the order they were offered. */
export function earlierMenus<Plan extends Pick<MenuPlan, "status" | "createdAt">>(plans: Plan[]): Plan[] {
  return plans
    .filter((plan) => plan.status === "REJECTED")
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}
