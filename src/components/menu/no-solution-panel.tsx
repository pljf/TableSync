import { AlertTriangle, WalletCards } from "lucide-react";
import Link from "next/link";
import type { NoSolutionReport } from "@/lib/domain";
import { eventTypeLabels, formatMoney } from "@/lib/format";
import { describeBlocker, introduceBlockers } from "@/lib/no-menu-text";
import { Badge } from "@/components/ui/badge";

export function NoSolutionPanel({ report, editRoomHref }: { report: NoSolutionReport; editRoomHref?: string }) {
  const { blockers = [], closestOverBudgetPlan: closest, eventType } = report;
  // The other issues tell what the dishes lack. The budget has its own section below.
  const reasons = blockers.length > 0
    ? blockers.map((blocker) => describeBlocker(blocker, eventType))
    : report.issues.filter((issue) => !closest || issue.code !== "BUDGET_LIMIT").map((issue) => issue.message);
  const introduction = blockers.length > 0
    ? introduceBlockers(blockers, eventType)
    : closest ? "There are menus for this group, but none within the budget." : report.summary;

  return (
    <article className="card no-solution-panel" aria-labelledby="no-solution-title">
      <div className="card-heading">
        <div>
          <p className="eyebrow">{eventTypeLabels[eventType]} generation report</p>
          <h2 id="no-solution-title">No safe plan is ready yet</h2>
        </div>
        <Badge tone="warning">Action needed</Badge>
      </div>
      <p className="muted">{introduction}</p>
      {reasons.length > 0 ? (
        <ul className="no-solution-list">
          {reasons.map((reason) => (
            <li key={reason}>
              <AlertTriangle aria-hidden="true" size={18} />
              <p>{reason}</p>
            </li>
          ))}
        </ul>
      ) : null}
      {closest ? (
        <section className="closest-plan-reference" aria-labelledby="closest-plan-title">
          <div>
            <p className="eyebrow">Reference only · not votable</p>
            <h3 id="closest-plan-title">{closest.title}</h3>
          </div>
          <WalletCards aria-hidden="true" size={22} />
          <p>
            The nearest complete option costs <strong>{formatMoney(closest.estimatedCostCents)}</strong>, which is{" "}
            <strong>{formatMoney(closest.overByCents)}</strong> above the {formatMoney(closest.budgetCents)} budget.
          </p>
          <p className="muted">{closest.dishNames.join(" · ")}</p>
        </section>
      ) : null}
      {editRoomHref ? (
        <div className="button-row form-actions">
          <Link className="button secondary" href={editRoomHref} prefetch={false}>Edit room details or budget</Link>
        </div>
      ) : null}
    </article>
  );
}
