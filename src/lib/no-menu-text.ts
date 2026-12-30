/** Plain sentences for why no menu fits a group. */
import type { EventType, GuestNeed, MenuBlocker, NoSolutionReport } from "@/lib/domain";
import { dietLabels } from "@/lib/format";

/** A format in the middle of a sentence. */
export const formatInText: Record<EventType, string> = {
  DINNER: "a Dinner",
  HOTPOT: "a Hotpot",
  POTLUCK: "a Potluck",
  BBQ: "a BBQ",
  PICNIC: "a Picnic",
  BRUNCH: "a Brunch",
  OTHER: "a shared buffet"
};

function joinWords(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

function needInText(need: GuestNeed): string {
  if (need.kind === "ALLERGY") {
    return `allergy to ${need.allergy}`;
  }
  if (need.kind === "DIET") {
    return `${dietLabels[need.diet].toLowerCase()} diet`;
  }
  return `${need.spiceLevel === "NONE" ? "no" : need.spiceLevel.toLowerCase()}-spice limit`;
}

/** "Cy's allergy to soy and vegan diet, and Ana's mild-spice limit", or "an allergy to soy, a vegan diet and a mild-spice limit". */
function needsInText(needs: GuestNeed[]): string {
  const byOwner = new Map<string, string[]>();
  for (const need of needs) {
    const owner = joinWords(need.guestNames);
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), needInText(need)]);
  }
  const parts = [...byOwner].flatMap(([owner, texts]) =>
    owner ? [`${owner}'s ${joinWords(texts)}`] : texts.map((text) => `${/^[aeiou]/.test(text) ? "an" : "a"} ${text}`)
  );
  // A comma keeps "Cy's allergy and diet" apart from what Ana brings.
  return parts.some((part) => part.includes(" and ")) && parts.length > 1
    ? `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`
    : joinWords(parts);
}

/** The guests who go without a dish, when it is clear who they are: an allergy counts for the whole table, a diet or a spice limit for its owner. */
function whoGoesWithout(needs: GuestNeed[]): string {
  const owners = new Set(needs.filter((need) => need.kind !== "ALLERGY").map((need) => joinWords(need.guestNames)));
  const [owner] = owners;
  return owners.size === 1 && owner ? owner : "at least one guest";
}

/** One blocker in one sentence, for example "Cy's allergy to soy rules out every sauce, and a Hotpot needs 2." */
export function describeBlocker({ needs, problem, part, needed, left, available }: MenuBlocker, eventType: EventType): string {
  const text = needsInText(needs);
  const subject = text.charAt(0).toUpperCase() + text.slice(1);
  const several = needs.length > 1;
  const rulesOut = several ? "together rule out" : "rules out";
  const leaves = several ? "together leave" : "leaves";
  if (problem === "NOT_SHARED") {
    return `${subject} ${rulesOut} every ${part} that the whole table can share.`;
  }
  if (problem === "NOT_FOR_EVERYONE") {
    return `${subject} ${leaves} ${whoGoesWithout(needs)} without a ${part}.`;
  }
  return left === 0
    ? `${subject} ${rulesOut} every ${part}, and ${formatInText[eventType]} needs ${needed}.`
    : `${subject} ${leaves} only ${left} of ${available} ${part}s, and ${formatInText[eventType]} needs ${needed}.`;
}

/** What to read before the blockers. */
export function introduceBlockers(blockers: MenuBlocker[], eventType: EventType): string {
  const noMenu = `no menu for ${formatInText[eventType]}, whatever the budget`;
  if (blockers.length > 1) {
    return `Each of these alone leaves ${noMenu}.`;
  }
  return blockers[0].needs.length > 1 ? `Each need is fine on its own, but together they leave ${noMenu}.` : `This leaves ${noMenu}.`;
}

/** The same report for readers who may not know whose needs it is about. */
export function withoutGuestNames(report: NoSolutionReport): NoSolutionReport {
  return {
    ...report,
    issues: report.issues.map((issue) => ({ ...issue, affectedGuestNames: [] })),
    ...(report.blockers
      ? { blockers: report.blockers.map((blocker) => ({ ...blocker, needs: blocker.needs.map((need) => ({ ...need, guestNames: [] })) })) }
      : {})
  };
}
