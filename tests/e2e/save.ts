import { expect, type Page } from "@playwright/test";

type SubmitWindow = Window & { lastSubmittedForm?: EventTarget | null };

/**
 * Does something that saves, and waits until the page shows the saved state.
 *
 * After a save the app writes a marker into the address. A form that disappears
 * with its own save, such as "Generate plans", may be gone before it can do
 * that, so the form leaving the page counts as well.
 */
export async function save(page: Page, submit: () => Promise<void>): Promise<void> {
  const before = new URL(page.url()).searchParams.get("updated");
  await page.evaluate(() => {
    const target = window as SubmitWindow;
    target.lastSubmittedForm = null;
    window.addEventListener("submit", (event) => { target.lastSubmittedForm = event.target; }, { capture: true, once: true });
  });
  await submit();
  await expect
    .poll(async () => {
      if (new URL(page.url()).searchParams.get("updated") !== before) return true;
      return page.evaluate(() => {
        const form = (window as SubmitWindow).lastSubmittedForm;
        return form instanceof Node && !form.isConnected;
      });
    }, { timeout: 20_000 })
    .toBe(true);
  await expect(page.locator('form[data-state="pending"]')).toHaveCount(0);
}
