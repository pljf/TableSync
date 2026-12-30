import { expect, test } from "@playwright/test";
import { openOptionalCreationFields } from "./creation-fields";
import { fillGuestPreferences } from "./guest-preferences";
import { signInAsHost } from "./host-auth";
import { captureResponsiveEvidence, expectNoAccessibilityViolations } from "./quality-helpers";
import { save } from "./save";

const origin = process.env.TABLESYNC_E2E_BASE_URL ?? "http://localhost:3000";
const marker = `TableSync E2E ${process.env.TABLESYNC_E2E_RUN_ID ?? "local"}`;

test("says whose need leaves no menu, and leads to a format that has one", async ({ browser, page }) => {
  test.setTimeout(90_000);
  await signInAsHost(page);
  await page.goto("/rooms/new", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Title", { exact: true }).fill("Friday with friends");
  await openOptionalCreationFields(page, "gathering");
  await page.getByLabel("Description", { exact: true }).fill(marker);
  await page.getByLabel("Event type").selectOption("HOTPOT");
  await page.getByLabel("Expected guests", { exact: true }).fill("2");
  await fillGuestPreferences(page, { name: "Meal creator", diet: "OMNIVORE" });
  await page.getByRole("button", { name: "Create room", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Friday with friends", exact: true })).toBeVisible();
  const roomId = new URL(page.url()).pathname.split("/").at(-1)!;
  const invitation = await page.getByLabel("Guest invite link").inputValue();

  const guestContext = await browser.newContext({ baseURL: origin });
  try {
    const guest = await guestContext.newPage();
    await guest.goto(invitation, { waitUntil: "domcontentloaded" });
    await fillGuestPreferences(guest, { name: "Cy", diet: "OMNIVORE", allergies: "rice" });
    await guest.getByRole("button", { name: "Join room", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Your preferences", exact: true })).toBeVisible();

    await page.goto(`/rooms/${roomId}/plans`);
    await save(page, () => page.getByRole("button", { name: "Generate plans", exact: true }).click());
    const report = page.getByRole("article", { name: "No safe plan is ready yet", exact: true });
    await expect(report.getByRole("listitem").first()).toHaveText("Cy's allergy to rice rules out every staple, and a Hotpot needs 1.");
    await expectNoAccessibilityViolations(page, "report that no menu fits");
    await captureResponsiveEvidence(page, "no-menu-reason");

    // Guests read the same reason without a name, and only the host can change the format.
    await guest.goto(`/rooms/${roomId}/plans`);
    const guestReport = guest.getByRole("article", { name: "No safe plan is ready yet", exact: true });
    await expect(guestReport.getByRole("listitem").first()).toHaveText("An allergy to rice rules out every staple, and a Hotpot needs 1.");
    await expect(guestReport).toContainText("Dinner · $");
    await expect(guestReport.getByRole("link")).toHaveCount(0);

    await report.getByRole("link", { name: /^Dinner · \$/ }).click();
    await expect(page.getByText("Save to change this gathering from Hotpot to Dinner.", { exact: false })).toBeVisible();
    await expect(page.getByLabel("Event type")).toHaveValue("DINNER");
    await page.getByRole("button", { name: "Save room details", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Friday with friends", exact: true })).toBeVisible();
    await page.goto(`/rooms/${roomId}/plans`);
    await save(page, () => page.getByRole("button", { name: "Generate plans", exact: true }).click());
    await expect(page.locator("article.plan-card")).toHaveCount(3);
  } finally {
    await guestContext.close();
  }
});
