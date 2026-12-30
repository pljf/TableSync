import { RotateCcw } from "lucide-react";
import type { EventType } from "@/lib/domain";
import { eventFormats } from "@/lib/event-formats";
import { startOver, type Gathering, type GatheringDetails } from "@/lib/example/gathering";
import { experiments } from "@/lib/example/sample-gatherings";
import { formatMoney } from "@/lib/format";
import { formatInText } from "@/lib/no-menu-text";

/** What the menus are based on besides the guests, and a few changes to try with one click. */
export function MenuSettings({ gathering, onChange, onSave }: {
  gathering: Gathering;
  onChange: (details: Partial<GatheringDetails>, message?: string) => void;
  onSave: (next: Gathering, message?: string) => void;
}) {
  const { eventType, budgetCents = 0, guests } = gathering;
  const isHere = (name: string) => guests.some((guest) => guest.name === name);

  return (
    <div className="menu-settings">
      <label>
        What are we having?
        <select value={eventType} onChange={(event) => {
          const format = event.target.value as EventType;
          onChange({ eventType: format }, `This is ${formatInText[format]} now.`);
        }}>
          {Object.entries(eventFormats).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>
        <span>Group budget <strong>{formatMoney(budgetCents)}</strong></span>
        <input type="range" min={guests.length * 5} max={guests.length * 30} step={5} value={budgetCents / 100} aria-valuetext={formatMoney(budgetCents)}
          onChange={(event) => onChange({ budgetCents: Number(event.target.value) * 100 })} />
      </label>
      <div className="menu-experiments" role="group" aria-label="Changes to try">
        {isHere("Alex") && isHere("Morgan") ? experiments.map(({ label, change }) => (
          <button className="filter-chip" key={label} type="button" onClick={() => onChange(change(gathering), `${label}.`)}>{label}</button>
        )) : null}
        <button className="text-link" type="button" onClick={() => onSave(startOver(gathering), "Back to the beginning.")}><RotateCcw size={14} aria-hidden="true" />Start over</button>
      </div>
    </div>
  );
}
