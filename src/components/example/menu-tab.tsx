import Link from "next/link";
import { ArrowRight, Leaf, RefreshCw } from "lucide-react";
import { ExampleMenuCard } from "@/components/example/example-menu-card";
import { tabHref } from "@/components/example/gathering-heading";
import { MenuSettings } from "@/components/example/menu-settings";
import { NoSolutionPanel } from "@/components/menu/no-solution-panel";
import { eventFormatLabel } from "@/lib/event-formats";
import { chooseMenu, chosenMenu, currentMenus, findNewMenus, type Gathering, type GatheringDetails } from "@/lib/example/gathering";
import { voteLabels } from "@/lib/format";
import { countPossibleMenus } from "@/lib/menu-engine/search-space";
import { ENOUGH_MENUS } from "@/lib/menu-rounds";
import { formatInText } from "@/lib/no-menu-text";
import { dishCatalog } from "@/lib/seed-data";

const inThousands = new Intl.NumberFormat("en-US");

export function MenuTab({ gathering, onChange, onSave }: {
  gathering: Gathering;
  /** For changes to what the menus are based on. */
  onChange: (details: Partial<GatheringDetails>, message?: string) => void;
  /** For everything that keeps the menus. */
  onSave: (next: Gathering, message?: string) => void;
}) {
  const { eventType, report, rounds, menusBuilt } = gathering;
  const menus = currentMenus(gathering);
  const earlier = rounds.slice(0, -1).flat();
  const chosen = chosenMenu(gathering);

  function lookForNewMenus() {
    const next = findNewMenus(gathering);
    onSave(next, next === gathering
      ? "You have seen every menu that fits."
      : "Here are three new menus. Dishes from a menu you vetoed count as disliked by you, unless you accepted them in another one.");
  }

  return (
    <section className="workspace-section menus-section">
      <div className="workspace-section-title">
        <div>
          <h2>{chosen ? "The menu is decided." : menus.length > 0 ? "A menu worth gathering for." : "Nothing fits yet."}</h2>
          <p className="muted">
            {chosen
              ? "There’s a shared shopping list waiting."
              : "Everything here is worked out in your browser, with the same code as in the app. Change something and watch."}
          </p>
        </div>
        {chosen ? <Link className="button" href={tabHref(gathering, "shopping")} scroll={false}>Share the shopping<ArrowRight size={17} aria-hidden="true" /></Link> : null}
      </div>
      <MenuSettings gathering={gathering} onChange={onChange} onSave={onSave} />
      {report ? (
        <NoSolutionPanel report={report} onChooseFormat={(format) => onChange({ eventType: format }, `This is ${formatInText[format]} now.`)} />
      ) : (
        <>
          <p className="search-work">
            The app’s {dishCatalog.length} dishes make <strong>{inThousands.format(countPossibleMenus(eventType, dishCatalog))}</strong> different{" "}
            {eventFormatLabel(eventType)} menus. To find the best three, it had to build only <strong>{menusBuilt}</strong> of them.
          </p>
          <div className="menu-candidates">
            {menus.map((menu, index) => (
              <ExampleMenuCard key={menu.id} gathering={gathering} menu={menu} earlierOptions={menus.slice(0, index)} onSave={onSave} />
            ))}
          </div>
          {chosen || rounds.flat().length >= ENOUGH_MENUS ? null : (
            <div className="new-menus">
              <p>None of them right? Vote first, because the next three take your vetoes into account.</p>
              <button className="button secondary" type="button" onClick={lookForNewMenus}><RefreshCw size={16} aria-hidden="true" />Find three new menus</button>
            </div>
          )}
          {earlier.length > 0 ? (
            <details className="earlier-menus">
              <summary>Earlier menus ({earlier.length})</summary>
              <ul>
                {earlier.map((menu) => (
                  <li key={menu.id}>
                    <span>{menu.title}{menu.votes[0] ? ` · You voted ${voteLabels[menu.votes[0].value]}` : ""}</span>
                    <button className="text-link" type="button" onClick={() => onSave(chooseMenu(gathering, menu.id), "Your earlier menu is selected.")}>Choose this one</button>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <p className="demo-menu-footnote"><Leaf size={15} aria-hidden="true" />Photos show serving inspiration. Costs are estimates.</p>
        </>
      )}
    </section>
  );
}
