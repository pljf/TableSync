# Menu engine measurements

Results written by `npm run measure`. Each file is one run.

| File | What was measured | Commit measured |
| --- | --- | --- |
| [`baseline.json`](baseline.json) | The original engine, which builds every possible menu and then filters | `defc64a` |
| [`branch-and-bound.json`](branch-and-bound.json) | The branch-and-bound engine and the try-everything reference, on the same rooms in the same run | `8939693` |

The reference in `tests/reference/` is the original engine, kept unchanged.

The two files were measured on different rules. Between them, the allergy matching was corrected, which changed which dishes count as safe for a guest. For Dinner the reference's reproducible results in `branch-and-bound.json` therefore differ from `baseline.json` (for example 2,666,634 menus checked instead of 3,094,581). For the other six formats they are identical. An earlier run of `branch-and-bound.json`, at commit `4ce11b8` before the correction, matched `baseline.json` in all seven formats.

To compare the two engines, use the numbers inside `branch-and-bound.json`, where both ran on the same code.

## How to read a file

- **The workload is made up.** Rooms, guests and the larger catalogs come from a fixed seed (`meta.settings.baseSeed`). The numbers that shape them are copied into `meta.workloadProfile` and `meta.catalogVariation`. They describe this test workload, not real usage.
- **`results` can be reproduced.** For the same commit, seed and settings they are identical on every machine.
- **`timing` cannot.** It depends on the machine named in `meta.machine`. Engines measured in the same file ran in the same process and took turns room by room, so their timings can be compared with each other. Timings from two different files should not be compared.
- **`outputDigest`** is a fingerprint of every answer for one format. Two engines with the same value returned exactly the same plans and no-solution reports; `comparison.formats[].identicalAnswers` states this directly.
- **`combinationsChecked`** is the number of complete menus an engine examined. **`branchesCutPerRoom`** is how many partly built menus the branch-and-bound engine dropped early, by reason.
- **Satisfaction and budget use** describe the first (top-ranked) plan of each room that got a plan, on the scale in `meta.satisfactionScale`.
- **`catalogGrowth`** repeats a few rooms on catalogs several times the real size, each size in its own process with a time and memory limit. `possibleMenus` is computed by formula from the catalog. The reference is not run on a size above the work limit in `meta.settings.growth`; a size that did not finish says why.

`baseline.json` was written before the script could measure two engines. It holds one engine, with `formats` and `catalogGrowth` at the top level. Files with `meta.schema` 2 hold each engine under `engines` and the side-by-side numbers under `comparison`.

## Reproduce

```bash
npm run measure -- --out docs/evidence/engine/<name>.json --label <name>
```

Run it on a clean working tree so `meta.commit` names the code that was measured. The full run takes about ten minutes; `--help` lists ways to make it shorter.
