import { commonAllergies, splitSavedAllergies } from "@/lib/common-allergies";

export function AllergyFields({ saved = [] }: { saved?: string[] }) {
  const { common, other } = splitSavedAllergies(saved);

  return (
    <fieldset className="allergy-fields">
      <legend>Allergies</legend>
      <div className="allergy-options">
        {commonAllergies.map(({ value, label }) => (
          <label className="checkbox-label" key={value}>
            <input defaultChecked={common.includes(value)} name="allergies" type="checkbox" value={value} />
            {label}
          </label>
        ))}
      </div>
      <label>
        Other allergies
        <input defaultValue={other.join(", ")} maxLength={2000} name="allergies" placeholder="mushrooms, garlic" />
      </label>
    </fieldset>
  );
}
