import type { Guest } from "@/lib/domain";
import { uncheckedAllergies } from "@/lib/unchecked-allergies";

export function UncheckedAllergiesNote({ guests }: { guests: Pick<Guest, "preference">[] }) {
  const unchecked = uncheckedAllergies(guests.flatMap((guest) => guest.preference.allergies));
  if (unchecked.length === 0) return null;

  return (
    <aside aria-label="Allergies not checked" className="warning-list">
      <p>
        <strong>Not checked: {unchecked.join(", ")}.</strong>{" "}
        We don’t recognize {unchecked.length === 1 ? "this allergy, so menus may still include it" : "these allergies, so menus may still include them"}. Check the spelling, or go over the menu together.
      </p>
    </aside>
  );
}
