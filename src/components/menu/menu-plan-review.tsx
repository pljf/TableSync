import type { EventType, Guest, MenuPlan } from "@/lib/domain";
import { MenuComparison } from "@/components/menu/menu-comparison";
import { MenuPlanCard } from "@/components/menu/menu-plan-card";
import { guestFits } from "@/lib/menu-engine/guest-fit";
import { currentMenus, earlierMenus } from "@/lib/menu-rounds";

export function MenuPlanReview({ plans, eventType, guests, plannedGuestCount, currentGuestId, isHost = false, canFinalize, canVote, votingOpen }: {
  plans: MenuPlan[];
  eventType: EventType;
  guests: Guest[];
  plannedGuestCount: number;
  currentGuestId?: string;
  /** Only the host reads how a menu suits the other guests. */
  isHost?: boolean;
  canFinalize: boolean;
  canVote: boolean;
  votingOpen: boolean;
}) {
  const finalPlan = plans.find((plan) => plan.status === "FINALIZED");
  const current = currentMenus(plans);
  const earlier = earlierMenus(plans);
  const alternatives = [...current.filter((plan) => plan.id !== finalPlan?.id), ...earlier];

  const readers = isHost ? guests : guests.filter((guest) => guest.id === currentGuestId);

  function card(plan: MenuPlan, featured = false) {
    const position = current.findIndex((candidate) => candidate.id === plan.id);
    const fits = guestFits(eventType, plan.dishes.map(({ dish }) => dish), readers);
    return (
      <MenuPlanCard
        key={plan.id}
        plan={plan}
        eventType={eventType}
        optionNumber={position === -1 ? undefined : position + 1}
        guests={guests}
        fits={isHost ? fits : undefined}
        ownFit={isHost ? undefined : fits[0]}
        plannedGuestCount={plannedGuestCount}
        canFinalize={!finalPlan && canFinalize}
        canVote={!finalPlan && canVote && position !== -1}
        currentGuestId={currentGuestId}
        votingOpen={!finalPlan && votingOpen && position !== -1}
        featured={featured}
      />
    );
  }

  if (finalPlan) {
    return (
      <div className="menu-review finalized-menu-review">
        <section aria-labelledby="selected-menu-heading" className="selected-menu-section">
          <h2 id="selected-menu-heading">Your selected menu</h2>
          {card(finalPlan, true)}
        </section>
        {alternatives.length > 0 ? (
          <details className="card menu-alternatives">
            <summary>Other menu options ({alternatives.length})</summary>
            <p className="muted">Saved for reference. Shopping uses the selected menu above.</p>
            <section aria-label="Other menu options" className="grid three menu-plan-grid">
              {alternatives.map((plan) => card(plan))}
            </section>
          </details>
        ) : null}
      </div>
    );
  }

  return (
    <div className="menu-review">
      <MenuComparison plans={current} plannedGuestCount={plannedGuestCount} eventType={eventType} guests={guests} />
      <section className="grid three menu-plan-grid" aria-label="Generated menu plans">
        {current.map((plan) => card(plan))}
      </section>
      {earlier.length > 0 ? (
        <details className="card menu-alternatives">
          <summary>Earlier menus ({earlier.length})</summary>
          <p className="muted">These were offered before the new menus. Their votes and reasons are kept, and voting on them is closed.{canFinalize ? " You can still choose one." : ""}</p>
          <section aria-label="Earlier menus" className="grid three menu-plan-grid">
            {earlier.map((plan) => card(plan))}
          </section>
        </details>
      ) : null}
    </div>
  );
}
