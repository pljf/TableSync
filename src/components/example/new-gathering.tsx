import { useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { EventType } from "@/lib/domain";
import { eventFormats } from "@/lib/event-formats";
import type { GatheringDetails } from "@/lib/example/gathering";
import { nextDay, sampleGuests } from "@/lib/example/sample-gatherings";
import { photoForDish } from "@/lib/photo-library";

export function NewGathering({ onCreate }: { onCreate: (details: GatheringDetails) => void }) {
  const [saturday] = useState(() => nextDay(new Date(), 6, 7));
  const photo = photoForDish("table-preparation");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const count = Number(data.get("guests"));
    const id = `custom-${Date.now()}`;
    onCreate({
      id,
      title: text("title"),
      eventType: text("format") as EventType,
      date: text("date"),
      location: text("location") || "Location to be decided",
      budgetCents: count * 2000,
      photoId: "shared-table",
      guests: sampleGuests(id, count)
    });
  }

  return (
    <>
      <Link className="workspace-back" href="/preview?view=dashboard"><ArrowLeft size={16} aria-hidden="true" />My gatherings</Link>
      <div className="new-room-layout">
        <div data-reveal>
          <h1>Something good<br />starts here.</h1>
          <p>Pick a day, bring your people, and give your next gathering a home.</p>
          <Image src={photo.src} width={600} height={400} alt={photo.alt} sizes="(max-width: 760px) 100vw, 40vw" />
        </div>
        <form className="new-room-form" data-reveal data-delay="130" onSubmit={submit}>
          <h2>Plan a gathering</h2>
          <p className="muted">Sample guests with real needs will join you. No invitations will be sent.</p>
          <label>Give it a name<input name="title" required maxLength={80} placeholder="e.g. Saturday supper club" defaultValue="Saturday supper club" /></label>
          <label>
            What’s the occasion?
            <select name="format" defaultValue="DINNER">
              {Object.entries(eventFormats).map(([eventType, { label }]) => <option key={eventType} value={eventType}>{label}</option>)}
            </select>
          </label>
          <div className="form-two">
            <label>When?<input type="date" name="date" defaultValue={saturday} required /></label>
            <label>How many people?<input type="number" name="guests" min={2} max={30} defaultValue={6} required /></label>
          </div>
          <label>Where are we meeting?<input name="location" placeholder="e.g. Jamie’s place" defaultValue="Jamie’s place" /></label>
          <button className="button full" type="submit">Create example gathering <ArrowRight size={18} aria-hidden="true" /></button>
        </form>
      </div>
    </>
  );
}
