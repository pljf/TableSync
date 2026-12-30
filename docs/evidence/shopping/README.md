# Shopping split measurements

Results written by `npm run measure:shopping`. Each file is one run.

| File | What was measured | Commit measured |
| --- | --- | --- |
| [`fair-split.json`](fair-split.json) | The greedy pass the app used before, the app's fair split, and the exact best split on small lists, on the same shopping lists in the same run | `22fd8ac` |
| [`larger-catalog.json`](larger-catalog.json) | The same three methods on the shopping lists of the app as it is now, with 74 dishes instead of 66 | `3408d58` |

The shopping code did not change between the two files. Only the lists did, because the menus are different. All numbers below are from `larger-catalog.json`.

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

The lists come from the 2,100 seeded rooms of the menu measurements (300 per meal format, seed `20261224`). The app's menu engine picks each room's plans, and the app's list builder turns the first plan into a priced shopping list. 366 rooms have no plan, 24 have nobody who can bring groceries, and in 5 Potluck rooms every dish is claimed, so 1,705 rooms become a list: 21,931 priced items worth $117,654.20, with 1 to 20 items and 1 to 10 volunteers per list.

Two workloads use the same 1,705 lists:

- **Guests as generated.** Half of the generated guests gave no limit. In 1,520 lists at least one volunteer has none, so every item can be placed and mostly fairness is at stake.
- **Every volunteer limited.** A guest who gave no limit gets one, drawn like the others' ($10 to $60 in steps of $5). Now the limits decide how much can be placed at all.

In Potluck rooms each dish is claimed with probability 0.5 by a guest picked at random. These numbers are choices that make the workload exercise every rule. They are not statistics about real people.

## Results

All formats together. The file has the same numbers for each meal format.

| | As generated: greedy | As generated: fair split | Every volunteer limited: greedy | Every volunteer limited: fair split |
| --- | --- | --- | --- | --- |
| Items placed | 21,598 (98.48%) | 21,767 (99.25%) | 20,986 (95.69%) | 21,518 (98.12%) |
| Cents placed | $116,790.45 (99.27%) | $116,793.43 (99.27%) | $115,032.86 (97.77%) | $115,053.40 (97.79%) |
| Lists with everything placed | 1,657 | 1,657 | 1,542 | 1,545 |
| Fairness gap, mean per list | $0.80 | $0.56 | $0.83 | $0.54 |
| Time per list, median | 0.010 ms | 0.481 ms | 0.010 ms | 0.490 ms |

**Fair split against greedy, list by list.** Each list is counted once, under the first level of the goal on which the fair split is better.

| | As generated | Every volunteer limited |
| --- | --- | --- |
| More items placed | 44 | 144 |
| Same items, more cents | 0 | 3 |
| Only fairer | 1,391 | 1,348 |
| The same | 270 | 210 |
| Worse | 0 | 0 |
| Fairness gap where both place the same items and cents | $0.82 → $0.57 (1,661 lists) | $0.87 → $0.58 (1,558 lists) |

**Against the exact answer**, on the 1,520 lists with at most 16 priced items. "Equal" means as good as the best possible split on all three levels of the goal.

| | As generated: greedy | As generated: fair split | Every volunteer limited: greedy | Every volunteer limited: fair split |
| --- | --- | --- | --- | --- |
| Equal to the exact answer | 251 (16.51%) | 1,280 (84.21%) | 193 (12.70%) | 1,294 (85.13%) |
| Fewer items | 37 | 0 | 118 | 0 |
| Same items, fewer cents | 0 | 0 | 3 | 10 |
| Only less fair | 1,232 | 240 | 1,206 | 216 |
| Extra gap when only less fair, median / largest | $0.22 / $3.00 | $0.02 / $0.69 | $0.24 / $3.01 | $0.03 / $0.67 |

Where all three place the same items and cents, the mean fairness gap is $0.86 for greedy, $0.61 for the fair split and $0.60 for the exact answer (as generated, 1,483 lists), and $0.90, $0.61 and $0.60 (every volunteer limited, 1,399 lists).

The exact solver took 4.4 ms per list at the median and 618 ms on the slowest list (as generated), and 7.0 ms and 1,361 ms (every volunteer limited).

## What the numbers do and do not show

- The fair split was never worse than greedy on any of the 3,410 measured lists (1,705 in each workload). That is by construction: greedy's two tries are among its starting points and every later step must improve the goal.
- It is not exact. It equals the best possible split on 84 to 85 lists in 100. Where it is only less fair, it is 2 to 3 cents further from the fair shares at the median and 69 cents at most. With every volunteer limited it places fewer cents than possible on 10 lists, and as many items as possible on every list.
- With guests as generated, greedy already places almost everything, because most lists have a volunteer without a limit. The gain there is fairness: $0.86 to $0.61 from the fair shares, where $0.60 is the best that whole items allow.
- The goal puts items before cents. With every volunteer limited the fair split places 532 more items and $20.54 more in total, but for Potluck, Brunch and Other it places more items and slightly fewer cents than greedy. With guests as generated, Hotpot, Potluck and Other show the same.
- 185 lists have more than 16 priced items. They are measured for greedy and the fair split, and have no exact answer to compare with.
- At the median the fair split takes about 0.5 ms per list where greedy takes 0.01 ms. Timings are from one run on a shared 2-core machine.
- A second run of `fair-split.json` gave exactly the same `results`. So did a run at `e484b42`, before the last code change (payments added up in one fixed order): that change only matters for amounts that are not whole cents, and the app only uses whole cents.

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
