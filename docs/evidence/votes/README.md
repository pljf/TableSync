# Voting measurements

Results written by `npm run measure:votes`. Each file is one run.

| File | What was measured | Commit measured |
| --- | --- | --- |
| [`second-round.json`](second-round.json) | How many rounds of menus a group with made-up votes needs until one of them is vetoed by nobody | `d7b5b34` |
| [`larger-catalog.json`](larger-catalog.json) | The same test with the app as it is now, with 74 dishes instead of 66 | `3408d58` |

## The made-up test

The groups are the 2,100 seeded rooms of the menu measurements (300 per meal format, seed `20261224`); 1,734 of them get menus. Every guest secretly dislikes one food word that they did not write in their preferences. They veto every menu that serves it in a main dish or a side they could eat, and answer Neutral to every other menu.

A menu that nobody vetoes exists in 1,288 of the 1,734 rooms. The percentages are of these rooms. Three ways to go on after a round are compared:

- **same-again**: what the app did before. Generating again brings the same three menus, so a group that dislikes them is stuck.
- **new-menus**: three menus the group has not seen, as different as possible from all it has seen, but the votes are ignored.
- **votes-count**: the app. The same, and every dish in a vetoed menu counts as disliked by that guest unless they accepted it in another menu.

## Result

Share of the 1,288 rooms that were offered a menu nobody vetoes (`larger-catalog.json`):

| After | same-again | new-menus | votes-count |
| --- | --- | --- | --- |
| 1 round | 67.9% | 67.9% | 67.9% |
| 2 rounds | 67.9% | 76.4% | 80.0% |
| 3 rounds | 67.9% | 81.7% | 85.5% |
| 4 rounds | 67.9% | 84.7% | 88.8% |
| 5 rounds | 67.9% | 87.0% | 90.8% |

Most of the gain comes from seeing new menus at all. Learning from the vetoes adds 3.6 more points after two rounds, because it can only say something about dishes that were already on a menu.

## The two files side by side

| | `second-round.json` | `larger-catalog.json` |
| --- | --- | --- |
| Rooms with menus | 1,581 | 1,734 |
| Rooms where a menu exists that nobody vetoes | 1,042 | 1,288 |
| Offered one within two rounds (votes-count) | 879 (84.4%) | 1,030 (80.0%) |
| Offered one within five rounds (votes-count) | 965 (92.6%) | 1,169 (90.8%) |

More groups get there, but the share is lower. The reason is the 246 rooms that the eight new dishes brought in: there, every menu that nobody vetoes needs one of the new dishes, so it is harder to find. For BBQ, Picnic and Brunch, which got no new dishes, both files have exactly the same numbers.

## How to read it with care

The votes are invented. Real guests veto for many reasons: the price, the effort, a dish they had last week. The test shows that the method does what it is meant to do. It does not say how often a real group would be happy after two rounds.

The results are the same on every machine for the same commit, seed and settings. Reproduce them on a clean working tree with:

```bash
npm run measure:votes -- --out docs/evidence/votes/<name>.json --label <name>
```
