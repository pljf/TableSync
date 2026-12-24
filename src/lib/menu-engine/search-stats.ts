/**
 * What one menu search did. It exists for measurement only and never affects
 * which plans are returned.
 */
export type MenuSearchStats = {
  /**
   * Complete menus the search built and examined: one full choice of dishes in
   * the shape the meal format asks for, before the guest-coverage and budget checks.
   */
  combinationsChecked: number;
};

export function createSearchStats(): MenuSearchStats {
  return { combinationsChecked: 0 };
}
