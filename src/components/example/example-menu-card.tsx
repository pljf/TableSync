import { useState } from "react";
import { ArrowRight, Check, Heart, Vote, X } from "lucide-react";
import { DishPicture } from "@/components/example/dish-picture";
import { GuestFitList } from "@/components/menu/guest-fit-list";
import type { VoteValue } from "@/lib/domain";
import { dishPhotography } from "@/lib/dish-photography";
import { castVote, chooseMenu, type ExampleMenu, type Gathering } from "@/lib/example/gathering";
import { formatMoney, voteLabels } from "@/lib/format";
import { guestFits } from "@/lib/menu-engine/guest-fit";
import { menuDishRole } from "@/lib/menu-presentation";

const voteButtons: Array<{ value: VoteValue; Icon: typeof Heart }> = [
  { value: "LIKE", Icon: Heart }, { value: "NEUTRAL", Icon: Vote }, { value: "VETO", Icon: X }
];

/** Why this menu is one of the three. */
function reasonFor(menu: ExampleMenu, earlierOptions: ExampleMenu[]): string {
  if (earlierOptions.length === 0) {
    return "Best fit for everyone";
  }
  const mains = (option: ExampleMenu) => option.dishes.filter(({ dish }) => dish.category === "MAIN").map(({ dish }) => dish.id);
  const offered = new Set(earlierOptions.flatMap(mains));
  return mains(menu).some((id) => offered.has(id)) ? "Another mix" : "All other main dishes";
}

export function ExampleMenuCard({ gathering, menu, earlierOptions, onSave }: {
  gathering: Gathering;
  menu: ExampleMenu;
  earlierOptions: ExampleMenu[];
  onSave: (next: Gathering, message?: string) => void;
}) {
  const [asksReason, setAsksReason] = useState(false);
  const { eventType, guests, chosenMenuId } = gathering;
  const isChosen = menu.id === chosenMenuId;
  const vote = menu.votes[0]?.value;
  const name = menu.title.replace(/^[^:]+: /, "");
  const photographed = menu.dishes.find(({ dish }) => dishPhotography(dish.id))?.dish;

  function voteFor(value: VoteValue, reason?: string) {
    setAsksReason(false);
    onSave(castVote(gathering, menu.id, value, reason), value === "VETO" ? "Your veto and the reason are saved." : "Your vote is saved.");
  }

  return (
    <article className={isChosen ? "menu-candidate chosen" : "menu-candidate"}>
      <div className="candidate-photo">
        <DishPicture dish={photographed} sizes="(max-width: 760px) 100vw, 350px" />
        <span className={isChosen ? "pill green" : "pill neutral"}>
          {isChosen ? <><Check size={13} aria-hidden="true" />Your selected menu</> : reasonFor(menu, earlierOptions)}
        </span>
      </div>
      <div className="candidate-content">
        <h3>{name.charAt(0).toUpperCase() + name.slice(1)}</h3>
        <div className="candidate-price">
          <strong>{formatMoney(menu.estimatedCostCents)}</strong>
          <span>estimated · {formatMoney(Math.round(menu.estimatedCostCents / guests.length))} / person</span>
        </div>
        <ul>
          {menu.dishes.map(({ dish }) => <li key={dish.id}><small>{menuDishRole(dish, eventType)}</small><span>{dish.name}</span></li>)}
        </ul>
        <GuestFitList fits={guestFits(eventType, menu.dishes.map(({ dish }) => dish), guests)} />
        <div className="candidate-votes" role="group" aria-label={`Your vote for ${name}`}>
          {voteButtons.map(({ value, Icon }) => (
            <button key={value} className={vote === value ? "selected" : ""} type="button" aria-pressed={vote === value} disabled={Boolean(chosenMenuId)}
              onClick={() => (value === "VETO" ? setAsksReason(true) : voteFor(value))}>
              <Icon size={14} aria-hidden="true" />{voteLabels[value]}
            </button>
          ))}
        </div>
        {asksReason ? (
          <form className="veto-demo" onSubmit={(event) => {
            event.preventDefault();
            voteFor("VETO", String(new FormData(event.currentTarget).get("reason")));
          }}>
            <label>What doesn’t work for you?<input name="reason" required minLength={3} maxLength={200} placeholder="e.g. Too heavy for a Monday" /></label>
            <div>
              <button className="button small" type="submit">Save reason</button>
              <button className="text-link" type="button" onClick={() => setAsksReason(false)}>Cancel</button>
            </div>
          </form>
        ) : null}
        {isChosen
          ? <button className="button secondary full" type="button" onClick={() => onSave(chooseMenu(gathering), "Menu selection cleared. Choose another when you’re ready.")}>Change menu<Check size={16} aria-hidden="true" /></button>
          : <button className="button full" type="button" disabled={vote === "VETO"} onClick={() => onSave(chooseMenu(gathering, menu.id), "The menu is selected, and its shopping list is split.")}>Choose this menu<ArrowRight size={16} aria-hidden="true" /></button>}
      </div>
    </article>
  );
}
