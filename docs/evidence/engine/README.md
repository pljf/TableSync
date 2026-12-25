# Menu engine measurements

Results written by `npm run measure`. Each file is one run of one version of the menu engine.

| File | Engine | Commit measured |
| --- | --- | --- |
| [`baseline.json`](baseline.json) | Exhaustive search: builds every possible menu, then filters | `defc64a` |

## How to read a file

- **The workload is made up.** Rooms, guests and the larger catalogs come from a fixed seed (`meta.settings.baseSeed`). The numbers that shape them are copied into `meta.workloadProfile` and `meta.catalogVariation`. They describe this test workload, not real usage.
- **`results` can be reproduced.** For the same commit, seed and settings they are identical on every machine.
- **`timing` cannot.** It depends on the machine named in `meta.machine`. Compare two engines' timings only when both were measured in the same run.
- **`outputDigest`** is a fingerprint of every answer for one format. Two runs with the same value returned exactly the same plans and no-solution reports.
- **Satisfaction and budget use** describe the first (top-ranked) plan of each room that got a plan, on the scale in `meta.satisfactionScale`.
- **`catalogGrowth`** repeats a few rooms on catalogs several times the real size. `possibleMenus` is computed by formula from the catalog; `combinationsChecked` is what the engine actually did. For an engine that tries every menu, a size above `meta.settings.growth.workLimit` is listed but not run.

## Reproduce

```bash
npm run measure -- --out docs/evidence/engine/<name>.json --label <name>
```

Run it on a clean working tree so `meta.commit` names the code that was measured.
