import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  host: vi.fn(), guest: vi.fn(), createRoom: vi.fn(), joinRoom: vi.fn(), updateRoomDetails: vi.fn(), generatePlansForRoom: vi.fn(), findNewMenusForRoom: vi.fn(),
  updateGuestPreferences: vi.fn(), finalizePlan: vi.fn(), audit: vi.fn(), revalidatePath: vi.fn(), setGuestSessionCookie: vi.fn(), deleteRoom: vi.fn(), undoFinalization: vi.fn()
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/guest-session", () => ({ requireGuestActor: mocks.guest, setGuestSessionCookie: mocks.setGuestSessionCookie }));
vi.mock("@/lib/request-actors", () => ({ requireHostActor: mocks.host, getRequestActors: vi.fn() }));
vi.mock("@/lib/request-context", () => ({ resourceRoomId: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn(), actorRateLimitSubject: vi.fn(), requestNetworkSubject: vi.fn(), RateLimitError: class extends Error {}
}));
vi.mock("@/lib/security-audit", () => ({ recordSecurityAudit: mocks.audit }));
vi.mock("@/lib/store", () => ({
  createRoomWithHostPreferences: mocks.createRoom, updateRoomDetails: mocks.updateRoomDetails, generatePlansForRoom: mocks.generatePlansForRoom,
  findNewMenusForRoom: mocks.findNewMenusForRoom, deleteRoom: mocks.deleteRoom,
  castVote: vi.fn(), claimShoppingItem: vi.fn(), finalizePlan: mocks.finalizePlan, joinRoom: mocks.joinRoom, reopenPreferences: vi.fn(),
  toggleShoppingItem: vi.fn(), undoFinalization: mocks.undoFinalization, updateGuestPreferences: mocks.updateGuestPreferences
}));

import { redirect } from "next/navigation";
import {
  createRoomAction, deleteRoomAction, findNewMenusAction, generatePlansAction, joinRoomAction, undoFinalizationAction, updateRoomDetailsAction
} from "@/app/actions";

function roomForm() {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    title: "Friday dinner", eventType: "DINNER", expectedGuests: "6", totalBudgetDollars: "120.25",
    dateTime: "2026-09-11T19:30", timeZoneOffset: "240", name: "Room Creator", dietType: "VEGETARIAN",
    spiceLevel: "MILD", allergies: "peanut, shellfish", maxBudgetDollars: "25.50"
  })) data.set(key, value);
  return data;
}

