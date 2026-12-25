# Shopping split measurements

Results written by `npm run measure:shopping`. Each file is one run.

| File | What was measured | Commit measured |
| --- | --- | --- |
| [`fair-split.json`](fair-split.json) | The greedy pass the app used before, the app's fair split, and the exact best split on small lists, on the same shopping lists in the same run | `22fd8ac` |

## What is compared

The shopping split decides who buys which grocery item. Three methods answer that for the same lists:

- **greedy**: the split the app used before, kept unchanged in `tests/reference/shopping-greedy.ts`. The most expensive item goes first, to whoever pays the least so far, with one retry.
- **fair split**: the app's split, `src/lib/shopping-engine/assign-items.ts`. It builds four simple splits and improves each one step by step.
- **exact**: the best possible split, `tests/reference/shopping-exact.ts`. It is dynamic programming over sets of items, about 3^n steps per volunteer for n items, so it only runs on lists of at most 16 priced items. The app never uses it.

All three keep the same rules: only guests who can bring groceries get items, nobody who gets an item ends above their limit, an item without a usable cost stays unassigned, and claimed Potluck dishes count toward what a guest pays. All three are judged by the same goal, in this order:

1. the most items placed;
2. then the most cents placed;
3. then the smallest **fairness gap**.

Fair means equal dollars per volunteer, within each volunteer's limit. A volunteer's fair share is the equal amount, but never above their limit and never below what their claimed Potluck dishes already cost; what a limit leaves over is shared equally by the others. The fairness gap of a list is the root mean square, in cents, of what each volunteer pays minus their fair share. 0 is perfectly fair. Whole items often make 0 impossible, which is why the exact answer has a gap too.

## The workload is made up

The lists come from the 2,100 seeded rooms of the menu measurements (300 per meal format, seed `20261224`). The app's menu engine picks each room's plans, and the app's list builder turns the first plan into a priced shopping list. 519 rooms have no plan, 22 have nobody who can bring groceries, and in 5 Potluck rooms every dish is claimed, so 1,554 rooms become a list: 19,107 priced items worth $106,115.83, with 1 to 20 items and 1 to 10 volunteers per list.

Two workloads use the same 1,554 lists:

- **Guests as generated.** Half of the generated guests gave no limit. In 1,379 lists at least one volunteer has none, so every item can be placed and mostly fairness is at stake.
- **Every volunteer limited.** A guest who gave no limit gets one, drawn like the others' ($10 to $60 in steps of $5). Now the limits decide how much can be placed at all.

In Potluck rooms each dish is claimed with probability 0.5 by a guest picked at random. These numbers are choices that make the workload exercise every rule. They are not statistics about real people.

## Results

All formats together. The file has the same numbers for each meal format.

| | As generated: greedy | As generated: fair split | Every volunteer limited: greedy | Every volunteer limited: fair split |
| --- | --- | --- | --- | --- |
| Items placed | 18,830 (98.55%) | 18,963 (99.25%) | 18,276 (95.65%) | 18,714 (97.94%) |
| Cents placed | $105,314.81 (99.25%) | $105,326.42 (99.26%) | $103,475.88 (97.51%) | $103,530.90 (97.56%) |
| Lists with everything placed | 1,509 | 1,509 | 1,391 | 1,392 |
| Fairness gap, mean per list | $0.87 | $0.60 | $0.90 | $0.59 |
| Time per list, median | 0.008 ms | 0.293 ms | 0.007 ms | 0.294 ms |

**Fair split against greedy, list by list.** Each list is counted once, under the first level of the goal on which the fair split is better.

| | As generated | Every volunteer limited |
| --- | --- | --- |
| More items placed | 41 | 142 |
| Same items, more cents | 0 | 4 |
| Only fairer | 1,228 | 1,184 |
| The same | 285 | 224 |
| Worse | 0 | 0 |
| Fairness gap where both place the same items and cents | $0.89 → $0.62 (1,513 lists) | $0.93 → $0.62 (1,408 lists) |

**Against the exact answer**, on the 1,516 lists with at most 16 priced items. "Equal" means as good as the best possible split on all three levels of the goal.

