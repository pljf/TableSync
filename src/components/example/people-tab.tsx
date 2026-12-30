import { useState } from "react";
import { HandHeart, SlidersHorizontal } from "lucide-react";
import { GuestAvatar, needTags } from "@/components/example/guest-avatar";
import { GuestNeedsForm } from "@/components/example/guest-needs-form";
import type { Guest } from "@/lib/domain";
import type { Gathering, GatheringDetails } from "@/lib/example/gathering";
import { joinWords } from "@/lib/format";

export function PeopleTab({ gathering, onChange }: { gathering: Gathering; onChange: (details: Partial<GatheringDetails>, message?: string) => void }) {
  const [openGuestId, setOpenGuestId] = useState<string>();
  const { guests } = gathering;

  function saveGuest(changed: Guest) {
    setOpenGuestId(undefined);
    onChange({ guests: guests.map((guest) => (guest.id === changed.id ? changed : guest)) }, `${changed.name}’s needs are saved.`);
  }

  return (
    <div className="workspace-columns">
      <section className="workspace-section people-section">
        <div className="workspace-section-title">
          <div>
            <h2>A seat for everyone.</h2>
            <p className="muted">Change what somebody needs, and the menus are worked out again.</p>
          </div>
          <span className="pill green">{guests.length} of {guests.length} ready</span>
        </div>
        <ul className="people-list">
          {guests.map((guest, index) => {
            const open = guest.id === openGuestId;
            return (
              <li key={guest.id}>
                <div>
                  <GuestAvatar guest={guest} index={index} />
                  <span><strong>{guest.name}</strong><small>{guest.preference.notes}</small><small>{tastes(guest)}</small></span>
                  <span className="need-tags">{needTags(guest).map((tag) => <span className="pill neutral" key={tag}>{tag}</span>)}</span>
                  <button className="button secondary" type="button" aria-expanded={open} aria-label={`Change what ${guest.name} needs`}
                    onClick={() => setOpenGuestId(open ? undefined : guest.id)}>
                    <SlidersHorizontal size={15} aria-hidden="true" />Change
                  </button>
                </div>
                {open ? <GuestNeedsForm guest={guest} onSave={saveGuest} onCancel={() => setOpenGuestId(undefined)} /> : null}
              </li>
            );
          })}
        </ul>
      </section>
      <aside className="workspace-aside">
        <section className="gathering-details">
          <h2>You play everyone</h2>
          <p className="muted">In the app, every guest fills in their own needs, and only the host can read them all. Here you can change anyone.</p>
        </section>
        <div className="people-note"><HandHeart size={28} strokeWidth={1.5} aria-hidden="true" /><p>A little consideration makes a better gathering.</p></div>
      </aside>
    </div>
  );
}

function tastes({ preference: { likes, dislikes } }: Guest): string {
  return [
    ...(likes.length > 0 ? [`Likes ${joinWords(likes)}`] : []),
    ...(dislikes.length > 0 ? [`Dislikes ${joinWords(dislikes)}`] : [])
  ].join(" · ");
}
