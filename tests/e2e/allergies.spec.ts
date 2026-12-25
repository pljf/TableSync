import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { dishCatalog } from "../../src/lib/seed-data";
import { openOptionalCreationFields } from "./creation-fields";
import { signInAsHost } from "./host-auth";
import { expectNoAccessibilityViolations } from "./quality-helpers";

const marker = `TableSync E2E ${process.env.TABLESYNC_E2E_RUN_ID ?? "local"}`;

function allergy(page: Page, name: string) {
  return page.getByRole("group", { name: "Allergies", exact: true }).getByRole("checkbox", { name, exact: true });
}

test("keeps ticked and typed allergies out of menus and flags ones it cannot check", async ({ page }) => {
  test.setTimeout(90_000);
  await signInAsHost(page);
  await page.goto("/rooms/new", { waitUntil: "domcontentloaded" });
  const title = `Allergy dinner ${randomUUID()}`;
  await page.getByLabel("Title", { exact: true }).fill(title);
  await openOptionalCreationFields(page, "gathering");
  await page.getByLabel("Description", { exact: true }).fill(marker);
  await page.getByLabel("Name", { exact: true }).fill("Maya");
  await allergy(page, "Sesame").check();
  await page.getByLabel("Other allergies", { exact: true }).fill("peanutt");
  await page.getByRole("button", { name: "Create room", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible({ timeout: 20_000 });

  const note = page.getByRole("complementary", { name: "Allergies not checked", exact: true });
  await expect(note).toContainText("Not checked: peanutt.");
  await expectNoAccessibilityViolations(page, "room with an unchecked allergy");

  await page.getByRole("link", { name: "My preferences", exact: true }).click();
  await expect(note).toContainText("Not checked: peanutt.");
  await expect(allergy(page, "Sesame")).toBeChecked();
  await expect(page.getByLabel("Other allergies", { exact: true })).toHaveValue("peanutt");

  // "Peanut" has its own box, so it moves there after saving. "Lactose" stays as typed.
  await page.getByLabel("Other allergies", { exact: true }).fill("peanut, lactose");
  await page.getByRole("button", { name: "Save preferences", exact: true }).click();
  await expect(note).toHaveCount(0);
  await expect(allergy(page, "Peanuts")).toBeChecked();
  await expect(allergy(page, "Sesame")).toBeChecked();
  await expect(allergy(page, "Milk")).not.toBeChecked();
  await expect(page.getByLabel("Other allergies", { exact: true })).toHaveValue("lactose");
  await expectNoAccessibilityViolations(page, "saved allergies");

  await page.getByRole("link", { name: "View room overview", exact: true }).click();
  await page.getByRole("link", { name: "Open menu planning", exact: true }).click();
  await page.getByRole("button", { name: "Generate plans", exact: true }).click();
  await expect(page.locator("article.plan-card")).toHaveCount(3, { timeout: 20_000 });
  const names = await page.locator("article.plan-card .dish-list li > span").allTextContents();
  const served = names.map((name) => dishCatalog.find((dish) => dish.name === name));
  expect(served.length).toBeGreaterThan(0);
  for (const dish of served) {
    expect(dish, "Every proposed dish should come from the recipe catalog").toBeDefined();
    const tags = dish!.ingredients.flatMap(({ ingredient }) => ingredient.tags);
    for (const tag of ["dairy", "sesame", "peanut"]) expect(tags, dish!.name).not.toContain(tag);
  }
});
