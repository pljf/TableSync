# Measurements of groups without a menu

Results written by `npm run measure:no-menu`. Each file is one run.

| File | What was measured | Commit measured |
| --- | --- | --- |
| [`reasons.json`](reasons.json) | How many made-up groups get no menu, why, whether another format would work, and how long the report takes: with all 74 dishes, and without eight that were added for groups like these | `3408d58` |

## The made-up test

The groups are the 2,100 seeded rooms of the menu measurements (300 per meal format, seed `20261224`). The app's own code looks for their menus. A group without one gets the report the app would show: whose needs leave no menu at any price, or that a menu exists and only costs too much. The report also lists the other formats that have a menu for the same guests and the same budget.

Everything is done twice, with the same code and the same rooms:

- **`now`** uses all 74 dishes, like the app.
- **`before`** leaves out the eight dishes that were added so that no listed need can leave a group without a menu: a broth, two proteins, a vegetable and two sauces for a Hotpot, a rice and bean bake for a Potluck or a buffet, and a lentil pie for a Dinner.

## Result

| Of the 2,100 rooms | Without the eight dishes | With all dishes |
| --- | --- | --- |
| Get a menu | 1,581 | 1,734 |
| No menu, only because of the budget | 331 | 366 |
| No menu at any price, because of what the guests need | 188 | 0 |
| No menu, but another format has one | 276 of 519 | 143 of 366 |
| Time to work out one report, median / longest | 5.7 ms / 39.4 ms | 5.4 ms / 14.5 ms |

In 129 of the 188 rooms a single need was enough, for example one soy allergy at a Hotpot. In 53 it took two or three needs together, and in 6 more than three.

The same by format:

| Format | Get a menu | No menu, only the budget | No menu at any price |
| --- | --- | --- | --- |
| Dinner | 235 → 267 | 32 → 33 | 33 → 0 |
| Hotpot | 131 → 203 | 74 → 97 | 95 → 0 |
| Potluck | 211 → 236 | 54 → 64 | 35 → 0 |
| BBQ | 256 → 256 | 44 → 44 | 0 → 0 |
| Picnic | 252 → 252 | 48 → 48 | 0 → 0 |
| Brunch | 258 → 258 | 42 → 42 | 0 → 0 |
| Other | 238 → 262 | 37 → 38 | 25 → 0 |

More rooms fail only because of the budget than before. A group that could have no menu at all can now have one, but it may cost more than the group wants to spend.

## How to read it with care

- The rooms have tight budgets and many allergies on purpose. They say nothing about how often a real group is left without a menu.
- The 0 is not a lucky draw. [`dish-catalog.test.ts`](../../../tests/unit/dish-catalog.test.ts) checks the strictest guest the form allows, who gets three menus in every format. But an allergy that a guest types in can still leave a group without one.
- `results` are the same on every machine for the same commit, seed and settings. `timing` depends on the machine.

Reproduce it on a clean working tree with:

```bash
npm run measure:no-menu -- --out docs/evidence/no-menu/<name>.json --label <name>
```
