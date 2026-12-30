import type { EventType, GenerateMenuInput, NoSolutionReport } from "@/lib/domain";
import { eventFormats } from "@/lib/event-formats";
import { generateMenuPlans } from "@/lib/menu-engine/generate-menu-plans";
import { findMenuBlockers } from "@/lib/menu-engine/menu-blockers";

/**
 * What a group should know when no menu fits: whose needs are the reason, and
 * which other formats do have a menu for the same guests and the same budget.
 */
export function explainNoMenu(input: GenerateMenuInput): Required<Pick<NoSolutionReport, "blockers" | "otherFormats">> {
  const { room, guests, dishes } = input;
  const others = (Object.keys(eventFormats) as EventType[]).filter((eventType) => eventType !== room.eventType);
  return {
    blockers: findMenuBlockers(room.eventType, guests, dishes),
    otherFormats: others.flatMap((eventType) => {
      const result = generateMenuPlans({ ...input, room: { ...room, eventType } });
      return result.kind === "success" ? [{ eventType, estimatedCostCents: result.plans[0].estimatedCostCents }] : [];
    })
  };
}
