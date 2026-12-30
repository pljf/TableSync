import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, CalendarDays, Heart, Plus, Users } from "lucide-react";
import { displayDay, menuStatus } from "@/components/example/gathering-heading";
import { eventFormatLabel } from "@/lib/event-formats";
import { chosenMenu, type Gathering } from "@/lib/example/gathering";
import { photoForDish } from "@/lib/photo-library";

const twoDigits = (count: number) => String(count).padStart(2, "0");

export function ExampleDashboard({ gatherings }: { gatherings: Gathering[] }) {
  const seats = gatherings.reduce((sum, { guests }) => sum + guests.length, 0);
  const undecided = gatherings.filter((gathering) => !chosenMenu(gathering)).length;

  return (
    <>
      <header className="workspace-page-heading">
        <div data-reveal>
          <span className="editorial-label">MAKE ROOM FOR THE GOOD TIMES</span>
          <h1>Good things<br /><em>are on the way.</em></h1>
        </div>
        <div className="dashboard-heading-note" data-reveal data-delay="140">
          <p>Your favorite people. Something delicious. A reason to get together.</p>
          <Link className="button" href="/preview?view=new"><Plus size={18} aria-hidden="true" />New gathering</Link>
        </div>
      </header>
      <div className="dashboard-counts" data-reveal data-delay="100">
        <span><strong>{twoDigits(gatherings.length)}</strong>Gatherings</span>
        <span><strong>{seats}</strong>Seats at the table</span>
        <span><strong>{twoDigits(undecided)}</strong>Menus to choose</span>
        <span className="demo-data-label">Sample gatherings</span>
      </div>
      <div className="dashboard-list-heading" data-reveal>
        <h2>The next get-togethers</h2>
        <span>A LITTLE PLANNING GOES A LONG WAY</span>
      </div>
      <section className="demo-gatherings" aria-label="Your gatherings">
        {gatherings.map((gathering, index) => <GatheringCard gathering={gathering} index={index} key={gathering.id} />)}
      </section>
      <div className="dashboard-note" data-reveal>
        <Heart size={23} aria-hidden="true" />
        <p>The best part of any plan is the people in it.</p>
        <Link href="/preview?view=new">Make another plan <ArrowRight size={16} aria-hidden="true" /></Link>
      </div>
    </>
  );
}

function GatheringCard({ gathering, index }: { gathering: Gathering; index: number }) {
  const { id, title, eventType, date, guests, photoId } = gathering;
  const photo = photoForDish(photoId);
  const month = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
  const href = `/preview?room=${id}`;

  return (
    <article className="demo-gathering-card" data-reveal={index === 0 ? "photo" : ""} data-delay={index * 90}>
      <Link href={href} className="gathering-card-image">
        <Image src={photo.src} alt={photo.alt} width={700} height={460} sizes="(max-width: 760px) 100vw, 50vw" />
        <span className="pill">{eventFormatLabel(eventType)}</span>
        <span className="gathering-date-tag"><small>{month.toUpperCase()}</small><strong>{Number(date.slice(-2))}</strong></span>
      </Link>
      <div>
        <span className="gathering-index">{twoDigits(index + 1)} / {index === 0 ? "IN GOOD COMPANY" : "SAVE A SEAT"}</span>
        <span className="pill green">{menuStatus(gathering)}</span>
        <h2><Link href={href}>{title}</Link></h2>
        <p>
          <CalendarDays size={16} aria-hidden="true" />{displayDay(date)}<span>·</span>
          <Users size={16} aria-hidden="true" />{guests.length} people
        </p>
        <Link className="gathering-card-open" href={href}>Open gathering <ArrowUpRight size={18} aria-hidden="true" /></Link>
      </div>
    </article>
  );
}
