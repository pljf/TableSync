import { useState } from "react";
import { CheckCheck, CircleCheck, Search, ShoppingBag } from "lucide-react";
import { changeGrocery, chosenMenu, type ExampleGrocery, type Gathering } from "@/lib/example/gathering";
import { formatAmount, formatMoney, groceryCategoryLabel } from "@/lib/format";
import { summarizeShoppingBudgets } from "@/lib/shopping-engine/budget-summary";

const filters = { all: "Everything", mine: "My items", unassigned: "Unassigned" };
type Filter = keyof typeof filters;

export function ShoppingTab({ gathering, onSave }: { gathering: Gathering; onSave: (next: Gathering) => void }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const { groceries, guests } = gathering;
  const [reader] = guests;
  const bought = groceries.filter((item) => item.checked).length;
  const unassigned = groceries.filter((item) => !item.assignedToGuestId).length;
  const shown = groceries.filter((item) =>
    (filter === "all" || (filter === "mine" ? item.assignedToGuestId === reader.id : !item.assignedToGuestId)) &&
    item.ingredient.name.toLowerCase().includes(search.trim().toLowerCase())
  );
  const everythingHasShopper = filter === "unassigned" && unassigned === 0;

  if (groceries.length === 0) {
    return (
      <section className="workspace-section shopping-section">
        <div className="shopping-empty"><h2>No menu, no shopping.</h2><p>The menu page says why no menu fits yet.</p></div>
      </section>
    );
  }

  return (
    <section className="workspace-section shopping-section">
      <div className="workspace-section-title">
        <div>
          <h2>A little help from everyone.</h2>
          <p className="muted">{chosenMenu(gathering)?.title ?? "This is the list for the first menu. It changes when you choose another one."}</p>
        </div>
        <span className="pill green"><ShoppingBag size={14} aria-hidden="true" />{bought} of {groceries.length} purchased</span>
      </div>
      <div className="shopping-progress-summary">
        <div>
          <strong>{bought === groceries.length ? "All packed. See you at the table!" : "It’s coming together."}</strong>
          <span>{groceries.length - bought} items left · {unassigned} still need a shopper</span>
        </div>
        <progress value={bought} max={groceries.length} aria-label="Shopping completion" />
      </div>
      <Shares gathering={gathering} />
      <div className="shopping-filters">
        <div role="group" aria-label="Filter shopping list">
          {(Object.keys(filters) as Filter[]).map((name) => (
            <button key={name} type="button" aria-pressed={filter === name} onClick={() => setFilter(name)}>{filters[name]}</button>
          ))}
        </div>
        <label className="shopping-search">
          <Search size={16} aria-hidden="true" />
          <input aria-label="Search groceries" placeholder="Find an ingredient…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
      </div>
      <div className="shopping-table">
        <div className="shopping-table-heading"><span>Ingredient</span><span>Quantity</span><span>Shopper</span><span>Estimate</span></div>
        {shown.map((item) => <GroceryRow key={item.id} item={item} gathering={gathering} onSave={onSave} />)}
      </div>
      {shown.length === 0 ? (
        <div className="shopping-empty">
          <CircleCheck size={29} aria-hidden="true" />
          <h3>{everythingHasShopper ? "Everyone has a part to play." : "Nothing on this list yet."}</h3>
          <p>{everythingHasShopper ? "Every grocery has a shopper." : "Try another filter or search."}</p>
          <button className="button secondary" type="button" onClick={() => { setFilter("all"); setSearch(""); }}>Show everything</button>
        </div>
      ) : null}
      <div className="shopping-summary-footer"><span><CheckCheck size={18} aria-hidden="true" />Check off groceries as you pick them up. Nothing is sent to anyone.</span></div>
    </section>
  );
}

/** What everybody who helps would spend, next to the most they want to spend. */
function Shares({ gathering: { groceries, guests } }: { gathering: Gathering }) {
  const helpers = summarizeShoppingBudgets(groceries, guests.map((guest) => ({ ...guest, maxBudgetCents: guest.preference.maxBudgetCents })))
    .totals.filter(({ guest, total }) => guest.canBring || total > 0);
  return (
    <div className="shopping-shares">
      <p>The app gives every item to someone who offered to help, keeps everybody within the most they want to spend, and makes the shares as even as it can.</p>
      <ul>
        {helpers.map(({ guest, total, overByCents }) => (
          <li key={guest.id}>
            <strong>{guest.name}</strong>
            <progress value={Math.min(total, guest.maxBudgetCents ?? total)} max={guest.maxBudgetCents ?? Math.max(total, 1)} aria-label={`Share of ${guest.name}`} />
            <span>{formatMoney(total)}{guest.maxBudgetCents === undefined ? "" : ` of ${formatMoney(guest.maxBudgetCents)}`}{overByCents > 0 ? " · too much" : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function GroceryRow({ item, gathering, onSave }: { item: ExampleGrocery; gathering: Gathering; onSave: (next: Gathering) => void }) {
  const { ingredient, quantity, unit, estimatedCostCents, checked, assignedToGuestId } = item;
  const name = ingredient.name.charAt(0).toUpperCase() + ingredient.name.slice(1);
  return (
    <div className={checked ? "shopping-table-row purchased" : "shopping-table-row"}>
      <label>
        <input type="checkbox" checked={checked} onChange={() => onSave(changeGrocery(gathering, item.id, { checked: !checked }))} />
        <span><strong>{name}</strong> <small>{groceryCategoryLabel(ingredient.category)}</small></span>
      </label>
      <span className="shopping-quantity">{formatAmount(quantity, unit)}</span>
      <select aria-label={`Assign ${name}`} value={assignedToGuestId ?? ""} onChange={(event) => onSave(changeGrocery(gathering, item.id, { assignedToGuestId: event.target.value || undefined }))}>
        <option value="">Unassigned</option>
        {gathering.guests.map((guest, index) => <option key={guest.id} value={guest.id}>{guest.name}{index === 0 ? " (you)" : ""}</option>)}
      </select>
      <span className="shopping-price">{formatMoney(estimatedCostCents)}</span>
    </div>
  );
}
