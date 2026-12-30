import { describeFit, type GuestFit } from "@/lib/menu-engine/guest-fit";

/** How a menu suits a group: one line that opens to a line for each guest. */
export function GuestFitList({ fits }: { fits: GuestFit[] }) {
  if (fits.length === 0) {
    return null;
  }
  const pleased = fits.filter((fit) => fit.likes.length > 0).length;
  const missing = fits.filter((fit) => fit.missing.length > 0).length;
  return (
    <details className="guest-fit">
      <summary>
        {pleased} of {fits.length} {fits.length === 1 ? "guest" : "guests"} {pleased === 1 ? "gets" : "get"} a dish they like
        {missing > 0 ? `, ${missing} ${missing === 1 ? "misses" : "miss"} a course` : ""}
      </summary>
      <ul>
        {fits.map((fit) => <li key={fit.guestId}><strong>{fit.guestName}</strong> {describeFit(fit)}</li>)}
      </ul>
    </details>
  );
}

/** The line of one guest for themselves. Guests do not see the others, because that would tell them what everybody can eat. */
export function OwnFit({ fit }: { fit: GuestFit }) {
  return <p className="guest-fit"><strong>For you</strong> {describeFit(fit, true)}</p>;
}
