# Voting measurements

Results written by `npm run measure:votes`. Each file is one run.

| File | What was measured | Commit measured |
| --- | --- | --- |
| [`second-round.json`](second-round.json) | How many rounds of menus a group with made-up votes needs until one of them is vetoed by nobody | `d7b5b34` |

## The made-up test

The groups are the 2,100 seeded rooms of the menu measurements (300 per meal format, seed `20261224`); 1,581 of them get menus. Every guest secretly dislikes one food word that they did not write in their preferences. They veto every menu that serves it in a main dish or a side they could eat, and answer Neutral to every other menu.

A menu that nobody vetoes exists in 1,042 of the 1,581 rooms. The percentages are of these rooms. Three ways to go on after a round are compared:

- **same-again**: what the app did before. Generating again brings the same three menus, so a group that dislikes them is stuck.
- **new-menus**: three menus the group has not seen, as different as possible from all it has seen, but the votes are ignored.
- **votes-count**: the app. The same, and every dish in a vetoed menu counts as disliked by that guest unless they accepted it in another menu.

## Result

Share of the 1,042 rooms that were offered a menu nobody vetoes:

| After | same-again | new-menus | votes-count |
| --- | --- | --- | --- |
| 1 round | 72.6% | 72.6% | 72.6% |
| 2 rounds | 72.6% | 81.1% | 84.4% |
| 3 rounds | 72.6% | 85.0% | 88.3% |
| 4 rounds | 72.6% | 87.4% | 90.8% |
| 5 rounds | 72.6% | 89.3% | 92.6% |

Most of the gain comes from seeing new menus at all. Learning from the vetoes adds 3.3 more points, because it can only say something about dishes that were already on a menu.

## How to read it with care

The votes are invented. Real guests veto for many reasons: the price, the effort, a dish they had last week. The test shows that the method does what it is meant to do. It does not say how often a real group would be happy after two rounds.

The results are the same on every machine for the same commit, seed and settings. Reproduce them on a clean working tree with:

```bash
npm run measure:votes -- --out docs/evidence/votes/<name>.json --label <name>
```
