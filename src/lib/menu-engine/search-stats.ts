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
   * matter: over the budget, unable to cover every guest, ("score") unable to
   * rank higher than the best menu found so far, or ("similar") too much like a
   * menu that is already offered.
   */
  branchesCut: { budget: number; coverage: number; score: number; similar: number };
};

export function createSearchStats(): MenuSearchStats {
  return { combinationsChecked: 0, branchesCut: { budget: 0, coverage: 0, score: 0, similar: 0 } };
}
