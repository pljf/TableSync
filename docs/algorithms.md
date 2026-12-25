# Algorithms in TableSync

TableSync solves two optimisation problems for a group that plans a meal together: choosing a menu that works for every guest, and dividing the shopping fairly. This document states both problems, explains the algorithms the app uses for them, and reports what was measured.

Every number below comes from a result file saved in [`docs/evidence/`](evidence/), measured at the commit named with it. The test rooms are made up from a fixed seed; they are not real usage.

## 1. The menu problem

**Input.** A catalog of dishes (66 in the app), a meal format, the guests who joined the room, and an optional budget. Each guest gives a diet, allergies, likes, dislikes and a spice tolerance.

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

This is the number of possible menus (a structure rule such as the plant-based main at a BBQ removes a few more). With the app's catalog it is 24,948 for Dinner when no guest rules out a dish, and between 18 and 216 for the other formats. It grows fast with the catalog: with eight times as many dishes it is 5.9 billion for Dinner and 12.2 billion for Hotpot.

**Hard rules.** A menu is allowed only if all of these hold.

1. *No allergen at the table.* A dish that contains an allergen of any guest is never served, and neither is a dish that no guest can eat.
2. *Every guest is covered.* A dish is safe for a guest when it has none of their allergens, fits their diet, and is not spicier than they tolerate (unless its spicy part can be served separately). Every guest must have a safe main and a safe side. At a Hotpot that is a safe protein and a safe vegetable or staple, and the shared broth must be safe for everyone.
3. *Structure.* Every slot is filled as the format says, and no dish is served twice.
4. *Budget.* When the room has a budget, the estimated cost of the menu, with every dish scaled to its servings, does not exceed it.

**What is maximised.** Each guest rates each dish in whole points: 0 for a dish they cannot eat and 4 for one they can, plus 2 when it matches one of their likes, minus 2 when it matches a dislike, minus 1 when its spicy part has to be served separately. Write `r_g(d)` for the rating guest `g` gives dish `d`. A guest's points for a menu `M` count, in every course of the format, the best dish they can have:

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

**Output.** Up to three plans. Menus that differ only in a drink or a sauce count as one family. The app shows the best menu of each of the best families, as long as the least satisfied guest loses at most 2 points against the best menu, and then fills up with the next best menus. When no menu is allowed, it reports why: the budget, a guest who cannot be covered, or a kind of dish that the format needs and the group cannot have.

## 2. The baseline: build every menu

The original engine built every combination of slot choices, dropped the ones that broke a hard rule, scored the rest and sorted them. It is correct by construction, so it is kept unchanged in [`tests/reference/exhaustive-menu-plans.ts`](../tests/reference/exhaustive-menu-plans.ts) as the yardstick for everything that follows.

Its work is the size of the search space. Over the 2,100 test rooms it built 2,866,665 complete menus, 2,666,634 of them for Dinner (`fair-ranking.json`). On larger catalogs it stops being usable: the measuring script does not run it above 2,000,000 possible menus, a line Dinner crosses at three times the catalog (16,964,640 possible menus).
