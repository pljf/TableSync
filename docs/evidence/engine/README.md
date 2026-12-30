# Menu engine measurements

Results written by `npm run measure`. Each file is one run.

| File | What was measured | Commit measured |
| --- | --- | --- |
| [`baseline.json`](baseline.json) | The original engine, which builds every possible menu, filters, and ranks by an average of hand-weighted dish scores | `defc64a` |
| [`branch-and-bound.json`](branch-and-bound.json) | The first branch-and-bound search and the original engine, with the same (original) ranking, on the same rooms in the same run | `8939693` |
| [`fair-ranking.json`](fair-ranking.json) | Ranking by the least satisfied guest: the app's branch and bound, the same ranking found by trying everything, and the original engine, on the same rooms in the same run | `fc15204` |
| [`different-meals.json`](different-meals.json) | The second and third menu as different meals, and a search that leaves out choices another one can replace: the same three engines, on the same rooms | `8c14118` |
| [`larger-catalog.json`](larger-catalog.json) | The app as it is now, with 74 dishes instead of 66: the same three engines, on the same rooms | `a7d9ec4` |

The original engine is kept unchanged in `tests/reference/exhaustive-menu-plans.ts`. Inside one file, all engines allow exactly the same menus: allergies, diets, guest coverage, format structure and budget are hard rules everywhere. They differ in how they search, in how they rank, and in which three menus they offer.

## The five files, in order

1. **`baseline.json`** is the starting point: one engine, trying everything.
2. **`branch-and-bound.json`** changes the search and keeps the ranking. Both engines returned identical answers in all 2,100 rooms, so its numbers are about speed only. The search it measured lived in `src/lib/menu-engine/plan-search.ts`; that file was replaced when the ranking changed, so this result can only be reproduced at its commit.
3. **`fair-ranking.json`** changes the ranking. It holds two comparisons:
   - `comparison.search`: the app's branch and bound against trying everything, both with the new ranking. Answers are identical in all 2,100 rooms.
   - `comparison.ranking`: the app's engine against the original engine. The answers differ on purpose; the numbers say what the first plan of each room gained or lost.

4. **`different-meals.json`** changes which menus are offered second and third, and how the search works. The first menu of every room is the same as in `fair-ranking.json`, so its `comparison.ranking` is identical. The new part is `results.variety`, which says how different the three menus are from each other. Trying everything uses the same new rule, written separately in `tests/reference/choose-offers.ts`, and gives identical answers in all 2,100 rooms.
5. **`larger-catalog.json`** measures the app again after four changes:
   - Eight dishes were added, so that no diet, spice limit or listed allergy can leave a group without a menu. Two starters that no menu could use are now served at a buffet. 1,734 rooms get a menu instead of 1,581, and the possible menus grew, most of all at a Hotpot (from 18 to 1,620).
   - A vegan guest only gets dishes that are marked as vegan.
   - The second and third menu now count how often a dish was already offered, not only whether it was.
   - Every dish is checked against every guest once per call instead of up to three times. That changes no answer, only the time.

   The app's search and trying everything again give identical answers in all 2,100 rooms.

`baseline.json` and the other files were measured on different rules. Between them, the allergy matching was corrected, which changed which dishes count as safe for a guest. For Dinner the original engine's reproducible results therefore differ from `baseline.json` (for example 2,666,634 menus checked instead of 3,094,581). For the other six formats they are identical. An earlier run of `branch-and-bound.json`, at commit `4ce11b8` before the correction, matched `baseline.json` in all seven formats.

The original engine's reproducible results are identical in `branch-and-bound.json`, `fair-ranking.json` and `different-meals.json`: the same code on the same rooms gives the same fingerprints.

To compare engines, use numbers from inside one file, where all engines ran on the same code in the same run.

## The ranking measured in `fair-ranking.json`

Each guest rates each dish on the scale in `meta.satisfactionScale`: cannot eat 0, dislikes 2, fine 4, likes 6, minus 1 when the spicy part must be served separately. A guest's points for a menu are the rating of their best dish in each course of the format, added up; a course with nothing for them, or a course that is not served, gives 0. Menus are compared by, in order:

