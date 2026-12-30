import { expect, test, type Page } from "@playwright/test";
import { openOptionalCreationFields } from "./creation-fields";
import { captureResponsiveEvidence, expectNoAccessibilityViolations } from "./quality-helpers";
import { signInAsHost } from "./host-auth";
import { fillGuestPreferences } from "./guest-preferences";

const origin = process.env.TABLESYNC_E2E_BASE_URL ?? "http://localhost:3000";
const marker = `TableSync E2E ${process.env.TABLESYNC_E2E_RUN_ID ?? "local"}`;

/** Saves something and waits until the page shows the saved state. */
async function save(page: Page, click: () => Promise<void>) {
  const before = new URL(page.url()).searchParams.get("updated");
  await click();
  await expect.poll(() => new URL(page.url()).searchParams.get("updated"), { timeout: 20_000 }).not.toBe(before);
  await expect(page.locator('form[data-state="pending"]')).toHaveCount(0);
}

const openCards = (page: Page) => page.locator('section[aria-label="Generated menu plans"] article.plan-card');
const titles = (page: Page) => openCards(page).locator("h3").allTextContents();

test("finds three new menus after the votes and keeps the earlier ones with their reasons", async ({ browser, page }) => {
  test.setTimeout(120_000);
  await signInAsHost(page);
  await page.goto("/rooms/new", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Title", { exact: true }).fill("Second round");
  await openOptionalCreationFields(page, "gathering");
  await page.getByLabel("Description", { exact: true }).fill(marker);
  await page.getByLabel("Expected guests", { exact: true }).fill("2");
  await fillGuestPreferences(page, { name: "Meal creator", diet: "OMNIVORE" });
  await page.getByRole("button", { name: "Create room", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Second round", exact: true })).toBeVisible();
  const roomId = new URL(page.url()).pathname.split("/").at(-1)!;
  const invitation = await page.getByLabel("Guest invite link").inputValue();

  const guestContext = await browser.newContext({ baseURL: origin });
  try {
    const guest = await guestContext.newPage();
    await guest.goto(invitation, { waitUntil: "domcontentloaded" });
    await fillGuestPreferences(guest, { name: "Picky guest", diet: "OMNIVORE" });
    await guest.getByRole("button", { name: "Join room", exact: true }).click();
    await expect(guest.getByRole("heading", { name: "Your preferences", exact: true })).toBeVisible();

    await page.goto(`/rooms/${roomId}/plans`);
    await save(page, () => page.getByRole("button", { name: "Generate plans", exact: true }).click());
    await expect(page.getByRole("heading", { name: "Voting is open", exact: true })).toBeVisible();
    await expect(openCards(page)).toHaveCount(3);
    const firstRound = await titles(page);

    // The guest vetoes the first menu and accepts the other two, so the first menu's own main dish is the problem.
    await guest.goto(`/rooms/${roomId}/plans`);
    await expect(guest.getByRole("button", { name: "Find three new menus", exact: true })).toHaveCount(0);
    await openCards(guest).nth(0).getByLabel("Veto reason", { exact: true }).fill("Too heavy for a Monday");
    await save(guest, () => openCards(guest).nth(0).getByRole("button", { name: "Veto", exact: true }).click());
    await save(guest, () => openCards(guest).nth(1).getByRole("button", { name: "Neutral", exact: true }).click());
    await save(guest, () => openCards(guest).nth(2).getByRole("button", { name: "Like", exact: true }).click());

    await expect(openCards(page).nth(0).locator(".metric-grid")).toContainText("1 veto", { timeout: 25_000 });
    await save(page, () => page.getByRole("button", { name: "Find three new menus", exact: true }).click());
    await expect(page.getByRole("heading", { name: "New menus to vote on", exact: true })).toBeVisible();
    await expect(openCards(page)).toHaveCount(3);
    const secondRound = await titles(page);
    expect(new Set([...firstRound, ...secondRound]).size).toBe(6);
    const vetoedMain = firstRound[0].replace(/^Dinner: /, "").split(" + ")[0];
    for (const title of secondRound) expect(title).not.toContain(vetoedMain);

    // The earlier menus are folded away, not gone.
    const earlier = page.locator("details.menu-alternatives");
    await expect(earlier.locator("summary")).toHaveText("Earlier menus (3)");
    await expect(earlier).not.toHaveAttribute("open", "");
    await expect(page.locator("article.plan-card:visible")).toHaveCount(3);
    await expectNoAccessibilityViolations(page, "second round of menus");
    await captureResponsiveEvidence(page, "second-round");
    await earlier.locator("summary").click();
    await expect(earlier.locator("article.plan-card")).toHaveCount(3);
    await expect(earlier.getByText("Not selected", { exact: true })).toHaveCount(3);
    await expect(earlier.getByRole("region", { name: "Veto explanations" })).toContainText("Too heavy for a Monday");
    await expect(earlier.getByRole("button", { name: "Finalize plan", exact: true })).toHaveCount(3);

    // The guest's open page brings the new menus by itself, and they can be voted on.
    await expect(guest.getByRole("heading", { name: "New menus to vote on", exact: true })).toBeVisible({ timeout: 25_000 });
    await expect(guest.getByText("The host asked for new menus after the votes.", { exact: false })).toBeVisible();
    expect(await titles(guest)).toEqual(secondRound);
    await save(guest, () => openCards(guest).nth(0).getByRole("button", { name: "Like", exact: true }).click());

    await earlier.locator("summary").click();
    await expect(openCards(page).nth(0).locator(".metric-grid")).toContainText("1 like", { timeout: 25_000 });
    await save(page, () => openCards(page).nth(0).getByRole("button", { name: "Finalize plan", exact: true }).click());
    await expect(page.getByRole("heading", { name: "Your selected menu", exact: true })).toBeVisible();
    await expect(page.locator("details.menu-alternatives summary")).toHaveText("Other menu options (5)");
    await expect(page.locator("article.plan-card:visible h3")).toHaveText(secondRound[0]);
  } finally {
    await guestContext.close();
  }
});
