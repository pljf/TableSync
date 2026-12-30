import type { FormEvent } from "react";
import { AllergyFields } from "@/components/rooms/allergy-fields";
import type { DietType, Guest, SpiceLevel } from "@/lib/domain";
import { dietLabels, spiceLabels } from "@/lib/format";

const listOf = (values: FormDataEntryValue[]) => values.flatMap((value) => String(value).split(",")).map((item) => item.trim()).filter(Boolean);

/** The needs of one guest, with the same choices as in the app. */
export function GuestNeedsForm({ guest, onSave, onCancel }: { guest: Guest; onSave: (guest: Guest) => void; onCancel: () => void }) {
  const { preference } = guest;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSave({
      ...guest,
      preference: {
        ...preference,
        dietType: data.get("dietType") as DietType,
        spiceLevel: data.get("spiceLevel") as SpiceLevel,
        allergies: listOf(data.getAll("allergies")),
        likes: listOf(data.getAll("likes")),
        dislikes: listOf(data.getAll("dislikes"))
      }
    });
  }

  return (
    <form className="guest-needs-form" onSubmit={submit} aria-label={`What ${guest.name} needs`}>
      <div className="form-grid">
        <label>
          Diet type
          <select name="dietType" defaultValue={preference.dietType}>
            {Object.entries(dietLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>
          Spice tolerance
          <select name="spiceLevel" defaultValue={preference.spiceLevel}>
            {Object.entries(spiceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <AllergyFields saved={preference.allergies} />
        <label>Liked ingredients<input name="likes" maxLength={200} defaultValue={preference.likes.join(", ")} placeholder="mushrooms, tofu, rice" /></label>
        <label>Disliked ingredients<input name="dislikes" maxLength={200} defaultValue={preference.dislikes.join(", ")} placeholder="seafood, pork" /></label>
      </div>
      <div className="button-row">
        <button className="button" type="submit">Save and find menus</button>
        <button className="button secondary" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
