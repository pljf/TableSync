# TableSync

**Collaborative meal planning, from guest preferences to shared groceries.**

TableSync gives a group one place to plan a meal: collect dietary preferences, compare complete menus, agree on a favorite, and divide up the shopping. Built with Next.js, TypeScript, and PostgreSQL, it connects the decisions people make before a gathering with the work needed to make it happen.

**[Live demo](https://table-sync.app)** · [Interactive example](https://table-sync.app/preview) · [Features](#features) · [Engineering](#engineering) · [Getting started](#getting-started) · [Documentation](docs/README.md)

![TableSync homepage with a red cover, expressive typography, shared-table photography, and guest access](docs/images/editorial-home.jpg)

## From invitation to dinner

1. **Create a gathering.** Choose a meal format, guest count, and optional group budget. Start as a guest; GitHub sign-in is optional.
2. **Bring everyone into the plan.** Share an invite link so guests can add preferences, allergies, and whether they can bring groceries.
3. **Decide together.** Generate up to three complete menus, compare portions and estimated costs, and vote with Like, Neutral, or Veto.
4. **Make it happen.** Finalize a menu, review preparation details, and track shared groceries or whole-dish Potluck contributions.

Supports **Dinner, Hotpot, Potluck, BBQ, Picnic, Brunch, and Other** for a shared buffet. Each format has its own menu structure.

## Features

| Feature | What it does |
| --- | --- |
| **Guest access and private rooms** | Create a room without a GitHub account. Optionally connect GitHub to return to your rooms across devices. |
| **Shared meal preferences** | Collect diets, allergies, likes, dislikes, spice tolerance, and willingness to bring groceries through a room invite. |
| **Constraint-based menu planning** | Build menus from a curated recipe catalog using guest coverage, meal-format rules, preferences, and the room's estimated budget. When no menu fits, say whose needs are the reason and which other formats would work. |
| **Menu comparison and voting** | See which dishes change and how each menu suits every guest, compare total and per-person estimates, and collect votes. Vetoes require a reason so the host can understand objections. |
| **A second round of menus** | If no menu works for everyone, the host asks for three new ones that take the vetoes into account. |
| **Preparation and shopping** | Review finalized portions, ingredient quantities, estimated preparation times, and adjustment notes. Consolidate groceries, assign shoppers, and track purchases. |
| **Potluck coordination** | Claim whole dishes and mark them ready. Shared groceries adjust as contributions change while preserving unaffected shopping progress. |
| **Shared updates and public menus** | Keep active room views updated while protecting unsaved drafts. Optionally share a read-only finalized menu. |
| **Responsive interactions** | Use the workflow on desktop or mobile, with clear progress, pending states, retry controls, and reduced-motion support. |
| **Interactive example** | Change the needs of sample guests, the format, or the budget without signing in, and watch the real menu search answer in your browser. Changes are temporary and reset when you leave. |

## A look inside

Warm colors, expressive typography, and real photography carry through the homepage, gathering dashboard, room overview, menu planning, and shopping. The responsive layouts include section entrance animations and interactive planning steps, with reduced-motion support.

Try the [interactive example](https://table-sync.app/preview). The guests are made up, but the menus, the reasons, and the shopping split come from the same code as in the app. Changes stay in the example and no invitations are sent. [How it works](docs/interactive-example.md).

<table>
  <tr>
    <th width="50%">Compare complete menus</th>
    <th width="50%">Share the shopping</th>
  </tr>
  <tr>
    <td valign="top">
      <a href="docs/images/menu-planning.jpg"><img src="docs/images/menu-planning.jpg" alt="Three different Dinner menus with photos, dish lists, estimated costs, and how many guests get a dish they like, below controls for the format and the budget" width="100%"></a>
    </td>
    <td valign="top">
      <a href="docs/images/shared-shopping.jpg"><img src="docs/images/shared-shopping.jpg" alt="Shopping list with purchase progress, what each of four volunteers pays, ingredient quantities, and shopper assignments" width="100%"></a>
    </td>
  </tr>
  <tr>
    <td>Change the format or the budget, compare complete menus and their costs, and give everyone a say.</td>
    <td>See who buys what, how evenly the cost is shared, and what is already purchased.</td>
  </tr>
</table>

These screenshots come from a local production build. The guests of the interactive example are made up, but its menus, costs, and shares are worked out by the app's own code. Select an image to view it at full size.

Photos offer serving inspiration and may differ from the selected menu's ingredients. See the [screenshot credits](docs/images/README.md#photography-credits), [full photo credits](https://table-sync.app/photo-credits), and [interface design notes](docs/design/editorial-ui.md) for sources, licenses, and design details.

## Engineering

The application separates meal-planning logic from presentation and persistence so its rules can be tested independently. The planning algorithms are described, with their measurements, in [Algorithms in TableSync](docs/algorithms.md).

- **Exact menu search by branch and bound.** The [menu engine](src/lib/menu-engine/) treats allergies, diets, meal-format structure and the budget as hard rules. It thins every slot out to the dishes no other dish beats, then builds menus slot by slot and drops every branch that cannot fit the budget, cover every guest, or outrank the best menu found so far. On 2,100 seeded test rooms it returns exactly the plans that building every menu returns, with 146.4× fewer complete menus built (229.2× fewer for Dinner). Results are deterministic and use no external AI API.
- **Ranking by the least satisfied guest.** Menus are ordered by the guest who gets the least from them, and the group as a whole only breaks ties. Compared with the earlier average-score ranking on the same rooms, that guest is better off in 292 rooms, equally well off in 1,442 and worse off in none.
- **Three options that are different meals.** The second and third menu are the best menus that share no main dish with the ones already offered, or as few as the catalog allows, while the least satisfied guest loses at most two points. In the test rooms with three options, 94.0% now get three different sets of main dishes; the original engine managed 18.2%.
- **A fair shopping split, measured against the best possible one.** The [shopping engine](src/lib/shopping-engine/) scales and merges ingredients, then assigns groceries within each volunteer's budget comfort: the most items first, then the most cost, then shares as equal as possible. It equals an exact solver on about 84% of small lists and is never worse than the greedy pass it replaced. Covered purchases are preserved after Potluck changes, and increased quantities require a fresh purchase check.
- **Votes that change the next menus.** A veto does not say which dish is the problem, so the app compares a guest's vetoed menus with the ones they accepted. What is left counts as disliked when the host asks for three new menus. In a test with made-up votes, 80.0% of the groups get a menu nobody vetoes within two rounds; generating the same menus again stays at 67.9%.
- **The smallest reason when no menu fits.** The app looks for the smallest set of needs that rules out every menu and names whose they are to the host. It also lists the other formats that have a menu for the same guests and budget. The strictest guest the form allows gets three menus in every format, so no diet, spice limit or listed allergy can leave a group without one.
- **Reproducible measurements.** `npm run measure`, `npm run measure:votes`, `npm run measure:no-menu` and `npm run measure:shopping` repeat every comparison on seeded, made-up test rooms. The results are saved in [docs/evidence](docs/evidence/) with the commit they were measured at.
- **Consistent workflow transitions.** A [state machine](src/lib/workflow/state-machine.ts) defines when preferences, voting, finalization, and shopping are available. [Database transactions and room locks](src/lib/store.ts) coordinate concurrent mutations.
- **Room-scoped authorization.** Better Auth manages host accounts. Separate [guest sessions](src/lib/guest-session.ts) use hashed tokens and HttpOnly cookies, with expiry and revocation, to scope participant access to each room.
- **Updates that preserve input.** Visible pages [poll room revisions](src/components/rooms/room-sync.tsx) every eight seconds. Refreshes account for drafts and pending submissions, with backoff and retry after failures.

### Tech stack

| Layer | Technologies |
| --- | --- |
| Application | Next.js 16 App Router, React 19, TypeScript, Server Components and Server Actions |
| Data and validation | PostgreSQL, Prisma 7, Zod |
| Authentication | Better Auth anonymous accounts and optional GitHub OAuth |
| Interface | Custom CSS, Lucide icons, locally hosted Bricolage Grotesque and Manrope fonts, WebP photography |
| Verification | Vitest, Playwright, Axe, Lighthouse, GitHub Actions |

See the [development guide](docs/development.md#architecture) for the source layout and implementation details.

## Getting started

Use **Node.js 24.19.0** and **npm 11.17.0**, as pinned in the repository.

```bash
git clone https://github.com/pljf/TableSync.git
cd TableSync
npm ci
npm run db:dev
```

Keep the database terminal open. In a second terminal, create your local environment file:

```powershell
Copy-Item .env.example .env
```

On macOS or Linux, use `cp .env.example .env`.

Run `npx prisma dev ls` and copy the displayed TCP PostgreSQL URL into `DATABASE_URL` in `.env`. Set `BETTER_AUTH_SECRET` to at least 32 random characters. Leave both GitHub credential fields empty for guest-only access.

```bash
npm run db:deploy
npm run db:seed
npm run dev
```

Open [localhost:3000](http://localhost:3000) and choose **Continue as guest**. The seed adds the ingredient and dish catalog; create your first room through the app.

The bundled local database supports one active database-using app or test process at a time. Use the [development guide](docs/development.md) for environment settings, migrations, and recovery instructions.

## Testing

Unit tests cover planning rules and application behavior; PostgreSQL integration tests exercise persistence, authorization, and concurrent updates. Playwright covers browser workflows across Chromium, Firefox, and WebKit, with accessibility and responsive-layout checks.

```bash
npm run lint
npm run typecheck
npm run test
npm run test:db
npm run build
npm run test:e2e
```

Stop the development server before database and browser tests against the bundled local database. Run commands sequentially. Lighthouse audits are available through `npm run audit:performance`; the [CI workflow](.github/workflows/ci.yml) defines the automated repository checks.

## Usage notes

Rooms expire **seven days after creation or three days after the gathering, whichever is later**, including rooms linked to GitHub. Undated rooms retain the seven-day lifetime. Hosts can delete them sooner, and scheduled cleanup removes expired records. Anonymous host access belongs to the current browser; clearing cookies or ending that session removes access unless the account has been linked to GitHub.

Menu and ingredient costs estimate recipe portions. Automatic shopping assignments respect saved budget comfort, including claimed Potluck dishes, and leave items unassigned when they do not fit. Manual or preserved assignments can exceed comfort; full-package retailer checkout costs are not guaranteed to stay within it.

Complete religious-diet certification is not implemented. See the [user guide](docs/user-guide.md) for account behavior and the [room retention guide](docs/deployment/room-retention.md) for expiry and cleanup timing.

## Documentation

- [Documentation index](docs/README.md) — all guides and supporting material.
- [User guide](docs/user-guide.md) — preferences, voting, shopping, and Potluck contributions.
- [Development guide](docs/development.md) — setup, environment variables, commands, and architecture.
- [Algorithms](docs/algorithms.md) — the menu search, the ranking, the rounds of voting, the reasons when no menu fits, and the shopping split, with their measurements.
- [Interface design](docs/design/editorial-ui.md) — layouts, motion, accessibility, and photography.
- [Deployment operations](docs/deployment/STAGING_OPERATIONS_RUNBOOK.md) — managed database configuration, staging acceptance, and recovery.
- [Meal-format specification](docs/product/EVENT_FORMAT_EXPANSION.md) — menu structures and contribution rules.
