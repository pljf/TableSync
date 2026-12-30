import type { Guest } from "@/lib/domain";
import { dietLabels } from "@/lib/format";

const colors = ["peach", "sage", "blue", "lavender", "yellow", "pink"];

export function GuestAvatar({ guest, index }: { guest: Guest; index: number }) {
  return <span className={`person-avatar ${colors[index % colors.length]}`} aria-hidden="true">{guest.name.slice(0, 1).toUpperCase()}</span>;
}

/** What a guest needs, in a few words: "Vegetarian", "No peanuts", "Mild spice". */
export function needTags({ preference: { dietType, allergies, spiceLevel } }: Guest): string[] {
  const tags = [
    ...(dietType === "OMNIVORE" ? [] : [dietLabels[dietType]]),
    ...allergies.map((allergy) => `No ${allergy}`),
    ...(spiceLevel === "NONE" ? ["No spice"] : spiceLevel === "MILD" ? ["Mild spice"] : [])
  ];
  return tags.length > 0 ? tags : ["No restrictions"];
}
