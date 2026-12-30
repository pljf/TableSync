"use server";

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { AuthorizationError, type RequestActors } from "@/lib/authorization";
import { requireGuestActor, setGuestSessionCookie } from "@/lib/guest-session";
import { getRequestActors, requireHostActor } from "@/lib/request-actors";
import { resourceRoomId } from "@/lib/request-context";
import { actorRateLimitSubject, enforceRateLimit, RateLimitError, requestNetworkSubject } from "@/lib/rate-limit";
import { recordSecurityAudit } from "@/lib/security-audit";
import {
  assignPotluckContribution,
  castVote,
  claimShoppingItem,
  createRoomWithHostPreferences,
  deleteRoom,
  finalizePlan,
  findNewMenusForRoom,
  generatePlansForRoom,
  joinRoom,
  reopenPreferences,
  setPotluckContributionReady,
  toggleShoppingItem,
  undoFinalization,
  updateGuestPreferences,
  updateRoomDetails
} from "@/lib/store";
import { claimShoppingSchema, createRoomSchema, joinContextSchema, joinRoomSchema, voteSchema } from "@/lib/validations/forms";
import type { MutationState } from "@/lib/mutation-state";
import { roomDateTimeToIso } from "@/lib/date-time";
import { contributionSchema } from "@/lib/validations/potluck";

function optionalValue(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  return value;
}

function optionalNumberValue(formData: FormData, key: string): string | undefined {
  const value = optionalValue(formData, key);
  return value === undefined ? undefined : value;
}

function parseGuestPreferenceForm(formData: FormData) {
  const parsed = joinRoomSchema.parse({
    name: formData.get("name"),
    email: optionalValue(formData, "email") ?? "",
    dietType: formData.get("dietType"),
    allergies: formData.getAll("allergies").join(","), // Checked boxes plus the text field.
    dislikes: optionalValue(formData, "dislikes"),
    likes: optionalValue(formData, "likes"),
    spiceLevel: formData.get("spiceLevel"),
    maxBudgetDollars: optionalNumberValue(formData, "maxBudgetDollars"),
    canBring: formData.has("canBring"),
    notes: optionalValue(formData, "notes")
  });

  return {
    name: parsed.name,
    email: parsed.email || undefined,
    canBring: parsed.canBring ?? false,
    preference: {
      dietType: parsed.dietType,
      allergies: parsed.allergies,
      dislikes: parsed.dislikes,
      likes: parsed.likes,
      spiceLevel: parsed.spiceLevel,
      maxBudgetCents: parsed.maxBudgetDollars ? Math.round(parsed.maxBudgetDollars * 100) : undefined,
      notes: parsed.notes
    }
  };
}

function parseRoomForm(formData: FormData) {
  const parsed = createRoomSchema.parse({
    title: formData.get("title"),
    description: optionalValue(formData, "description"),
    eventType: formData.get("eventType"),
    dateTime: optionalValue(formData, "dateTime"),
    location: optionalValue(formData, "location"),
    totalBudgetDollars: optionalNumberValue(formData, "totalBudgetDollars"),
    expectedGuests: formData.get("expectedGuests"),
    isPublicShareable: formData.has("isPublicShareable")
  });
  return {
    title: parsed.title,
    description: parsed.description,
    eventType: parsed.eventType,
    dateTime: roomDateTimeToIso(parsed.dateTime, formData.get("timeZoneOffset")),
    location: parsed.location,
    totalBudgetCents: parsed.totalBudgetDollars === undefined ? undefined : Math.round(parsed.totalBudgetDollars * 100),
    expectedGuests: parsed.expectedGuests,
    isPublicShareable: parsed.isPublicShareable
  };
}

function mutationErrorMessage(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues[0]?.message ?? "Check the highlighted information and try again.";
  }
  if (error instanceof Error) {
    const safePrefixes = [
      "A veto reason",
      "Cannot ",
      "Confirm ",
      "Missing ",
      "Plan or guest",
      "Plan not found",
      "Room not found",
      "Shopping item",
      "The room",
      "This ",
      "Too many requests",
      "You do not"
    ];
    if (safePrefixes.some((prefix) => error.message.startsWith(prefix))) {
      return error.message;
    }
  }
  return "We could not save that change. Check your connection and try again.";
}

type MutableAudit = {
  action: string;
  actorType?: "ANONYMOUS" | "HOST" | "GUEST" | "SYSTEM";
  actorId?: string;
  resourceType?: string;
  resourceId?: string;
};