describe("room action recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.host.mockResolvedValue({ kind: "host", userId: "host-1" });
    mocks.guest.mockResolvedValue({ kind: "guest", guestId: "guest-1", roomId: "room-1" });
    mocks.createRoom.mockResolvedValue({ room: { id: "room-1" }, sessionToken: "creator-session" });
    mocks.updateRoomDetails.mockResolvedValue({ id: "room-1" });
    mocks.updateGuestPreferences.mockResolvedValue({ id: "guest-1", roomId: "room-1" });
    mocks.finalizePlan.mockResolvedValue("room-1");
    mocks.generatePlansForRoom.mockResolvedValue({ kind: "success", plans: [] });
    mocks.deleteRoom.mockResolvedValue(undefined);
  });

  it("requires the menu-change acknowledgement before reopening voting", async () => {
    expect(await undoFinalizationAction("room-1", { status: "idle" }, new FormData())).toMatchObject({ status: "error", message: expect.stringContaining("Confirm") });
    expect(mocks.undoFinalization).not.toHaveBeenCalled();
    const data = new FormData();
    data.set("confirmShoppingChanges", "on");
    expect(await undoFinalizationAction("room-1", { status: "idle" }, data)).toMatchObject({ status: "success", message: "Voting is open again. Shopping progress is kept." });
    expect(mocks.undoFinalization).toHaveBeenCalledExactlyOnceWith("room-1", expect.objectContaining({ userId: "host-1" }));
  });

  it("converts the entered event time and money before saving", async () => {
    const result = await createRoomAction({ status: "idle" }, roomForm());
    expect(result).toMatchObject({ status: "success", redirectTo: "/rooms/room-1" });
    expect(mocks.createRoom).toHaveBeenCalledWith(expect.objectContaining({ userId: "host-1" }), expect.objectContaining({
      dateTime: "2026-09-11T23:30:00.000Z", totalBudgetCents: 12025
    }), expect.objectContaining({
      name: "Room Creator",
      preference: expect.objectContaining({ dietType: "VEGETARIAN", allergies: ["peanut", "shellfish"], maxBudgetCents: 2550 })
    }));
    expect(mocks.setGuestSessionCookie).toHaveBeenCalledWith("creator-session", "room-1");
    expect(result).not.toHaveProperty("sessionToken");
  });

  it("saves ticked and typed allergies together without repeats", async () => {
    const data = roomForm();
    data.delete("allergies");
    for (const allergy of ["milk", "tree nuts", "kiwi, Milk , mushrooms"]) data.append("allergies", allergy);
    await createRoomAction({ status: "idle" }, data);
    const preferences = mocks.createRoom.mock.calls[0][2].preference;
    expect(preferences.allergies).toEqual(["Milk", "tree nuts", "kiwi", "mushrooms"]);
  });

  it.each(["name", "dietType", "spiceLevel"])("requires the creator's %s before creating any room", async (field) => {
    const data = roomForm();
    data.delete(field);
    expect(await createRoomAction({ status: "idle" }, data)).toMatchObject({ status: "error" });
    expect(mocks.createRoom).not.toHaveBeenCalled();
    expect(mocks.setGuestSessionCookie).not.toHaveBeenCalled();
  });

  it("does not issue a participant cookie when room creation fails", async () => {
    mocks.createRoom.mockRejectedValueOnce(new Error("Database unavailable"));
    expect(await createRoomAction({ status: "idle" }, roomForm())).toMatchObject({ status: "error" });
    expect(mocks.setGuestSessionCookie).not.toHaveBeenCalled();
  });

  it("tells a late guest that the invite link stopped working", async () => {
    const message = "This invite link no longer works. Ask your host for a new one.";
    mocks.joinRoom.mockRejectedValueOnce(new Error(message));
    const result = await joinRoomAction(crypto.randomUUID(), crypto.randomUUID(), { status: "idle" }, roomForm());
    expect(result).toMatchObject({ status: "error", message });
    expect(mocks.setGuestSessionCookie).not.toHaveBeenCalled();
  });

  it("returns recoverable validation feedback without creating a room", async () => {
    const data = roomForm();
    data.set("dateTime", "2026-02-30T19:30");
    expect(await createRoomAction({ status: "idle" }, data)).toMatchObject({ status: "error", message: "Enter a valid date and time" });
    expect(mocks.createRoom).not.toHaveBeenCalled();
  });

  it("saves edits through the same validation and returns to the room", async () => {
    const data = roomForm();
    data.set("totalBudgetDollars", "200");
    expect(await updateRoomDetailsAction("room-1", { status: "idle" }, data)).toMatchObject({
      status: "success", redirectTo: "/rooms/room-1"
    });
    expect(mocks.updateRoomDetails).toHaveBeenCalledWith("room-1", expect.anything(), expect.objectContaining({ totalBudgetCents: 20000 }));
  });

  it("requires explicit confirmation before permanently deleting a room", async () => {
    expect(await deleteRoomAction("room-1", { status: "idle" }, new FormData())).toMatchObject({
      status: "error", message: expect.stringContaining("Confirm")
    });
    expect(mocks.deleteRoom).not.toHaveBeenCalled();
  });

  it("deletes through the authenticated owner and returns to the dashboard", async () => {
    const data = new FormData();
    data.set("confirmDataLoss", "on");
    await expect(deleteRoomAction("room-1", { status: "idle" }, data)).rejects.toMatchObject({
      digest: expect.stringContaining("/dashboard?deleted=1")
    });
    expect(mocks.deleteRoom).toHaveBeenCalledExactlyOnceWith("room-1", expect.objectContaining({ userId: "host-1" }));
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "delete-room", outcome: "ALLOWED", resourceId: "room-1" }));
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/dashboard");
  });

  it("keeps a failed deletion on the room with recoverable feedback", async () => {
    const data = new FormData();
    data.set("confirmDataLoss", "on");
    mocks.deleteRoom.mockRejectedValueOnce(new Error("You do not have access to this resource."));
    expect(await deleteRoomAction("room-1", { status: "idle" }, data)).toMatchObject({ status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("does not announce voting-ready menus for a no-solution result", async () => {
    mocks.generatePlansForRoom.mockResolvedValue({ kind: "no-solution", report: {} });
    const result = await generatePlansAction("room-1", { status: "idle" }, new FormData());
    expect(result.status).toBe("success");
    expect(result.message).toContain("No safe menu fits");
    expect(result.message).not.toContain("ready for voting");
  });

  it("asks for new menus as the host, and names the menu the host was looking at", async () => {
    mocks.findNewMenusForRoom.mockResolvedValueOnce([{}, {}, {}]);
    expect(await findNewMenusAction("room-1", "plan-1", { status: "idle" }, new FormData())).toMatchObject({
      status: "success", message: "New menus are ready for voting."
    });
    expect(mocks.findNewMenusForRoom).toHaveBeenCalledExactlyOnceWith("room-1", expect.objectContaining({ userId: "host-1" }), "plan-1");

    mocks.findNewMenusForRoom.mockResolvedValueOnce([{}]);
    expect(await findNewMenusAction("room-1", "plan-1", { status: "idle" }, new FormData())).toMatchObject({
      status: "success", message: "One new menu is ready for voting. No other menu fits this group."
    });
  });

  it("tells the host why there are no new menus", async () => {
    for (const message of [
      "This group has seen every menu that fits. Choose one of them, or reopen preferences to change what the menus are based on.",
      "This group has seen 15 menus already. Choose one of them, or reopen preferences to start again.",
      "This room already has newer menus. Refresh the page to see them."
    ]) {
      mocks.findNewMenusForRoom.mockRejectedValueOnce(new Error(message));
      expect(await findNewMenusAction("room-1", "plan-1", { status: "idle" }, new FormData())).toMatchObject({ status: "error", message });
    }
  });

  it("preserves framework sign-in redirects when a session expires before mutation", async () => {
    mocks.host.mockImplementation(() => redirect("/auth"));
    await expect(generatePlansAction("room-1", { status: "idle" }, new FormData())).rejects.toMatchObject({
      digest: expect.stringContaining("NEXT_REDIRECT")
    });
    expect(mocks.generatePlansForRoom).not.toHaveBeenCalled();
  });
});
