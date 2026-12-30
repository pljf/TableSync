# Algorithms in TableSync

TableSync solves two optimization problems for a group that plans a meal together: choosing a menu that works for every guest, and dividing the shopping fairly. This document states both problems, explains the algorithms the app uses for them, and reports what was measured.

Every measured number below comes from a result file saved in [`docs/evidence/`](evidence/), measured at the commit named with it. The test rooms are made up from a fixed seed; they are not real usage. [Section 6](#6-how-it-was-measured) says how the numbers were produced, and [section 8](#8-limits) says what they do not show.

## At a glance

| Part | Before | Now | Measured |
| --- | --- | --- | --- |
| Menu search | Builds every possible menu | Branch and bound on each slot's Pareto front | The same plans in all 2,100 test rooms, with 146.8× fewer complete menus built |
| Menu ranking | Average of hand-weighted dish scores | The least satisfied guest first | That guest is better off in 252 rooms, equally well off in 1,329 and worse off in none |
| The three options | Often one meal in three variations | Three different meals | Three different sets of main dishes in 94.5% of the rooms with three options, 21.0% before |
| After a veto | The same three menus again | New menus that learn from the votes | With made-up votes, 84.4% of the groups get a menu nobody vetoes within two rounds, 72.6% before |
| Shopping split | Greedy pass with one retry | Improvement steps with exact sub-searches | Equal to the best possible split on about 85% of small lists, and never worse than greedy |

## 1. The menu problem

**Input.** A catalog of dishes (74 in the app), a meal format, the guests who joined the room, and an optional budget. Each guest gives a diet, allergies, likes, dislikes and a spice tolerance.

**A menu.** A format is a list of slots. Each slot takes a set number of dishes from its own pool, and a menu is one choice for every slot.

| Format | Slots |
| --- | --- |
| Dinner | 1–2 mains, 2 sides, a drink, a dessert or none |
| Hotpot | 1 broth, 2 proteins, 2 vegetables, 1 staple, 2 sauces, a drink |
| Potluck | 2 shareable mains, 2 shareable sides, 1 shareable dessert, a drink |
| BBQ | 2 grilled mains (at least one plant-based), 2 sides, 1 sauce, a drink |
| Picnic | 1–2 portable mains, 2 portable sides, 1 portable fruit or dessert, a drink |
| Brunch | 1–2 brunch mains, 1 savory side, 1 fruit side, a drink |
| Other | 1–2 buffet mains, 1 side, 1 appetizer, a drink |

If slot `s` takes between `min_s` and `max_s` dishes from a pool of `n_s` dishes, the number of ways to fill every slot is

```math
\prod_{s} \; \sum_{k=\min_s}^{\max_s} \binom{n_s}{k}
```

This is the number of possible menus (a structure rule, such as the plant-based main at a BBQ, removes a few of them). With the app's catalog it is 24,948 for Dinner when no guest rules out a dish, and between 18 and 216 for the other formats. It grows fast with the catalog: with eight times as many dishes it is 5.9 billion for Dinner and 12.2 billion for Hotpot.

**Hard rules.** A menu is allowed only if all of these hold.

1. *No allergen at the table.* A dish that contains an allergen of any guest is never served, and neither is a dish that no guest can eat.
2. *Every guest is covered.* A dish is safe for a guest when it has none of their allergens, fits their diet, and is not spicier than they tolerate (unless its spicy part can be served separately). Every guest must have a safe main and a safe side. At a Hotpot that is a safe protein and a safe vegetable or staple, and the shared broth must be safe for everyone.
3. *Structure.* Every slot is filled as the format says, and no dish is served twice.
4. *Budget.* When the room has a budget, the estimated cost of the menu, with every dish scaled to its servings, does not exceed it.

**What is maximized.** Each guest rates each dish in whole points: 0 for a dish they cannot eat and 4 for one they can, plus 2 when it matches one of their likes, minus 2 when it matches a dislike, minus 1 when its spicy part has to be served separately. Write `r_g(d)` for the rating guest `g` gives dish `d`. A guest's points for a menu `M` count, in every course of the format, the best dish they can have:

```math
p_g(M) = \sum_{c \,\in\, \text{courses}} \; \max_{d \,\in\, M_c} r_g(d)
```

Here `M_c` is the set of dishes that `M` serves in course `c`, and a course with nothing in it counts 0. Menus are compared by four whole numbers, and the first one that differs decides:

```math
\Big( \min_{g} \, p_g(M), \quad \sum_{g} p_g(M), \quad \text{appeal}(M), \quad -\text{cost}(M) \Big)
```

1. the points of the least satisfied guest;
2. the points of all guests together;
3. table appeal: over every dish and every guest, +2 for a like, −2 for a dislike, −4 for a dish the guest cannot eat, −1 for a spice change;
4. the lower estimated cost.

A complete tie goes to the menu the search meets first, in an order fixed by the dishes and the guests. So this is a lexicographic max–min problem over a finite set of menus, and its answer does not depend on the order of the catalog or of the guests.

**Output.** Up to three plans. The first is the best menu. The second and the third should be really different meals, so the app looks for each of them in steps, from the biggest difference to the smallest:

1. a menu that shares no main dish with the menus already offered;
2. a menu with at least one main dish that none of them has;
3. a menu whose main dishes are not exactly those of any one of them;
4. a menu with the same main dishes but another side or dessert;
5. any other menu, even if only the drink or a sauce is different.

The first step that has an allowed menu decides, and the best-ranked menu of that step is offered. In steps 1 to 4 the least satisfied guest may lose at most 2 points against the best menu. For the second and third menu one more number is compared before the cost: how often its dishes were already offered, less being better. So when a group likes two drinks equally, the options bring different ones. At a Hotpot the broth and the proteins count as the main dishes.

When no menu is allowed, the app reports why: how far the cheapest menu is over the budget, or whose needs leave no menu at any price ([section 4](#when-no-menu-fits)).

## 2. The baseline: build every menu

The original engine built every combination of slot choices, dropped the ones that broke a hard rule, scored the rest and sorted them. It is correct by construction, so it is kept unchanged in [`tests/reference/exhaustive-menu-plans.ts`](../tests/reference/exhaustive-menu-plans.ts) as the yardstick for everything that follows.

Its work is the size of the search space. Over the 2,100 test rooms it built 2,866,665 complete menus, 2,666,634 of them for Dinner (`fair-ranking.json`). On larger catalogs it stops being usable: the measuring script does not run it above 2,000,000 possible menus, a line Dinner crosses at three times the catalog (16,964,640 possible menus).

## 3. Branch and bound

Code: [`src/lib/menu-engine/menu-search.ts`](../src/lib/menu-engine/menu-search.ts).

**The idea.** The app builds a menu slot by slot. That is a tree: each level is a slot, each branch is one way to fill it, and each leaf is a complete menu. Before it goes deeper, the search asks what the best way to finish this partly built menu could achieve, and drops the branch when that cannot matter:

- **Budget.** The cost so far plus the cheapest possible choice for every remaining slot is over the budget.
- **Coverage.** Some guest still needs a safe dish from a group, and no remaining slot can give them one.
- **Rank.** Give every guest their favorite dish in every remaining slot, and give every remaining slot its best, its most appealing and its cheapest choice. If even that imaginary menu could not beat the best menu found so far, no real way to finish can.
- **Difference.** For the second and third menu: the main dishes (or whatever the step looks at) are chosen, and they are too much like a menu already offered.

**Why the answer stays exact.** Each bound is optimistic: it is never worse than what a real way to finish reaches. So a dropped branch only holds menus that could not be the answer, and the result is the same as building everything. Each of the three menus gets its own search, so a search only has to remember the best menu so far. A menu must be strictly better to replace it, so a branch that can at best tie is dropped as well.

**Choices that another one can replace.** Before a search starts, every slot is thinned out. A choice is left out when another choice for the same slot costs no more, covers at least the same guests, repeats no more dishes, suits the table at least as well, and is rated at least as high by every single guest. Any menu with the first can be turned into one with the second that is at least as good, so the best menu is found without it. What stays is the slot's Pareto front. Three details keep this exact: when two choices are worth the same, the one the search meets first stays, because it also wins a tie; choices that are too much like a menu already offered are taken out *before* the thinning, so that they cannot push out a different one; and a slot that shares a dish with another slot is not thinned, because a replacement could serve that dish twice.

**What is worked out once.** For every possible choice of every slot, the search works out its cost, each guest's best rating in it, its table appeal and the guests it covers. Covered guests are kept as bit sets, so "is everyone covered" takes a few machine operations.

**Measured in three steps.** First the search changed and the ranking did not (`branch-and-bound.json`, commit `8939693`). Both engines returned identical plans in all 2,100 rooms, and the complete menus built went from 2,866,665 to 87,780 (32.7× fewer; 93× fewer for Dinner). That step also showed a weak spot. The old score was a rounded number that many menus shared, and a branch that can still tie could not be dropped. On a Hotpot catalog six times the real size, the search did not finish within the 120-second limit.

Then the ranking changed (section 4), and the search was rebuilt for it, with one bound for each rank number and the strict rule for ties (`fair-ranking.json`, commit `fc15204`). Against building every menu under the same new ranking, the plans were again identical in all 2,100 rooms, with 63,012 complete menus built (45.5× fewer).

Last, the second and third menu became different meals, and the search learned to leave out choices that another one can replace (`different-meals.json`, commit `8c14118`). The plans are identical to building everything under the same rule in all 2,100 rooms, and all searches for the three menus together build this many complete menus:

| Format | Complete menus built | Fewer | Time for 300 rooms | Faster |
| --- | --- | --- | --- | --- |
| Dinner | 2,666,634 → 9,777 | 272.7× | 14.4 s → 0.9 s | 15.7× |
| BBQ | 54,648 → 1,832 | 29.8× | 1.3 s → 0.4 s | 2.9× |
| Picnic | 49,824 → 1,776 | 28.1× | 1.0 s → 0.4 s | 2.4× |
| Other | 42,345 → 1,919 | 22.1× | 0.9 s → 0.4 s | 2.1× |
| Brunch | 25,980 → 2,031 | 12.8× | 0.6 s → 0.4 s | 1.7× |
| Potluck | 23,760 → 1,299 | 18.3× | 0.7 s → 0.4 s | 1.7× |
| Hotpot | 3,474 → 899 | 3.9× | 0.4 s → 0.4 s | 1× |
| All | 2,866,665 → 19,533 | 146.8× | 19.3 s → 3.3 s | 5.8× |

At the real catalog size only Dinner has a search space worth cutting. For the small formats the time barely moves, because a call also checks every dish against every guest before the search starts, and that part is the same for both engines.

**Larger catalogs.** To see how the search behaves as the space grows, the measuring script builds catalogs several times the real size and runs five rooms on each (`different-meals.json`). The search finishes every format at eight times the catalog:

| Format | Possible menus at 8× | Branch and bound at 8×, median per room | Slowest room | Largest size where building everything ran, median per room |
| --- | --- | --- | --- | --- |
| Dinner | 5,934,149,760 | 29.5 ms | 76.3 ms | 2×: 13,729 ms |
| Hotpot | 12,209,356,800 | 15.0 ms | 41.2 ms | 3×: 6,598 ms |
| Potluck | 52,568,064 | 17.0 ms | 46.2 ms | 4×: 4,566 ms |
| BBQ | 94,470,144 | 14.8 ms | 49.6 ms | 4×: 18,264 ms |
| Picnic | 55,959,552 | 25.2 ms | 44.3 ms | 4×: 8,235 ms |
| Brunch | 3,244,032 | 24.5 ms | 28.7 ms | 6×: 15,457 ms |
| Other | 4,866,048 | 25.5 ms | 37.6 ms | 6×: 13,835 ms |

Read this table with care. The larger catalogs are copies of the real dishes with a different price and preparation time, so they hold many menus that are equally good for the guests. A search that drops ties, and dishes that a cheaper copy can replace, is at its best on exactly such a catalog. The table shows that the size of the space alone is no longer the obstacle. It does not show how the search would do on a large catalog of truly different dishes.

## 4. Ranking by the least satisfied guest

Code: [`guest-satisfaction.ts`](../src/lib/menu-engine/guest-satisfaction.ts) and [`plan-ranking.ts`](../src/lib/menu-engine/plan-ranking.ts).

**Why change it.** The original ranking averaged a hand-weighted score per dish: 50 points, plus 10 for each like it matched, minus 8 for each dislike, minus penalties for spice, price and preparation time, plus 8 for a vegan or gluten-free dish. An average can hide one guest who gets very little behind several who do well.

**The new ranking** is the one in section 1: the guest with the fewest points decides first, and the group as a whole only breaks ties. This is the max–min idea from fair division, applied to one shared menu.

**Why "the best dish in each course".** The other natural measure counts every dish for every guest. Then a dish that a guest would never pick lowers their number, and ranking by the least satisfied guest shrinks the menu to what the most restricted guest can eat. Counting the best dish per course only counts what a guest would actually have.

**Measured against the original ranking** (`fair-ranking.json`). The hard rules are the same for both, so the same 1,581 of the 2,100 rooms get a plan. In the first plan of each of those rooms, the least satisfied guest is better off in 252, equally well off in 1,329 and worse off in none. Satisfaction is a guest's points as a share of the most they could have, from 0 to 100.

| Format | Rooms with a plan | Least satisfied guest | Better / same / worse | First plans with a dish someone cannot eat | Budget used |
| --- | --- | --- | --- | --- | --- |
| Dinner | 235 | 61.2 → 63.8 | 75 / 160 / 0 | 77.4% → 59.1% | 86.2% → 82.6% |
| Hotpot | 131 | 62.5 → 62.9 | 11 / 120 / 0 | 70.2% → 70.2% | 79.7% → 77.0% |
| Potluck | 211 | 65.3 → 65.8 | 13 / 198 / 0 | 50.7% → 32.2% | 68.5% → 66.5% |
| BBQ | 256 | 65.5 → 66.6 | 34 / 222 / 0 | 32.0% → 9.4% | 69.1% → 67.3% |
| Picnic | 252 | 64.5 → 66.0 | 45 / 207 / 0 | 26.2% → 10.7% | 69.3% → 67.9% |
| Brunch | 258 | 64.9 → 66.1 | 28 / 230 / 0 | 27.1% → 14.7% | 60.5% → 60.3% |
| Other | 238 | 62.7 → 64.8 | 46 / 192 / 0 | 30.7% → 26.9% | 63.5% → 61.4% |

"Worse off in none" is a check, not a finding: the new ranking maximizes exactly this number over the same allowed menus. The finding is the 252 rooms, and the 1,329 say that the original ranking was already as good for that guest in most rooms. Where the new ranking is better, the gain averages 8 to 11 points out of 100 (about 4 for Hotpot).

Three other things changed with the ranking. Price now only breaks ties. Preparation time plays no part. The fixed bonus for vegan or gluten-free dishes is gone, because a dish is now rated by the guests who are actually in the room.

### Three menus that are different meals

Code: [`menu-difference.ts`](../src/lib/menu-engine/menu-difference.ts). The steps are listed under *Output* in section 1.

A ranking alone gives poor choices. The menus closest to the best one are nearly the same menu: in 39.6% of the test rooms the original engine offered the same main dishes three times and changed a side or a dessert. So the second and third menu are not the second and third best. They are the best menus among those that are different enough, and the 2-point window makes sure that being different never costs the least satisfied guest much.

Measured on the 1,570 test rooms that get three menus, the original engine against the app (`different-meals.json`):

| Format | Rooms | Three different sets of mains | Same mains in all three | No main twice | Three different drinks | Different dishes in the three menus |
| --- | --- | --- | --- | --- | --- | --- |
| Dinner | 232 | 6.5% → 93.1% | 63.8% → 2.6% | 0.4% → 37.5% | 0.0% → 79.3% | 7.6 → 11.7 |
| Hotpot | 128 | 78.1% → 76.6% | 0.0% → 0.0% | 0.0% → 0.0% | 0.0% → 99.2% | 10.9 → 12.7 |
| Potluck | 211 | 5.7% → 98.6% | 48.3% → 1.4% | 0.0% → 0.0% | 0.0% → 95.7% | 7.8 → 10.9 |
| BBQ | 256 | 12.9% → 95.7% | 57.8% → 2.3% | 0.0% → 0.0% | 0.0% → 88.7% | 7.9 → 11.0 |
| Picnic | 252 | 26.6% → 97.6% | 32.1% → 0.8% | 1.2% → 28.6% | 0.0% → 89.7% | 7.2 → 10.7 |
| Brunch | 258 | 25.2% → 93.8% | 23.6% → 1.6% | 3.5% → 34.9% | 0.0% → 95.3% | 6.3 → 9.2 |
| Other | 233 | 15.9% → 98.3% | 34.8% → 0.9% | 1.7% → 18.0% | 0.0% → 92.7% | 6.3 → 9.7 |
| All | 1,570 | 21.0% → 94.5% | 39.6% → 1.5% | 1.1% → 18.5% | 0.0% → 91.0% | 7.5 → 10.7 |

Hotpot does not gain in main dishes, because its catalog is small: the broth and the proteins count as mains, and there are two broths and three proteins. A Potluck or a BBQ can never have three menus without a main in common: each menu takes two mains, and the catalog has four for each of these formats.

### Later rounds: learning from vetoes

Code: [`vote-objections.ts`](../src/lib/menu-engine/vote-objections.ts).

When no menu works for everyone, the host can ask for three new ones. The app looks for them like for the second and third menu: as different as possible from everything the group has seen. And it learns from the votes.

A veto is cast on a whole menu, so it does not say which dish is the problem. But the same guest's other votes narrow it down. For guest `g` with vetoed menus `V` and accepted menus `A` (Like or Neutral), the dishes they may object to are

```math
O_g = \bigcup_{M \in V} M \;\setminus\; \bigcup_{M \in A} M
```

A dish in `O_g` is rated by `g` as if they had written it under dislikes: 2 points less. It is only a hint, so it changes the ranking and never the hard rules.

**Measured with made-up votes** (`votes/second-round.json`, commit `d7b5b34`). Every guest secretly dislikes one food and vetoes every menu that has it in a main dish or a side. In 1,042 test rooms a menu exists that nobody would veto. The share of these rooms that was offered one:

| After | The same menus again (before) | New menus, votes ignored | The app |
| --- | --- | --- | --- |
| 1 round | 72.6% | 72.6% | 72.6% |
| 2 rounds | 72.6% | 81.1% | 84.4% |
| 3 rounds | 72.6% | 85.0% | 88.3% |
| 5 rounds | 72.6% | 89.3% | 92.6% |

Most of the gain comes from showing new menus at all. Learning adds 3.3 points on top, because the votes only speak about dishes the group has already seen.

### When no menu fits

Code: [`menu-blockers.ts`](../src/lib/menu-engine/menu-blockers.ts) and [`explain-no-menu.ts`](../src/lib/menu-engine/explain-no-menu.ts).

If a menu exists at a higher budget, the report names the cheapest one and what is missing. Otherwise the guests' needs are the reason. A group of ten can have more than twenty of them, and most have nothing to do with it, so the app looks for the ones that do.

Let `N` be all needs of the group: every allergy, and every guest's diet and spice limit. For a set of needs `S`, let `blocked(S)` mean that no menu of the format keeps to them, whatever it costs. The report lists every single need `n` with `blocked({n})`. If there is none, it gives a smallest set `S` with `blocked(S)`, so that every need in it is part of the reason. In the literature this is a *minimal unsatisfiable set* of constraints.

Two facts keep this quick:

- **More needs never make more menus possible.** So if `S` is blocked, every larger set is too. The app leaves out one need after another as long as the others still rule out every menu, which takes one check per need and ends in a set where none can be left out. Only sets with fewer needs than this one can be better, so it tries those, starting with the pairs. It stops at three needs. A reported set of up to four needs is therefore a smallest one, and a larger one still has no need that could be left out.
- **`blocked(S)` is cheap.** Prices, likes and the ranking play no part. It only matters how many dishes are left for each part of the menu, and whether some choice gives everyone something to eat. Guests with the same diet and the same spice limit can eat the same dishes, so they count as one, and who can eat a dish is kept as a bit set.

[`menu-blockers.test.ts`](../tests/unit/menu-blockers.test.ts) puts the same questions to the real menu search, for 560 made-up groups, most of them with a random part of the dishes missing so that needs get in each other's way. The reported needs leave no menu, without any one of them there is a menu, and no smaller set rules out every menu.

The report then runs the menu search for the other six formats, with the same guests and the same budget, and lists the ones that have a menu.

**What the form can never cause.** [`dish-catalog.test.ts`](../tests/unit/dish-catalog.test.ts) looks for menus for the strictest guest the form allows: vegan, no spice, and all ten listed allergies. This guest gets three menus in every format, and every dish on them suits all other diets, spice limits and listed allergies as well. By the first fact above, no group can lose all its menus to needs like these. Only the budget, or an allergy that a guest types in, can still leave a group without one.

## 5. The shopping split

Code: [`assign-items.ts`](../src/lib/shopping-engine/assign-items.ts), [`fair-shares.ts`](../src/lib/shopping-engine/fair-shares.ts) and [`closest-subset.ts`](../src/lib/shopping-engine/closest-subset.ts).

**The problem.** After a menu is chosen, its ingredients are merged into one shopping list. Item `i` has an estimated cost `c_i` in whole cents, or no known cost. The volunteers are the guests who offered to bring groceries. Volunteer `v` may have a limit `L_v`, and starts at `s_v`, the cost of the Potluck dishes they already bring. Each item goes to at most one volunteer, and a volunteer who is given an item must end within their limit:

```math
s_v + \sum_{i \,\to\, v} c_i \;\le\; L_v
```

An item without a known cost stays unassigned, because it cannot be checked against a limit.

**The goal**, in this order:

1. as many items as possible have a shopper;
2. then those items cover as many cents as possible;
3. then every volunteer pays as close as possible to their fair share.

**Fair shares.** Fair means equal dollars per volunteer, within each limit. Picture one common level `λ` that rises from zero. Each volunteer pays the level, but never less than what they already pay and never more than their limit. The level stops where the payments add up to the total:

```math
f_v = \min\big(\max(\lambda,\, s_v),\; \max(L_v,\, s_v)\big), \qquad \sum_v f_v = \text{total paid}
```

Example: $45 of groceries, Ana's limit is $10, Ben's is $40 and Cy gave none. $15 each would be equal, but Ana stops at $10, so Ben and Cy share the other $35. The fair shares are $10, $17.50 and $17.50. The **fairness gap** of a split is the root mean square of what each volunteer pays minus their fair share; 0 is perfectly fair.

**Why not solve it exactly every time.** With two volunteers who have no limit and start at zero, a perfectly fair split exists exactly when the costs can be divided into two halves with the same sum. That is the partition problem. With limits, asking whether every item can be placed is bin packing. Both are NP-hard, so no method is known that solves every list quickly.

**The method.** The app builds four simple splits, improves each one until no step helps, and returns the best of the four.

- *Starting points:* the two tries of the old greedy pass (the most expensive item first, to whoever pays the least so far, or to whoever has the least room left); the largest number of cheapest items that a simple packing can place; and the most expensive item first, to whoever is furthest below their fair share.
- *Steps:* place a waiting item; re-pick one volunteer's items together with the waiting ones (the most items, then the most cents, that fit); re-pack two volunteers' items together with the waiting ones (more items between the two); re-divide what two volunteers hold, so that both end as close to their fair shares as possible.

Re-pick, re-pack and re-divide each need the set of costs whose sum is closest to a target inside a range. That sub-search is exact, and it uses *meet in the middle*: the items are cut into two halves, every sum of each half is listed, one list is sorted, and for each sum of the other list the best partner is found by binary search. For 16 items that is 2 × 256 sums, where trying every set would take 65,536. A step looks at no more than 16 items at a time.

Every step makes the split strictly better by the goal, and with whole cents every comparison is between whole numbers, so the search always ends. The old pass's own two tries are among the starting points, so the result is never worse than what the old pass returned.

**The exact yardstick.** For lists of at most 16 priced items, [`tests/reference/shopping-exact.ts`](../tests/reference/shopping-exact.ts) finds the best possible split by dynamic programming over sets of items. It takes about 3^n steps per volunteer for n items, and 3^16 is about 43 million. The app never uses it; tests and measurements do.

**Measured** (`fair-split.json`, commit `22fd8ac`). The 2,100 test rooms go through the menu engine and the list builder. 1,554 of them become a shopping list, with 19,107 priced items in all. Two workloads share those lists: the guests as generated, where half of them give no limit, and every volunteer with a limit.

| | Guests as generated | Every volunteer limited |
| --- | --- | --- |
| Items placed, greedy → new | 18,830 → 18,963 (98.55% → 99.25%) | 18,276 → 18,714 (95.65% → 97.94%) |
| New against greedy, list by list: more items / more cents / only fairer / same / worse | 41 / 0 / 1,228 / 285 / 0 | 142 / 4 / 1,184 / 224 / 0 |
| Mean fairness gap where both place the same | $0.89 → $0.62 | $0.93 → $0.62 |
| Greedy equal to the exact best (1,516 small lists) | 269 (17.74%) | 210 (13.85%) |
| New equal to the exact best | 1,291 (85.16%) | 1,292 (85.22%) |
| New short of exact: fewer items / fewer cents / only less fair | 0 / 0 / 225 | 1 / 14 / 209 |
| Extra gap when only less fair, median / largest | $0.03 / $0.42 | $0.03 / $0.67 |
| Time per list at the median: greedy / new / exact | 0.008 ms / 0.293 ms / 2.8 ms | 0.007 ms / 0.294 ms / 4.7 ms |

With guests as generated, greedy already places almost everything, because most lists have a volunteer without a limit; the gain there is fairness. With every volunteer limited, the new method also places 438 more items. Items come before cents in the goal, so when limits are tight it places cheap items first and an expensive one can stay unassigned. Even the exact best split has a fairness gap ($0.61 on average where all three methods place the same), because items cannot be cut.

## 6. How it was measured

- **A made-up workload from a fixed seed.** 300 rooms per format, 2,100 in all, from seed 20261224. A room has 2 to 10 guests. One guest in five has an allergy, and each guest has up to 3 likes and 2 dislikes. One room in five has no budget; the others have $6 to $24 per expected guest. For shopping, a guest can bring groceries with probability 0.7, and half of the guests give a limit, from $10 to $60. Every setting is copied into the `meta` section of each result file.
- **The same rooms for every engine.** All engines in a file ran on the same rooms in the same run, taking turns room by room.
- **Results and timings are kept apart.** Counts and fingerprints of the answers are identical on every machine for the same commit, seed and settings. Timings are from one run on a shared 2-core machine and should only be compared within one file.
- **Each file names the commit it measured**, and was written from a clean working tree.

| File | What it holds | Commit |
| --- | --- | --- |
| [`engine/baseline.json`](evidence/engine/baseline.json) | The original engine alone | `defc64a` |
| [`engine/branch-and-bound.json`](evidence/engine/branch-and-bound.json) | The first branch and bound against the original engine, same ranking | `8939693` |
| [`engine/fair-ranking.json`](evidence/engine/fair-ranking.json) | The new ranking: the app's search, building everything, and the original engine | `fc15204` |
| [`engine/different-meals.json`](evidence/engine/different-meals.json) | The app after the second and third menu became different meals, against the same two engines | `8c14118` |
| [`votes/second-round.json`](evidence/votes/second-round.json) | Rounds of menus with made-up votes: the same menus again, new menus, and new menus that learn from vetoes | `d7b5b34` |
| [`shopping/fair-split.json`](evidence/shopping/fair-split.json) | The shopping split: greedy, the app's method and the exact solver | `22fd8ac` |

Two notes on these files. `baseline.json` was measured before a correction to allergy matching, so its Dinner numbers differ from the later files; every comparison in this document uses numbers from inside one file. `branch-and-bound.json` measured a search that was later replaced, so it can only be reproduced at its commit. The guides in [`evidence/engine/`](evidence/engine/README.md), [`evidence/votes/`](evidence/votes/README.md) and [`evidence/shopping/`](evidence/shopping/README.md) explain every field.

## 7. How correctness was checked

- **Reference implementations** are kept, unchanged, in [`tests/reference/`](../tests/reference): the original engine, a build-everything search for the new ranking, the old greedy split and the exact split solver. The app uses none of them.
- **Search.** Branch and bound must return exactly the plans that building everything returns. The unit tests compare the two on seeded rooms, and the measurement compares a fingerprint of every answer in all 2,100 rooms.
- **Ranking.** Against the original engine, the same rooms get a plan and the least satisfied guest is never worse off. The plans do not depend on the order of the dishes or of the guests.
- **Shopping.** On seeded lists every rule is kept, checked by code that shares nothing with the split. The split is the same for any order of the guests, never worse than greedy and never better than the exact solver, and the exact solver agrees with trying every assignment on small lists. The measuring script stops if any of this fails.
- **Every pull request and every merge** runs the unit tests (more than 1,100 of them), the database tests and the browser tests on GitHub.

## 8. Limits

- **The workload is made up.** It mixes easy rooms, tight budgets and rooms where no menu is possible, but it is not data about real groups.
- **The satisfaction scale is a model.** Its steps were chosen, not learned from people. Votes cannot be used to tune it: a vote is deleted together with its plan, and rooms expire, so no history of choices is kept.
- **The ranking gain is modest.** In 1,329 of 1,581 rooms the original ranking already gave the least satisfied guest as much as any allowed menu can.
- **Larger catalogs are variants** of the real dishes, as section 3 says, and each size was run on only five rooms.
- **The shopping split is a heuristic.** It equals the exact best on about 85% of small lists. With every volunteer limited it places one item fewer than possible on 1 list and fewer cents on 14. The 38 lists with more than 16 priced items have no exact answer to compare with.
- **Timings are rough.** Each file's timings come from one run on a shared 2-core machine.
- **Room sizes.** The workload has at most 10 guests per room; the app accepts up to 50.
- **Hotpot often has no plan.** Only 131 of the 300 Hotpot rooms get one, most often because a kind of dish that the format needs is ruled out for the group (95 rooms). That comes from the small catalog, not from the search.

## 9. Reproduce

```bash
npm run test
npm run measure -- --out docs/evidence/engine/<name>.json --label <name>
npm run measure:votes -- --out docs/evidence/votes/<name>.json --label <name>
npm run measure:shopping -- --out docs/evidence/shopping/<name>.json --label <name>
```

`npm run test` includes the comparisons with the reference implementations. Run the measuring scripts on a clean working tree, so that the file names the commit it measured; `--help` lists their options. The code is in [`src/lib/menu-engine/`](../src/lib/menu-engine) and [`src/lib/shopping-engine/`](../src/lib/shopping-engine).