function auditActors(audit: MutableAudit, actors: RequestActors): void {
  if (actors.host) Object.assign(audit, { actorType: "HOST" as const, actorId: actors.host.userId });
  else if (actors.guest) Object.assign(audit, { actorType: "GUEST" as const, actorId: actors.guest.guestId });
}

function auditOutcome(error: unknown): "DENIED" | "ERROR" {
  return error instanceof AuthorizationError || error instanceof RateLimitError || error instanceof ZodError
    ? "DENIED"
    : "ERROR";
}

async function performMutation(
  message: string,
  audit: MutableAudit,
  mutation: (audit: MutableAudit) => Promise<void | string>
): Promise<MutationState> {
  try {
    const resultMessage = await mutation(audit);
    await recordSecurityAudit({ ...audit, outcome: "ALLOWED" });
    return { status: "success", message: resultMessage ?? message, mutationId: crypto.randomUUID() };
  } catch (error) {
    unstable_rethrow(error);
    await recordSecurityAudit({ ...audit, outcome: auditOutcome(error) });
    return { status: "error", message: mutationErrorMessage(error), mutationId: crypto.randomUUID() };
  }
}

export async function createRoomAction(
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  void _previousState;
  const host = await requireHostActor();
  const audit: MutableAudit = { action: "create-room", actorType: "HOST", actorId: host.userId };
  try {
    await enforceRateLimit({ scope: "create-room", subject: `host:${host.userId}`, limit: 20, windowSeconds: 60 });
    const input = parseRoomForm(formData);
    const creator = parseGuestPreferenceForm(formData);
    const { room, sessionToken } = await createRoomWithHostPreferences(host, input, creator);
    Object.assign(audit, { resourceType: "room", resourceId: room.id });
    await setGuestSessionCookie(sessionToken, room.id);
    await recordSecurityAudit({ ...audit, outcome: "ALLOWED" });
    revalidatePath("/dashboard");
    return {
      status: "success",
      message: "Room created and your preferences saved.",
      mutationId: crypto.randomUUID(),
      redirectTo: `/rooms/${room.id}`
    };
  } catch (error) {
    await recordSecurityAudit({ ...audit, outcome: auditOutcome(error) });
    return { status: "error", message: mutationErrorMessage(error), mutationId: crypto.randomUUID() };
  }
}

export async function deleteRoomAction(
  roomId: string,
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  const state = await performMutation(
    "Room deleted.",
    { action: "delete-room", resourceType: "room", resourceId: roomId },
    async (audit) => {
      const host = await requireHostActor();
      Object.assign(audit, { actorType: "HOST" as const, actorId: host.userId });
      await enforceRateLimit({ scope: "delete-room", subject: `host:${host.userId}`, limit: 20, windowSeconds: 60 });
      if (formData.get("confirmDataLoss") !== "on") {
        throw new Error("Confirm that this room and all its meal responses, plans, votes, and shopping progress will be permanently deleted.");
      }
      await deleteRoom(roomId, host);
      revalidatePath("/dashboard");
      revalidatePath(`/rooms/${roomId}`);
    }
  );
  // Navigate on the server before revalidation renders the now-missing room.
  if (state.status === "success") redirect("/dashboard?deleted=1");
  return state;
}

export async function updateRoomDetailsAction(
  roomId: string,
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  const state = await performMutation(
    "Room details saved.",
    { action: "update-room", resourceType: "room", resourceId: roomId },
    async (audit) => {
      const host = await requireHostActor();
      Object.assign(audit, { actorType: "HOST" as const, actorId: host.userId });
      await enforceRateLimit({ scope: "update-room", subject: `host:${host.userId}`, limit: 30, windowSeconds: 60 });
      await updateRoomDetails(roomId, host, parseRoomForm(formData));
    }
  );
  return state.status === "success" ? { ...state, redirectTo: `/rooms/${roomId}` } : state;
}

export async function joinRoomAction(
  token: string,
  submissionKey: string,
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  void _previousState;
  try {
    const context = joinContextSchema.parse({ token, submissionKey });
    await enforceRateLimit({
      scope: "join-room",
      subject: `${await requestNetworkSubject()}:invite:${context.token}`,
      limit: 20,
      windowSeconds: 600
    });
    const input = parseGuestPreferenceForm(formData);
    const guest = await joinRoom({
      token: context.token,
      submissionKey: context.submissionKey,
      ...input
    });
    await setGuestSessionCookie(guest.sessionToken, guest.roomId);
    await recordSecurityAudit({
      action: "join-room",
      actorType: "GUEST",
      actorId: guest.id,
      outcome: "ALLOWED",
      resourceType: "room",
      resourceId: guest.roomId
    });

    return {
      status: "success",
      message: "Preferences saved.",
      mutationId: crypto.randomUUID(),
      redirectTo: `/preferences?roomId=${encodeURIComponent(guest.roomId)}&saved=1`
    };
  } catch (error) {
    await recordSecurityAudit({
      action: "join-room",
      outcome: auditOutcome(error),
      resourceType: "invite",
      resourceId: token
    });
    return { status: "error", message: mutationErrorMessage(error), mutationId: crypto.randomUUID() };
  }
}

