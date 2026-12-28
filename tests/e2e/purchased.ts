import { expect, type Locator } from "@playwright/test";

/**
 * Ticks or clears a "Purchased" box, which saves as soon as it changes.
 * check() and uncheck() look at the box once, right after the click. WebKit can
 * still be handling that click, so wait for the box to change instead.
 */
export async function setPurchased(box: Locator, purchased: boolean) {
  await expect(box).toBeChecked({ checked: !purchased });
  await box.click();
  await expect(box).toBeChecked({ checked: purchased });
}
