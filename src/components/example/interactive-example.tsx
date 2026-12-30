"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { MotionScene } from "@/components/layout/motion-scene";
import { ExampleDashboard } from "@/components/example/example-dashboard";
import { exampleTabs, GatheringHeading } from "@/components/example/gathering-heading";
import { MenuTab } from "@/components/example/menu-tab";
import { NewGathering } from "@/components/example/new-gathering";
import { OverviewTab } from "@/components/example/overview-tab";
import { PeopleTab } from "@/components/example/people-tab";
import { ShoppingTab } from "@/components/example/shopping-tab";
import { describeChange, planGathering, type Gathering, type GatheringDetails } from "@/lib/example/gathering";
import { sampleGatherings } from "@/lib/example/sample-gatherings";

/** The app for one visitor, without a server: menus and shopping lists are worked out in their browser. */
export function InteractiveExample() {
  const router = useRouter();
  const params = useSearchParams();
  const [gatherings, setGatherings] = useState(() => sampleGatherings(new Date()).map(planGathering));
  const [notice, setNotice] = useState("");
  const gathering = gatherings.find(({ id }) => id === params.get("room")) ?? gatherings[0];
  const tab = exampleTabs.find((name) => name === params.get("tab")) ?? "overview";

  function save(next: Gathering, message = "") {
    setGatherings((current) => current.map((item) => (item.id === next.id ? next : item)));
    setNotice(message);
  }

  /** Changes what the menus are based on, so they are worked out again. */
  function change(details: Partial<GatheringDetails>, message = "") {
    const next = planGathering({ ...gathering, ...details });
    save(next, `${message} ${describeChange(gathering, next)}`.trim());
  }

  function create(details: GatheringDetails) {
    setGatherings((current) => [planGathering(details), ...current]);
    setNotice("Your example gathering is ready. Have a look at the menus.");
    router.push(`/preview?room=${details.id}`);
  }

  if (params.get("view") === "new") {
    return <MotionScene className="demo-workspace new-gathering-page" sceneKey="new"><NewGathering onCreate={create} /></MotionScene>;
  }
  if (params.get("view") === "dashboard") {
    return <MotionScene className="demo-workspace dashboard-page" sceneKey="dashboard"><ExampleDashboard gatherings={gatherings} /></MotionScene>;
  }
  return (
    <MotionScene className="demo-workspace" sceneKey={`${gathering.id}-${tab}`}>
      <GatheringHeading gathering={gathering} tab={tab} onNotice={setNotice} />
      <div className="workspace-notice" role="status" aria-live="polite">{notice}</div>
      <div className="workspace-tab-content" key={`${gathering.id}-${tab}`}>
        {tab === "overview" ? <OverviewTab gathering={gathering} /> : null}
        {tab === "people" ? <PeopleTab gathering={gathering} onChange={change} /> : null}
        {tab === "menu" ? <MenuTab gathering={gathering} onChange={change} onSave={save} /> : null}
        {tab === "shopping" ? <ShoppingTab gathering={gathering} onSave={save} /> : null}
      </div>
    </MotionScene>
  );
}