export async function updateGuestPreferencesAction(
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  void _previousState;
  return performMutation("Preferences saved.", { action: "update-guest-preferences" }, async (audit) => {
    const roomId = optionalValue(formData, "roomId");
    if (!roomId) throw new Error("Missing meal response room. Refresh your preferences page and try again.");
    const guest = await requireGuestActor(roomId);
    Object.assign(audit, {
      actorType: "GUEST" as const,
      actorId: guest.guestId,
      resourceType: "guest",
      resourceId: guest.guestId
    });
    await enforceRateLimit({ scope: "guest-preferences", subject: `guest:${guest.guestId}`, limit: 30, windowSeconds: 60 });
    await updateGuestPreferences(guest, parseGuestPreferenceForm(formData));
  });
}

export async function generatePlansAction(
  roomId: string,
  _previousState: MutationState,
  _formData: FormData
): Promise<MutationState> {
  void _previousState;
  void _formData;
  return performMutation(
    "Safe menu plans are ready for voting.",
    { action: "generate-plans", resourceType: "room", resourceId: roomId },
    async (audit) => {
    const host = await requireHostActor();
    Object.assign(audit, { actorType: "HOST" as const, actorId: host.userId });
    await enforceRateLimit({ scope: "generate-plans", subject: `host:${host.userId}`, limit: 10, windowSeconds: 60 });
    const result = await generatePlansForRoom(roomId, host);
    if (result.kind === "no-solution") {
      return "No safe menu fits these settings. Review the report and adjust your room or guest preferences.";
    }
    }
  );
}

export async function findNewMenusAction(
  roomId: string,
  seenPlanId: string,
  _previousState: MutationState,
  _formData: FormData
): Promise<MutationState> {
  void _previousState;
  void _formData;
  return performMutation(
    "New menus are ready for voting.",
    { action: "find-new-menus", resourceType: "room", resourceId: roomId },
    async (audit) => {
    const host = await requireHostActor();
    Object.assign(audit, { actorType: "HOST" as const, actorId: host.userId });
    await enforceRateLimit({ scope: "find-new-menus", subject: `host:${host.userId}`, limit: 10, windowSeconds: 60 });
    const plans = await findNewMenusForRoom(roomId, host, seenPlanId);
    if (plans.length === 1) {
      return "One new menu is ready for voting. No other menu fits this group.";
    }
    }
  );
}

export async function reopenPreferencesAction(
  roomId: string,
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  return performMutation(
    "Preference collection reopened.",
    { action: "reopen-preferences", resourceType: "room", resourceId: roomId },
    async (audit) => {
    const host = await requireHostActor();
    Object.assign(audit, { actorType: "HOST" as const, actorId: host.userId });
    await enforceRateLimit({ scope: "reopen-preferences", subject: `host:${host.userId}`, limit: 10, windowSeconds: 60 });
    if (formData.get("confirmDataLoss") !== "on") {
      throw new Error("Confirm that generated plans and votes will be removed.");
    }
    await reopenPreferences(roomId, host);
    }
  );
}

export async function undoFinalizationAction(
  roomId: string,
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  return performMutation(
    "Voting is open again. Shopping progress is kept.",
    { action: "undo-finalization", resourceType: "room", resourceId: roomId },
    async (audit) => {
    const host = await requireHostActor();
    Object.assign(audit, { actorType: "HOST" as const, actorId: host.userId });
    await enforceRateLimit({ scope: "undo-finalization", subject: `host:${host.userId}`, limit: 10, windowSeconds: 60 });
    if (formData.get("confirmShoppingChanges") !== "on") {
      throw new Error("Confirm that changing the menu may remove unneeded ingredients and reset purchase checks for larger quantities.");
    }
    await undoFinalization(roomId, host);
    }
  );
}

export async function castVoteAction(
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  return performMutation("Vote saved.", { action: "cast-vote" }, async (audit) => {
    const parsed = voteSchema.parse({
      planId: formData.get("planId"),
      value: formData.get("value"),
      reason: optionalValue(formData, "reason")
    });

    const guest = await requireGuestActor(await resourceRoomId("plan", parsed.planId));
    Object.assign(audit, {
      actorType: "GUEST" as const,
      actorId: guest.guestId,
      resourceType: "plan",
      resourceId: parsed.planId
    });
    await enforceRateLimit({ scope: "cast-vote", subject: `guest:${guest.guestId}`, limit: 60, windowSeconds: 60 });
    await castVote(parsed.planId, guest, parsed.value, parsed.reason);
  });
}

