# Interactive example

The page `/preview` lets a visitor try the app without an account. The people and gatherings are made up. Everything else is real: menus, the reasons why none fits, later rounds and the shopping split come from the same code as in the app, and run in the visitor's browser. Nothing is sent or saved, and changes reset when the visitor leaves.

## What it shows

- **People.** Every guest's needs can be changed with the same choices as in the app. The menus are worked out again right away.
- **Menu.** The meal format and the group budget can be changed, and three one-click changes show typical cases, among them one where no menu fits. Above the menus, the page says how many different menus the format allows and how many of them the search had to build. Votes count: "Find three new menus" takes a veto into account.
- **Shopping.** The list belongs to the first menu until another one is chosen. It shows what each helper would spend next to the most they want to spend.

## How it is built

- [`gathering.ts`](../src/lib/example/gathering.ts) holds the whole behavior: each step takes a gathering and returns the next one. It has no page and no server in it, so [`example-gathering.test.ts`](../tests/unit/example-gathering.test.ts) can check it directly, for example that it offers exactly the menus the app offers.
- [`sample-gatherings.ts`](../src/lib/example/sample-gatherings.ts) has the people, the gatherings and the one-click changes. Dates are always in the coming weeks.
- [`src/components/example/`](../src/components/example/) shows it. The report that no menu fits and the lines on how a menu suits each guest are the components of the app itself.

## Navigation

Both **My gatherings** links stay inside the example dashboard. The **New gathering** links in the header and on the dashboard open the example form. The explicit **Start your own gathering** link opens the real creation flow. Changes survive switching between the sections.

At widths up to 420px, the four section links use two rows, so each stays visible and operable. Grocery filters may wrap as needed.

[`example-planning.spec.ts`](../tests/e2e/example-planning.spec.ts) changes needs, format and budget in a real browser, follows the way from "no menu fits" to a format that does, and goes from a veto to the shopping split. [`preview-navigation.spec.ts`](../tests/e2e/preview-navigation.spec.ts) covers 320px overflow, keyboard activation, both dashboard entry points, example creation, grocery filters, assignments and purchase state across sections. Physical-device gestures remain outside automated viewport checks.
