import Link from "next/link";
import { ArrowRight, Check, CheckCheck, ChefHat, CircleCheck, Leaf, ShoppingBag, Users, Vote } from "lucide-react";
import { DishPicture } from "@/components/example/dish-picture";
import { tabHref } from "@/components/example/gathering-heading";
import { GuestAvatar } from "@/components/example/guest-avatar";
import type { Guest } from "@/lib/domain";
import { dishPhotography } from "@/lib/dish-photography";
import { chosenMenu, currentMenus, type Gathering } from "@/lib/example/gathering";
import { formatCount, formatMoney } from "@/lib/format";
import { menuDishRole } from "@/lib/menu-presentation";

const nextSteps = {
  noMenu: { title: "No menu fits this group yet.", text: "The menu page says why, and which other formats do have one.", action: "See why", tab: "menu" },
  choose: { title: "Your people are in. What’s for dinner?", text: "Everyone has shared their preferences. Three menus are ready for the table.", action: "Find our menu", tab: "menu" },
  shop: { title: "Menu sorted. Let’s share the shopping.", text: "A few things to pick up, and plenty of hands to help.", action: "Open shopping list", tab: "shopping" }
} as const;

export function OverviewTab({ gathering }: { gathering: Gathering }) {
  const { guests, budgetCents, eventType } = gathering;
  const chosen = chosenMenu(gathering);
  const menus = chosen ? [chosen] : currentMenus(gathering);
  const nextStep = chosen ? nextSteps.shop : menus.length > 0 ? nextSteps.choose : nextSteps.noMenu;
  // Three dishes from these menus, the ones with a photo first.
  const food = menus.flatMap((menu) => menu.dishes.map(({ dish }) => dish)).filter((dish) => dish.category !== "DRINK");
  const taste = [...new Map(food.map((dish) => [dish.id, dish])).values()]
    .sort((a, b) => Number(Boolean(dishPhotography(b.id))) - Number(Boolean(dishPhotography(a.id))))
    .slice(0, 3);

  return (
    <div className="workspace-columns">
      <div className="workspace-main">
        <section className="next-step-banner">
          <span className="next-step-icon"><ChefHat size={27} strokeWidth={1.5} aria-hidden="true" /></span>
          <div>
            <h2>{nextStep.title}</h2>
            <p>{nextStep.text}</p>
            <Link className="button" href={tabHref(gathering, nextStep.tab)} scroll={false}>{nextStep.action}<ArrowRight size={17} aria-hidden="true" /></Link>
          </div>
        </section>
        {taste.length > 0 ? (
          <section className="workspace-section">
            <div className="workspace-section-title">
              <h2>{chosen ? "On your menu" : "A taste of what’s coming"}</h2>
              <Link className="text-link" href={tabHref(gathering, "menu")} scroll={false}>{chosen ? "View menu" : "See all menus"}<ArrowRight size={16} aria-hidden="true" /></Link>
            </div>
            <div className="dish-peek-grid">
              {taste.map((dish) => (
                <article key={dish.id}>
                  <DishPicture dish={dish} sizes="(max-width: 760px) 30vw, 230px" />
                  <small>{menuDishRole(dish, eventType)}</small>
                  <h3>{dish.name}</h3>
                </article>
              ))}
            </div>
          </section>
        ) : null}
        <section className="workspace-section">
          <div className="workspace-section-title">
            <h2>The people around your table</h2>
            <Link className="text-link" href={tabHref(gathering, "people")} scroll={false}>Everyone’s preferences <ArrowRight size={16} aria-hidden="true" /></Link>
          </div>
          <div className="table-people">
            {guests.map((guest, index) => (
              <div key={guest.id}>
                <GuestAvatar guest={guest} index={index} />
                <strong>{guest.name}</strong>
                <span><Check size={11} aria-hidden="true" />Ready</span>
              </div>
            ))}
          </div>
        </section>
      </div>
      <aside className="workspace-aside">
        <section className="gathering-details">
          <h2>The little details</h2>
          <dl>
            <div><dt><Users size={16} aria-hidden="true" />At the table</dt><dd>{guests.length} people</dd></div>
            <div><dt><ShoppingBag size={16} aria-hidden="true" />Group budget</dt><dd>{formatMoney(budgetCents)}</dd></div>
            <div><dt><Leaf size={16} aria-hidden="true" />Dietary needs</dt><dd>{dietaryNeeds(guests).map((need) => <span key={need}>{need}<br /></span>)}</dd></div>
          </dl>
          <p><CircleCheck size={17} aria-hidden="true" />Everyone’s preferences are in.</p>
        </section>
        <section className="gathering-timeline">
          <h2>Coming together</h2>
          <TimelineItem Icon={Vote} {...(menus.length > 0
            ? { title: "Three menus ready", note: "A little inspiration for your table" }
            : { title: "No menu fits yet", note: "Change the format or the budget" })} />
          <TimelineItem Icon={Users} title={`${guests.at(-1)!.name} joined the gathering`} note={`All ${guests.length} people are here`} />
          <TimelineItem Icon={CheckCheck} title="Preferences shared" note="Everyone has had their say" />
        </section>
      </aside>
    </div>
  );
}

function dietaryNeeds(guests: Guest[]): string[] {
  const diets = guests.filter((guest) => guest.preference.dietType !== "OMNIVORE").length;
  const allergies = guests.filter((guest) => guest.preference.allergies.length > 0).length;
  const needs = [
    ...(diets > 0 ? [formatCount(diets, "special diet", "special diets")] : []),
    ...(allergies > 0 ? [`${allergies} with allergies`] : [])
  ];
  return needs.length > 0 ? needs : ["None"];
}

function TimelineItem({ Icon, title, note }: { Icon: typeof Vote; title: string; note: string }) {
  return (
    <div>
      <span><Icon size={16} aria-hidden="true" /></span>
      <p><strong>{title}</strong><small>{note}</small></p>
    </div>
  );
}
