import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DinnerRoom, MenuPlan, PlanStatus, RoomStatus } from "@/lib/domain";
import { demoGuests, dishCatalog } from "@/lib/seed-data";

const mocks = vi.hoisted(() => ({ actors: vi.fn(), bundle: vi.fn() }));
vi.mock("@/app/actions", () => ({
  findNewMenusAction: Object.assign(vi.fn(), { bind: (_: null, ...bound: string[]) => `find-new-menus ${bound.join(" ")}` }),
  generatePlansAction: vi.fn(), reopenPreferencesAction: vi.fn(), undoFinalizationAction: vi.fn(), finalizePlanAction: vi.fn()
}));
vi.mock("@/lib/request-actors", () => ({ getRequestActors: mocks.actors }));
vi.mock("@/lib/room-revision", () => ({ getRoomRevision: vi.fn().mockResolvedValue("revision") }));
vi.mock("@/lib/store", () => ({ getRoomBundle: mocks.bundle }));
vi.mock("@/components/rooms/room-navigation", () => ({ RoomNavigation: () => null }));
vi.mock("@/components/menu/vote-form", () => ({ VoteForm: () => null }));
vi.mock("@/components/ui/mutation-form", () => ({
  MutationForm: ({ action, children }: { action: unknown; children: ReactNode }) =>
    createElement("form", { "data-action": typeof action === "string" ? action : "other" }, children)
}));

import RoomPlansPage from "@/app/rooms/[roomId]/plans/page";

const room: DinnerRoom = {
  id: "room-1", hostId: "host-1", title: "Friday dinner", eventType: "DINNER", status: "VOTING",
  isPublicShareable: false, createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z"
};
const plan = (id: string, status: PlanStatus = "PROPOSED"): MenuPlan => ({
  id, roomId: room.id, title: `Dinner ${id}`, summary: "", score: 1, estimatedCostCents: 4000, status, warnings: [], votes: [],
  dishes: [{ dish: dishCatalog[0], servings: 4 }], createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z"
});
const page = async (plans: MenuPlan[], status: RoomStatus = "VOTING") => {
  mocks.bundle.mockResolvedValue({ room: { ...room, status }, plans, guests: demoGuests, shopping: [], activities: [] });
  return renderToStaticMarkup(await RoomPlansPage({ params: Promise.resolve({ roomId: room.id }) }));
};
const button = "Find three new menus";

describe("asking for new menus on the plans page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.actors.mockResolvedValue({ host: { userId: room.hostId } });
  });

  it("lets the host ask while voting is open, and passes on which menus are on the screen", async () => {
    const html = await page([plan("one"), plan("two")]);
    expect(html).toContain("Voting is open");
    expect(html).toContain(button);
    expect(html).toContain('data-action="find-new-menus room-1 one"');
    expect(html).toContain("They take the vetoes into account and still keep to every allergy, diet, and the budget.");
  });

  it("explains the second round, and binds the button to a current menu even when an earlier one is listed first", async () => {
    const plans = [plan("old", "REJECTED"), plan("new")];
    const html = await page(plans);
    expect(html).toContain("New menus to vote on");
    expect(html).toContain("Guests vote again on the new menus below.");
    expect(html).toContain('data-action="find-new-menus room-1 new"');
    expect(html).toContain("Earlier menus (1)");

    mocks.actors.mockResolvedValue({ guest: { roomId: room.id, guestId: demoGuests[0].id, name: demoGuests[0].name } });
    const guestView = await page(plans);
    expect(guestView).toContain("The host asked for new menus after the votes.");
    expect(guestView).not.toContain(button);
  });

  it("does not show the button to guests, outside voting, or after fifteen menus", async () => {
    expect(await page([{ ...plan("one"), status: "FINALIZED" }], "FINALIZED")).not.toContain(button);
    expect(await page([], "PLANNING")).not.toContain(button);
    const fifteen = [...Array.from({ length: 12 }, (_, n) => plan(`old-${n}`, "REJECTED")), plan("a"), plan("b"), plan("c")];
    expect(await page(fifteen)).not.toContain(button);
    expect(await page(fifteen.slice(3))).toContain(button);
    mocks.actors.mockResolvedValue({ guest: { roomId: room.id, guestId: demoGuests[0].id, name: demoGuests[0].name } });
    expect(await page([plan("one")])).not.toContain(button);
  });
});

describe("how a menu suits the guests", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is told to the host for everyone, and to a guest only for themselves", async () => {
    mocks.actors.mockResolvedValue({ host: { userId: room.hostId } });
    const forHost = await page([plan("one")]);
    expect(forHost).toMatch(/<summary>\d of 6 guests get/);
    for (const { name } of demoGuests) expect(forHost).toContain(`<li><strong>${name}</strong> `);

    const [reader, ...others] = demoGuests;
    mocks.actors.mockResolvedValue({ guest: { roomId: room.id, guestId: reader.id, name: reader.name } });
    const forGuest = await page([plan("one")]);
    expect(forGuest).toContain("<strong>For you</strong>");
    expect(forGuest).not.toContain("of 6 guests get");
    for (const { name } of others) expect(forGuest).not.toContain(`<strong>${name}</strong>`);
  });
});