1. the points of the least satisfied guest;
2. the points of all guests together;
3. table appeal: over every dish and every guest, +2 for a like, -2 for a dislike, -4 for a dish the guest cannot eat, -1 for a spice change;
4. the lower estimated cost.

A complete tie goes to the menu the search meets first, in an order fixed by the dishes and the guests. The code is in `src/lib/menu-engine/guest-satisfaction.ts`, `plan-ranking.ts` and `menu-search.ts`. Since `different-meals.json`, the number of dishes that were already offered is compared before the cost for the second and third menu (since `larger-catalog.json`: how often they were offered), and `menu-difference.ts` says how different they have to be.

## How to read a file

- **The workload is made up.** Rooms, guests and the larger catalogs come from a fixed seed (`meta.settings.baseSeed`). The numbers that shape them are copied into `meta.workloadProfile` and `meta.catalogVariation`. They describe this test workload, not real usage.
- **`results` can be reproduced.** For the same commit, seed and settings they are identical on every machine.
- **`timing` cannot.** It depends on the machine named in `meta.machine`. Engines measured in the same file ran in the same process and took turns room by room, so their timings can be compared with each other. Timings from two different files should not be compared.
- **`outputDigest`** is a fingerprint of every answer for one format. Two engines with the same value returned exactly the same plans and no-solution reports; the search comparison states this as `identicalAnswers`.
- **`combinationsChecked`** is the number of complete menus an engine examined. **`branchesCutPerRoom`** is how many partly built menus a branch-and-bound engine dropped early, by reason: `budget`, `coverage`, `score` (it could not rank high enough), or, since `different-meals.json`, `similar` (too much like a menu already offered). The app looks for its three menus one after the other, and all counts add up all of its searches.
- **`variety`** (since `different-meals.json`) is about the rooms that get three menus. `threeSetsOfMains` counts the rooms whose menus have three different sets of main dishes, `sameMainsEveryTime` those with the same mains in all three, `noMainTwice` those in which no main is in more than one menu, and `threeDrinks` those with three different drinks. `dishes` is the mean number of different dishes the three menus hold together. At a Hotpot the broth and the proteins count as mains.
- **Satisfaction and budget use** describe the first (top-ranked) plan of each room that got a plan. There are two satisfaction measures, both from 0 to 100:
  - `lowestCourseSatisfaction` and `averageCourseSatisfaction` count each guest's best dish in every course. This is what plans are ranked by since `fair-ranking.json`; the two files before it do not have them.
  - `lowestGuestSatisfaction` and `averageGuestSatisfaction` count every dish for every guest, the whole table. A dish a guest cannot eat lowers their number even when the same course has something they like. All files have them.
- **`comparison.ranking`** (since `fair-ranking.json`) compares the first plan of each room under the original and the new ranking, for the rooms where both returned a plan. `samePlanFound` says whether every room got a plan from both engines or from neither. `leastSatisfiedGuest` gives the mean before and after and counts the rooms where that guest is better, equally or worse off. `wholeTable` gives the same before and after on the whole-table measure.
- **`catalogGrowth`** repeats a few rooms on catalogs several times the real size, each size in its own process with a time and memory limit. `possibleMenus` is computed by formula from the catalog. An engine that tries everything is not run on a size above the work limit in `meta.settings.growth`; a size that did not finish says why. Since `fair-ranking.json` the original engine is not part of this section.

`baseline.json` was written before the script could measure more than one engine. It holds one engine, with `formats` and `catalogGrowth` at the top level. Files with `meta.schema` 2 or 3 hold each engine under `engines`. Schema 2 has one comparison under `comparison`; schema 3 has `comparison.search` and `comparison.ranking`.

## Reproduce

```bash
npm run measure -- --out docs/evidence/engine/<name>.json --label <name>
```

Run it on a clean working tree so `meta.commit` names the code that was measured. The full run takes about ten minutes; `--help` lists ways to make it shorter.