| | As generated: greedy | As generated: fair split | Every volunteer limited: greedy | Every volunteer limited: fair split |
| --- | --- | --- | --- | --- |
| Equal to the exact answer | 269 (17.74%) | 1,291 (85.16%) | 210 (13.85%) | 1,292 (85.22%) |
| Fewer items | 39 | 0 | 136 | 1 |
| Same items, fewer cents | 0 | 0 | 4 | 14 |
| Only less fair | 1,208 | 225 | 1,166 | 209 |
| Extra gap when only less fair, median / largest | $0.23 / $2.43 | $0.03 / $0.42 | $0.25 / $3.64 | $0.03 / $0.67 |

Where all three place the same items and cents, the mean fairness gap is $0.89 for greedy, $0.62 for the fair split and $0.61 for the exact answer (as generated, 1,477 lists), and $0.93, $0.62 and $0.61 (every volunteer limited, 1,376 lists).

The exact solver took 2.8 ms per list at the median and 381 ms on the slowest list (as generated), and 4.7 ms and 904 ms (every volunteer limited).

## What the numbers do and do not show

- The fair split was never worse than greedy on any of the 3,108 measured lists (1,554 in each workload). That is by construction: greedy's two tries are among its starting points and every later step must improve the goal.
- It is not exact. It equals the best possible split on about 85 lists in 100. Where it is only less fair, it is 3 cents further from the fair shares at the median and 67 cents at most. With every volunteer limited it places one item fewer than possible on 1 list and fewer cents on 14 lists.
- With guests as generated, greedy already places almost everything, because most lists have a volunteer without a limit. The gain there is fairness: $0.89 to $0.62 from the fair shares, where $0.61 is the best that whole items allow.
- The goal puts items before cents. With every volunteer limited the fair split places 438 more items and $55.02 more in total, but for Potluck, Brunch and Other it places more items and slightly fewer cents than greedy. Potluck shows the same with guests as generated.
- 38 lists have more than 16 priced items. They are measured for greedy and the fair split, and have no exact answer to compare with.
- At the median the fair split takes about 0.3 ms per list where greedy takes under 0.01 ms. Timings are from one run on a shared 2-core machine.
- A second run of the same code gave exactly the same `results`. So did a run at `e484b42`, before the last code change (payments added up in one fixed order): that change only matters for amounts that are not whole cents, and the app only uses whole cents.

## How to read a file

- **`results` can be reproduced.** For the same commit, seed and settings they are identical on every machine.
- **`timing` cannot.** It depends on the machine named in `meta.machine`. The methods ran in the same process on the same lists. Greedy and the fair split took turns going first and were timed five times per list (the median is kept); the exact solver was timed once.
- **`workloads`** holds the two workloads. Each has `all` (every format together) and `formats` (one entry per meal format), with the same fields.
- **`rooms`** says how many seeded rooms became a list and why the others did not.
- **`greedy`** and **`fairSplit`** give the totals placed and the fairness gap per list. **`outputDigest`** is one fingerprint of every split a method returned; equal digests in two files mean exactly the same splits.
- **`fairSplitAgainstGreedy`** counts the lists as in the second table. `whereBothPlaceTheSame` gives the fairness gaps for the lists where both placed the same items and cents, the only lists where the two gaps can be compared directly.
- **`fairSplitSearch`** counts the work of the fair split per list, summed over its four starting points: rounds of improvement, searches for the closest set of costs, and which starting point led to the answer. No list reached the limit of 1,000 rounds.
- **`againstExact`** covers only the lists of at most `itemLimit` priced items. `whereAllThreePlaceTheSame` puts the three fairness gaps side by side.
- **`meta.workloadProfile`** and **`meta.shoppingWorkloadProfile`** hold every number that shapes the made-up rooms, guests, limits and claimed dishes.

The script checks every split against the rules of the shopping split, requires the same answer on every timed run, and stops with an error if anything beats the exact solver.

## Reproduce

```bash
npm run measure:shopping -- --out docs/evidence/shopping/<name>.json --label <name>
```

Run it on a clean working tree so `meta.commit` names the code that was measured. The full run takes about a minute and a half; `--help` lists ways to make it shorter.
