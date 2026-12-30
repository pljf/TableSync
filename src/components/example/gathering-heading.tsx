import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, CalendarDays, ChefHat, Clipboard, Link2, MapPin, ShoppingBag, Users, Utensils } from "lucide-react";
import type { EventType } from "@/lib/domain";
import { eventFormatLabel } from "@/lib/event-formats";
import { chosenMenu, currentMenus, type Gathering } from "@/lib/example/gathering";
import { photoForDish } from "@/lib/photo-library";

export const exampleTabs = ["overview", "people", "menu", "shopping"] as const;
export type ExampleTab = (typeof exampleTabs)[number];

const tabLinks = {
  overview: { label: "Overview", Icon: Clipboard },
  people: { label: "People", Icon: Users },
  menu: { label: "Menu", Icon: ChefHat },
  shopping: { label: "Shopping", Icon: ShoppingBag }
};

export const tabHref = (gathering: Gathering, tab: ExampleTab) => `/preview?tab=${tab}&room=${gathering.id}`;

/** "Sat, Jan 9" */
export function displayDay(date: string): string {
  return new Intl.DateTimeFormat("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
}

const startTimes: Partial<Record<EventType, string>> = { BRUNCH: "11:00 AM", PICNIC: "1:00 PM", BBQ: "4:00 PM" };

export function menuStatus(gathering: Gathering): string {
  if (chosenMenu(gathering)) {
    return "Menu selected";
  }
  return currentMenus(gathering).length > 0 ? "Choosing the menu" : "No menu fits yet";
}

export function GatheringHeading({ gathering, tab, onNotice }: { gathering: Gathering; tab: ExampleTab; onNotice: (text: string) => void }) {
  const { title, eventType, date, location, guests, photoId } = gathering;
  const photo = photoForDish(photoId);

  async function copyInvite() {
    const link = window.location.origin + tabHref(gathering, "people");
    try {
      await navigator.clipboard.writeText(link);
      onNotice("Example invitation link copied.");
    } catch {
      onNotice(`Copy this example link from your browser: ${link}`);
    }
  }

  return (
    <>
      <Link className="workspace-back" href="/preview?view=dashboard"><ArrowLeft size={15} aria-hidden="true" />My gatherings</Link>
      <header className="gathering-heading" data-reveal>
        <div>
          <div className="gathering-kind">
            <Utensils size={15} aria-hidden="true" />{eventFormatLabel(eventType)}<span className="pill green">{menuStatus(gathering)}</span>
          </div>
          <h1>{title}</h1>
          <p>Good food, familiar faces, and nowhere else to be.</p>
          <div className="gathering-meta">
            <span><CalendarDays size={16} aria-hidden="true" />{displayDay(date)} · {startTimes[eventType] ?? "6:30 PM"}</span>
            <span><MapPin size={16} aria-hidden="true" />{location}</span>
            <span><Users size={16} aria-hidden="true" />{guests.length} people</span>
          </div>
        </div>
        <div className="gathering-heading-photo"><Image src={photo.src} alt={photo.alt} width={380} height={240} sizes="220px" /></div>
      </header>
      <div className="gathering-toolbar">
        <nav aria-label="Gathering sections">
          {exampleTabs.map((name) => {
            const { label, Icon } = tabLinks[name];
            return (
              <Link key={name} href={tabHref(gathering, name)} scroll={false} aria-current={tab === name ? "page" : undefined}>
                <Icon size={17} aria-hidden="true" />{label}{name === "people" ? <small>{guests.length}</small> : null}
              </Link>
            );
          })}
        </nav>
        <button className="workspace-invite" type="button" onClick={copyInvite}><Link2 size={16} aria-hidden="true" />Copy example invite</button>
      </div>
    </>
  );
}
