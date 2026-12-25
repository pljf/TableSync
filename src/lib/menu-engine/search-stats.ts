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
  /**
   * Partly built menus the search dropped early, by the reason they could not
   * matter: over the budget, unable to cover every guest, or ("score") unable to
   * rank high enough to be one of the plans shown.
   */
  branchesCut: { budget: number; coverage: number; score: number };
};

export function createSearchStats(): MenuSearchStats {
  return { combinationsChecked: 0, branchesCut: { budget: 0, coverage: 0, score: 0 } };
}
