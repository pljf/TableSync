import { expect, test, type Page } from "@playwright/test";
import { captureResponsiveEvidence, expectNoAccessibilityViolations } from "./quality-helpers";

const menus = (page: Page) => page.locator("article.menu-candidate");
const titles = (page: Page) => menus(page).locator("h3").allTextContents();
const notice = (page: Page) => page.locator(".workspace-notice");

test("the example works its menus out again when somebody's needs or the budget change", async ({ page }) => {
  await page.goto("/preview?tab=menu", { waitUntil: "domcontentloaded" });
  await expect(menus(page)).toHaveCount(3);
  const atFirst = await titles(page);
  await expect(page.locator(".search-work")).toContainText(/make [\d,]+ different Dinner menus/);

  await page.getByRole("link", { name: /^People\b/ }).click();
  await page.getByRole("button", { name: "Change what Alex needs", exact: true }).click();
  const needs = page.getByRole("form", { name: "What Alex needs", exact: true });
  await expect(needs.getByRole("combobox", { name: "Diet type", exact: true })).toHaveValue("VEGETARIAN");
  await needs.getByRole("combobox", { name: "Diet type", exact: true }).selectOption("VEGAN");
  await needs.getByRole("checkbox", { name: "Soy", exact: true }).check();
  await expectNoAccessibilityViolations(page, "needs of an example guest");
  await needs.getByRole("button", { name: "Save and find menus", exact: true }).click();
  await expect(notice(page)).toContainText(/Alex’s needs are saved\. .*new\./);
  const alex = page.getByRole("listitem").filter({ hasText: "Alex" });
  await expect(alex.getByText("Vegan", { exact: true })).toBeVisible();
  await expect(alex.getByText("No soy", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Menu", exact: true }).click();
  expect(await titles(page)).not.toEqual(atFirst);
  for (const dish of await menus(page).locator(".candidate-content > ul").allTextContents()) expect(dish.toLowerCase()).not.toContain("tofu");

  await page.getByRole("slider", { name: /^Group budget/ }).fill("30");
  await expect(page.getByText("There are menus for this group, but none within the budget.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Start over", exact: true }).click();
  await expect(menus(page)).toHaveCount(3);
  expect(await titles(page)).toEqual(atFirst);
});

test("the example says why no menu fits and switches to a format that has one", async ({ page }) => {
  await page.goto("/preview?tab=menu", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "A Hotpot, but Morgan can’t eat rice", exact: true }).click();
  await expect(page.getByText("Morgan's allergy to rice rules out every staple, and a Hotpot needs 1.", { exact: true })).toBeVisible();
  await expect(menus(page)).toHaveCount(0);
  await expectNoAccessibilityViolations(page, "example without a menu");
  await captureResponsiveEvidence(page, "example-no-menu");
  await page.getByRole("button", { name: /^Picnic · \$/ }).click();
  await expect(menus(page)).toHaveCount(3);
  await expect(page.getByRole("combobox", { name: "What are we having?", exact: true })).toHaveValue("PICNIC");
});

test("the example learns from a veto and splits the shopping for the chosen menu", async ({ page }) => {
  await page.goto("/preview?tab=menu", { waitUntil: "domcontentloaded" });
  const atFirst = await titles(page);
  await menus(page).nth(0).getByRole("button", { name: "Veto", exact: true }).click();
  await menus(page).nth(0).getByLabel("What doesn’t work for you?", { exact: true }).fill("Too heavy for a Monday");
  await menus(page).nth(0).getByRole("button", { name: "Save reason", exact: true }).click();
  await expect(menus(page).nth(0).getByRole("button", { name: "Choose this menu", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Find three new menus", exact: true }).click();
  await expect(page.getByText("Earlier menus (3)", { exact: true })).toBeVisible();
  const next = await titles(page);
  expect(new Set([...atFirst, ...next]).size).toBe(6);
  await expectNoAccessibilityViolations(page, "example menus");
  await captureResponsiveEvidence(page, "example-menus");

  await menus(page).nth(1).getByRole("button", { name: "Choose this menu", exact: true }).click();
  await expect(menus(page).nth(1).getByText("Your selected menu", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Share the shopping", exact: true }).click();
  // Everybody who offered to help gets a share, and nobody more than they want to spend.
  const shares = page.locator(".shopping-shares li");
  await expect(shares).toHaveCount(4);
  for (const text of await shares.locator("span").allTextContents()) {
    const [share, limit] = text.match(/[\d.]+/g)!.map(Number);
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThanOrEqual(limit);
  }
  await expect(page.getByText(/^\d+ items left · 0 still need a shopper$/)).toBeVisible();
});