export async function finalizePlanAction(
  planId: string,
  _previousState: MutationState,
  _formData: FormData
): Promise<MutationState> {
  void _previousState;
  void _formData;
  return performMutation(
    "Plan finalized and shopping list generated.",
    { action: "finalize-plan", resourceType: "plan", resourceId: planId },
    async (audit) => {
    const host = await requireHostActor();
    Object.assign(audit, { actorType: "HOST" as const, actorId: host.userId });
    await enforceRateLimit({ scope: "finalize-plan", subject: `host:${host.userId}`, limit: 10, windowSeconds: 60 });
    await finalizePlan(planId, host);
    }
  );
}

export async function claimShoppingAction(
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  return performMutation("Assignment saved.", { action: "claim-shopping" }, async (audit) => {
    const parsed = claimShoppingSchema.parse({
      itemId: formData.get("itemId"),
      guestId: optionalValue(formData, "guestId")
    });
    const actors = await getRequestActors(await resourceRoomId("shopping-item", parsed.itemId));
    auditActors(audit, actors);
    Object.assign(audit, { resourceType: "shopping-item", resourceId: parsed.itemId });
    const subject = actorRateLimitSubject(actors) === "anonymous" ? await requestNetworkSubject() : actorRateLimitSubject(actors);
    await enforceRateLimit({ scope: "claim-shopping", subject, limit: 60, windowSeconds: 60 });
    await claimShoppingItem(parsed.itemId, actors, parsed.guestId);
  });
}

export async function toggleShoppingAction(
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  return performMutation("Purchased state saved.", { action: "toggle-shopping" }, async (audit) => {
    const itemId = formData.get("itemId");
    if (typeof itemId !== "string") {
      throw new Error("Missing shopping item.");
    }
    const actors = await getRequestActors(await resourceRoomId("shopping-item", itemId));
    auditActors(audit, actors);
    Object.assign(audit, { resourceType: "shopping-item", resourceId: itemId });
    const subject = actorRateLimitSubject(actors) === "anonymous" ? await requestNetworkSubject() : actorRateLimitSubject(actors);
    await enforceRateLimit({ scope: "toggle-shopping", subject, limit: 60, windowSeconds: 60 });
    await toggleShoppingItem(itemId, actors, formData.has("checked"));
  });
}

export async function assignPotluckContributionAction(
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  return performMutation("Dish contribution saved.", { action: "assign-potluck-contribution" }, async (audit) => {
    const parsed = contributionSchema.parse({
      menuPlanDishId: formData.get("menuPlanDishId"),
      guestId: optionalValue(formData, "guestId")
    });
    const actors = await getRequestActors(await resourceRoomId("menu-plan-dish", parsed.menuPlanDishId));
    auditActors(audit, actors);
    Object.assign(audit, { resourceType: "menu-plan-dish", resourceId: parsed.menuPlanDishId });
    const subject = actorRateLimitSubject(actors) === "anonymous" ? await requestNetworkSubject() : actorRateLimitSubject(actors);
    await enforceRateLimit({ scope: "assign-potluck-contribution", subject, limit: 60, windowSeconds: 60 });
    await assignPotluckContribution(parsed.menuPlanDishId, actors, parsed.guestId, formData.get("confirmShoppingReset") === "on");
  });
}

export async function setPotluckContributionReadyAction(
  _previousState: MutationState,
  formData: FormData
): Promise<MutationState> {
  return performMutation("Dish readiness saved.", { action: "potluck-contribution-ready" }, async (audit) => {
    const parsed = contributionSchema.parse({ menuPlanDishId: formData.get("menuPlanDishId") });
    const actors = await getRequestActors(await resourceRoomId("menu-plan-dish", parsed.menuPlanDishId));
    auditActors(audit, actors);
    Object.assign(audit, { resourceType: "menu-plan-dish", resourceId: parsed.menuPlanDishId });
    const subject = actorRateLimitSubject(actors) === "anonymous" ? await requestNetworkSubject() : actorRateLimitSubject(actors);
    await enforceRateLimit({ scope: "potluck-contribution-ready", subject, limit: 60, windowSeconds: 60 });
    await setPotluckContributionReady(parsed.menuPlanDishId, actors, formData.has("ready"));
  });
}

