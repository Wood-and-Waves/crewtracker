# CrewTracker

Web app (Next.js 16 + Supabase + Vercel) for production managers running corporate AV shows. Tracks crew time and calculates payroll — day rates, overtime, double time, meal penalties, short turnarounds, travel pay, half-day pay. The PM enters punch times on-site; the app does the math and generates reports (on-screen, PDF, CSV).

This began as a migration from a native SwiftUI/SwiftData iPhone app (v1.3, shipped to TestFlight, now frozen — not developed further).

**iOS is the reference for `lib/payroll.ts` and nothing else.** That file is a line-by-line-verified port of the Swift `PayrollCalculator` struct, and changes to the payroll *math* should still be checked against the Swift source. It is **not** a product roadmap or a design authority. The web app has deliberately moved past it — Final Report email and show locking, payroll presets, show-wide day rates, the permissions model, multi-user orgs, org-wide rounding, dollar-free crew timesheets — none of which exist in iOS. "iOS doesn't do it that way" is not a reason to reject a design, and "iOS doesn't have it" is never a reason not to build something.

Dan (the developer) has no professional dev background — so explain the *why* in plain language, skip unexplained jargon, and lead with a recommendation rather than a menu of options. Claude writes the code, working directly in this repo via Claude Code (file read/write, git, SQL).

## Tech stack

- Next.js 16.2.10 (Turbopack, App Router), TypeScript, React 19
- Supabase (PostgreSQL + RLS + Auth)
- Tailwind CSS
- `@react-pdf/renderer` for PDF export
- `qrcode` for the crew-clock venue QR (SVG, generated in the browser from `window.location.origin`)
- Hosting: Vercel (Hobby plan, 100 deploys/day)

## Live URLs

- Production: https://crewtracker.app (primary public domain; `www.` 308-redirects to apex). `crewtracker-lime.vercel.app` is the underlying stable Vercel origin — still valid, and used by the keepalive check and `vercel inspect`/CLI.
- GitHub: Wood-and-Waves/crewtracker
- Supabase project ref: `nfrvxkwemtittrqboebl`

## How we work

- Read the actual current file before editing it — never guess at existing code.
- **Prefer targeted edits over whole-file rewrites.** A rewrite turns a three-line change into an unreadable diff, forces every unrelated line to be reproduced from memory (which is how code gets silently dropped), and throws away the way a targeted edit *fails loudly* when the text doesn't match — the main defence against acting on a stale read, which Dropbox sync has caused in this repo before. Rewrite a whole file only when genuinely restructuring it.
- Always run `npm run build` before considering a change complete; fix errors before moving on.
- Commit messages: clear, one line (e.g. `Fix invite RLS: move org invite creation to server-side admin API route.`).
- **When asking to commit or push, state the blast radius in the same sentence.** Dan approves far faster when he doesn't have to infer what a change can reach. Say the branch AND whether it touches customers — *"Commit to `scheduling` — preview only, crewtracker.app untouched"* vs *"Push to `main` — this deploys to the live site."* Two things make that sentence non-obvious, so spell them out rather than assuming: a commit is **local** until pushed and is not "to" any server, and a branch is not a database. Production deploys only from `main`; every other branch builds a preview against the **dev** database. If a change also touches a database, name which one (dev, or `--prod`) in the same breath — that is a separate axis from the branch, and it is the one that can destroy real data.
- Concise, list-based responses during **active coding**. Design and trade-off conversations are the opposite: they want prose and reasoning, not a terse menu of options. When Dan is choosing a direction, explain the choices in plain language and say which one you recommend and why — a list of jargon-labelled options is not a substitute for an explanation. Ask only when a real decision is needed; make routine calls yourself.
- When setting up multi-step infrastructure (auth, tooling, etc.), Dan prefers going one step at a time and confirming each works before moving to the next, rather than being handed a full checklist up front.
- Surface errors instead of failing silently. This has bitten the project before: RLS gaps that silently blocked saves, updates that "didn't take" with no visible error.
- If a new table is added, don't assume RLS policies exist — check `pg_policies` before assuming a feature "should just work." The schema was originally built SELECT-only in several places and INSERT/UPDATE/DELETE policies had to be retrofitted per table as features hit walls.

## Local tooling (set up — use it, don't ask Dan to paste things)

- **git push** works directly from here — credentials are cached via `git config credential.helper store`. No need to hand commits to Dan for GitHub Desktop anymore.
- **Two databases. `.env.local` points the app and the SQL tools at DEV by default.**
  - **Production** — Supabase project `nfrvxkwemtittrqboebl`, owned by Dan's Wood-and-Waves login. What Vercel serves. Real customers eventually.
  - **Development** — project `oeflzwgtrkgjuvjdcwnv` (`crewtracker-dev`), owned by a *separate* Supabase login because the free-project limit is per account, not per organization. Built from `scripts/sql/schema.sql` and filled by `npm run db:seed`. Holds generated fake data only — never a copy of production, so real crew names, phones and rates can't land here.
- **Direct SQL access**: `npm run db:sql -- path/to/file.sql` runs against **dev**. Production requires an explicit flag: `npm run db:sql -- --prod path/to/file.sql`, which prints a `⚠ PRODUCTION` banner with the project ref first. Every run names the database it connected to, so the target is never something to infer from context. (Wraps `scripts/run-sql.mjs`, a thin `pg` client; `DATABASE_URL`/`DATABASE_URL_PROD` are Supabase "Transaction pooler" strings — the "Direct connection" host is IPv6-only and won't resolve here.)
- **Backups stay pinned to production** regardless of where the app points: `npm run db:dump` / `npm run db:schema` read `DATABASE_URL_SESSION_PROD`. Both print which project they dumped.
- **Env var convention: unsuffixed is DEV, `_PROD` is production.** `DATABASE_URL` / `DATABASE_URL_SESSION` are dev (transaction and session poolers); `DATABASE_URL_PROD` / `DATABASE_URL_SESSION_PROD` are production. Anything touching production takes an explicit `--prod`.
- **Schema changes go through migrations — `npm run db:migrate`.** Numbered files in `scripts/sql/migrations/` are applied in filename order, exactly once per database, each in a transaction, recorded in a `schema_migrations` table with a checksum. `--status` lists applied and pending; `--prod` targets production; `--baseline` records files as applied without running them (only ever right after building a database from `schema.sql`, which already contains them). **Editing an applied migration is refused** — the database still holds what the original did, so a new migration is the only honest fix. Write dev first, verify, then run `--prod`.
- **Rebuilding a database from scratch takes four steps, and `schema.sql` is only one of them.** Create the project with *"Automatically expose new tables" OFF*, then apply `schema.sql`, `out-of-schema.sql`, and `grants.sql` in that order. Two things `pg_dump --schema=public` structurally cannot capture, both of which fail **silently** — the restore reports no errors and the database simply stops enforcing something:
  - **Triggers anchored outside `public`**, even where the function they call is in `public` and dumps fine. `ensure_rls` (force-enables RLS on every new table) and `on_auth_user_created` (creates the `profiles` row for a new login) are both this shape. Without the second, signing up produces a login with no profile. Both live in `scripts/sql/out-of-schema.sql`.
  - **Revoked privileges.** `pg_dump` emits GRANTs computed against Postgres's built-in default, so a REVOKE is an *absence* — and on Supabase an absence is inherited from `ALTER DEFAULT PRIVILEGES` rather than removed. The `day_rate` lockdown is written as an absence, so without `grants.sql` it silently doesn't exist in the rebuilt database. `npm run db:grants` regenerates it from production; re-run after changing any privilege.

  **`grants.sql` covers `service_role` since 2026-09-23, and did not before.** Supabase gave notice that **from 30 October 2026 a new table in `public` gets no automatic Data API grant** — until then `ALTER DEFAULT PRIVILEGES` handed every new table to anon, authenticated AND service_role the instant it existed, which is why this file never had to name the third one and a rebuild worked anyway. After that date a database rebuilt from `schema.sql` would come back with tables the SERVICE ROLE cannot touch — the crew clock, the digest and every admin route — failing the way everything in this file's remit fails: silently. Verified before the change that all 28 relations record an explicit `service_role` entry in `pg_class.relacl`, so the lines are read back from production rather than invented, and verified after by applying the regenerated file to dev: service_role reaches all 28 relations, `authenticated` still cannot see `day_rate` on `timecards` or `rate_cards`, and `rls.mts` stayed green. **A migration that CREATES a table must now grant it explicitly** — see `scripts/sql/migrations/README.md`; `anon` is almost never right, because this app's public routes read with the service role behind a token.

  Verified 2026-07-26 to reproduce production exactly: 15 tables, 43 policies, 17 functions, 12 public + 6 non-public triggers, 2 views, 23 indexes, 47 constraints, 7 event triggers, 208 table grants, 1390 column privileges.
- **Dev logins that exist** (dev database only, password `crewtracker-dev` on the three
  fixtures). One per ROLE in the show flow, because every one of them sees a different app:
  - `dan@theaudiosmith.com` — admin: builds shows, writes positions, names the PM, sends to scheduling.
  - `scheduler@example.test` — "Sasha Vine", scheduler ONLY (`can_manage_scheduling` +
    `can_edit_timecards`, no `can_edit_all_shows`, no admin). Added 2026-09-08 because the
    Scheduling screen is built for exactly this person and nobody had ever opened it as one.
    Verified: sees a SENT show's grid in full, gets a 404 on a show that was never sent, and sees
    only entitled shows in the Needs-scheduling queue.
  - `pm@example.test` — "Jordan Vega", a PM with no admin rights, so the PM INVITATION can be
    tested properly. Naming yourself as PM proves nothing: accepting is what grants access, and
    you already have it.
  - `crewtest@example.test` — the crew-side login, linked by email to the directory entry for
    **Alex Reyes** (migration 0028 links `crew_members.profile_id` by email). Until 2026-09-08 no
    crew row carried that address, so the crew screen had nobody to be and the path was untestable.

  A hand-made member also needs `profiles.active_organization_id` set — the invite flow does it
  (`lib/invite.ts`), so a fixture must too, or every page renders the "Almost there" card.
- **Dev browser sign-in**: `app/api/dev/login/route.ts` mints a session so a browser can be signed in for UI verification. Three independent gates — `NODE_ENV` must be development (Vercel builds everything, preview included, as production), the Supabase project must not be production, and `DEV_LOGIN_SECRET` from `.env.local` must match. Every rejection is a bare 404.
- **Vercel CLI**: installed globally (2026-08-03) and signed in as `dan-2811`; the repo is linked to `crew-tracker/crewtracker`. `vercel inspect crewtracker-lime.vercel.app` / `vercel ls crewtracker` check deployment status after a push instead of guessing whether a deploy succeeded. `vercel link` appends a managed `VERCEL_OIDC_TOKEN` to `.env.local` — that is normal, and it leaves the existing keys alone.
  - **`vercel env pull` cannot read the values back.** Every variable on this project is flagged sensitive, so the pulled file contains the literal string `[SENSITIVE]` in place of all five. Don't diff those placeholders against real keys and conclude anything — that produces a confident, wrong answer. Read values from the dashboard, or test behaviour directly.
- **Preview deployments point at the DEV database** — confirmed 2026-08-03 by opening a preview and seeing the seeded fake crew (Alex Reyes et al). Preview and Production hold entirely separate `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / anon key entries, so **production's service-role key is never in a preview build**, and a branch preview is safe to browse. It also means a preview exercises whatever migrations dev has — write and verify a migration on dev, and the preview proves it, before `--prod` ever runs. Branch preview URL: `https://crewtracker-git-<branch>-crew-tracker.vercel.app`, behind Vercel's own login.

## Design system — "Showbill" (replacing "Signal", build started 2026-08-04)

**The app wears Showbill everywhere** (transition from Signal completed 2026-08-06, in
production since the same day's cutover) — a full identity redesign Dan chose
through a mockup-reaction process (2026-08-03/04). Decisions, all locked with Dan and recorded in
auto-memory (`showbill-identity-decisions.md`):

- **Paper-first, ONE identity.** Light is the flagship: warm paper `#F9F4E5`, warm ink
  `#221E16` (both warmed 2026-08-07, twice — the first cut was a cool off-white that made the ink
  masthead read as black-on-grey; warming the ground took the edge off without softening
  the ink). Header chrome is `--surface-2` `#F2EBD8`, a shade off the paper. Verified AA at this
  warmth: ink 15:1, muted 5:1, accent 6.7:1 — push the cream much further and `--muted`
  on `--surface-2` (4.65:1 today) is the first thing to drop below AA.
  Dark is a faithful derivative (same document printed on black, ground `#121317`) reached via
  the existing app-wide toggle — **never a separate personality per screen**; Dan explicitly
  rejected the tracker defaulting dark while other pages are light.
- **Brand: "Crew Blue"** — `--accent` is `#2A52A8` light / `#4D8BFF` dark, evolved from the
  logo's original blues. The accent is reserved for ACTIONS; day-type tints carry data.
- **Day-type tint tokens** (`--day-travel/loadin/rehearsal/show`, exposed as `bg-day-*`):
  show-family days green, load-in amber, rehearsal violet, travel-family slate. Color is
  information, never decoration.
- **Squared geometry.** "Bubble-like, iOS forced to big screen" was the named disease. Radii
  tokens are now 2–3px; buttons are uppercase/bold, ghost buttons wear a 2px ink border;
  Showbill screens use ink mastheads and color-blocked table headers (see the Showbill synthesis
  artifact d8ba5dd8 for the reference mock).
- **Type:** Oswald (via next/font, exposed as the `font-display` utility) for mastheads,
  headings and small-caps labels; system stack for body; mono tabular for aligned digits.
- **Logo: Dan is redesigning it himself.** The old mark stays in place until his artwork lands;
  recolor mapping when it does: `#6699FF→#4D8BFF`, `#3366CC→#2A52A8` (his "Option A"), then
  regenerate `app/icon.png`, `favicon.ico`, `public/app-icon.png`.
- **Open Paper (2026-08-06, approved from a mockup before any code touched it).** Reviewing
  the B1 preview, Dan: *"I got hung up in the boldness of marquee and completely missed that
  it lives inside cards … No boxes is sooooooo much better."* Content sits directly on the
  paper ground; containers and panels are gone. Boundaries come from four devices, defined in
  `lib/panel.ts` and `components/ui/NumberedHead.tsx`:
  - **BAND** — a solid masthead strip (`bg-band text-band-ink border-b-2 border-ink`): a
    screen's title block, a room on the tracker. Ink slab on light, lifted strip on dark
    (`--band`/`--band-ink` tokens). **ONE solid band per screen.** The list screens
    (shows, directory, team) briefly had two — page title *and* table header — and Dan
    called it out 2026-08-07 ("why are they black now?"): stacked a hundred pixels apart
    they made the screen top-heavy. A data table's column header is now a LIGHT strip
    (`bg-surface-2` closed by `border-b-2 border-ink`). The tracker and Reports are the
    exception that proves the rule: their bands are per-room and per-day, one at a time
    down the page, so they never stack.
  - **RULE_MAJOR** — 3px ink rule closing a section or a table. `NumberedHead` renders it
    with a blue Oswald numeral where a screen's sections are a genuine sequence (New Show 1–4).
  - **Hairlines** (`border-line`) for rows *within* a unit. Weight must mean something —
    uniform hairlines everywhere was July's monotony bug.
  - **Whitespace** — units are separated by space plus the next band, never by an edge.
  What legitimately keeps a box: form fields (a printed form's fill-in boxes) and true
  overlays — dropdowns, dialogs, and in-place editors. Nothing else. `PANEL` is deleted
  from lib/panel.ts — nothing imports it anymore.
- **Build status (2026-08-06): every main screen has had its Open Paper pass** — tokens/
  primitives (B1), New Show (B2), tracker (B3, incl. the lit-next-key punch treatment and
  room masthead bands on both layouts), then shows list, reports, settings (incl.
  RulesetFields), directory, team, schedule. All native `<select>`s on those screens are
  `components/ui/Select` (the Showbill picker: squared field closed, ink-bordered paper-slip
  panel open, optional swatches, keyboard + typeahead). Day-type tints were re-cut to
  accent-weight chroma at Dan's request. **The card era is over in the main app**
  (2026-08-06, later that day): Edit Show, Edit Crew and the team member editor are ruled
  sections; every dialog and menu wears the paper-slip overlay (`border-2 border-ink
  shadow-edge`); the top nav is bg-bg (the chrome IS the paper — a white strip over the
  ground was Dan's "super white" complaint) and the bottom tab bar is a squared, ink-edged
  slab, not the old 26px pill. Still old-skin: the superadmin pages and the auth/invite
  splash screens (deliberate centered sheets; convert only if Dan asks).

## The previous system — "Signal" (2026-07-14/15), kept for layout rules that still apply

**2026-07-28 — cards are being retired.** Dan: *"I think I am about done with the 'cards' design. It is just too clunky with the cards of all different sizes."*

Read that literally: what is being killed is **several boxes side by side that are never the same height** — a grid of cards, each with its own edge, raggedly bottomed against its neighbour. It is the *plural* that was clunky, not the border. The replacement inside a screen is **ruled sections**: small-caps headings, hairline rules, content at full width, rows label-left / control-right with a `border-b border-line` between them.

**Container doctrine — SUPERSEDED 2026-08-06 by Open Paper (see the Showbill section above).** This paragraph is on its third revision, each at Dan's explicit direction, and the history is kept so it doesn't read as churn: **July** killed the *grid of ragged cards*; **2026-07-29** blessed one container per screen plus per-unit panels (each tracker room boxed, each Reports day/person boxed — because a room boundary is a live error surface); **2026-08-06** removed enclosure entirely — the paper is the page, and the room boundary is now a masthead BAND, a *stronger* edge than any 1px frame was. Do not "bring a screen into line" with containers or panels: a screen still wearing them is awaiting its Open Paper pass, not the standard. Two practical notes that survive the transition: the horizontal inset goes on the rows/bands **inside** a unit, never on a wrapper, so rules run edge to edge; and the tracker room block must never get `overflow-hidden`, because `RoomActionsMenu` opens a dropdown out of it and clipping would cut the menu off. Summaries and view controls (the tracker's stat strip, Reports' Master Summary, tabs) still sit above the content they govern.

Converted in the Signal era (historical record): the **shows list** (a real table), **New Show** (a full page), the **tracker** (header strip instead of a left rail, one line per crew member), **Settings** (a left nav, one section at a time), and **Reports** (Master Summary as an inline stat strip, By Day and By Crew as one shared ruled table). Still on cards: the admin screens (Team, Edit Crew, Edit Show). `components/ui/Card` still exists but under Open Paper it is legacy — don't reach for it in new work; boxes belong to form fields and true overlays only.

**No fixed-position dialogs for editing.** An editor that covers the thing you are editing is the pattern being removed. Cell editors, pickers and the payroll-preset editor all open **in place, below** what they belong to. `fixed inset-0` overlays remain fine for genuine confirmations.

**Terminology: it is a POSITION, never a "call".** In this industry a call is a TIME ("call is 8am"), so using it for a list of required roles collides every time. The database table is still `crew_call_positions` and the components are still `CrewCall*` — renaming those is a migration for no user-visible gain — but **every user-facing string says positions**.

The app was fully redesigned from the original pure-black/zinc/iOS-blue look to a direction called **Signal**: near-true-black (light theme also fully supported, both first-class), bold white headers, the brand's electric blue as the sole accent, no glow effects (tried in an early mockup round, Dan rejected it — use a crisp `ring-1 ring-inset ring-accent` instead), minimal monospace (tried "everywhere," Dan found it too techy — reserve mono for places digits must align in columns).

**The browser's own chrome follows the theme** (2026-09-08). `:root` sets `color-scheme: light`
and every dark block sets `dark`, so scrollbars, focus rings and the native date/time pickers are
painted dark on a dark screen instead of arriving as a bright slab (Dan, seeing the Scheduling
grid's scroll bar: *"Can the scroll bar be improved in dark mode?"*). On top of that,
`.paper-scroll` in globals.css gives a scroll area a thin token-coloured thumb on no track at all
— `--scroll-thumb` / `--scroll-thumb-hover`, defined in all four theme blocks. Use it on any new
scroll box; `color-scheme` alone is the fallback everywhere else.

**Everything is token-driven — never hardcode a color.** Tokens live in `app/globals.css` as CSS variables (`--bg`, `--surface`, `--surface-2`, `--ink`, `--muted`, `--line`, `--accent`, `--accent-ink`, `--accent-wash`, `--ot`, `--good`, `--danger`, `--radius*`), mapped into Tailwind v4's `@theme inline` so they're usable as ordinary utilities: `bg-surface`, `text-ink`, `text-muted`, `border-line`, `text-accent`, `rounded-card`, `rounded-field`, `rounded-pill`. Light values are the `:root` default (media-query fallback via `prefers-color-scheme: dark` for the dark values); an explicit `data-theme="light"|"dark"` on `<html>` (set by `components/ui/ThemeToggle.tsx`, persisted to `localStorage['ct-theme']`, applied pre-paint by `components/ThemeScript.tsx` to avoid a flash) overrides the media query in both directions. **If you introduce a new color, add it as a token in globals.css, not as a one-off Tailwind class** — that's the whole point of the system Dan asked for, so future restyles are a one-file edit.

**A MENU THAT OPENS FROM INSIDE A SCROLL BOX IS RENDERED OUT OF IT** —
`components/ui/AnchoredPanel.tsx`. It portals to `document.body`, positions itself `fixed`
against the anchor's rect — MEASURED rather than estimated: below if it fits, above if not,
clamped to the viewport either way — and follows the anchor on scroll and resize.

This replaced three goes at the same bug, and the sequence is the lesson. `useDropDirection`
opened a menu UP when the last ROW had no room below (2026-09-08). It became `useMenuPlacement`
and learned RIGHT-alignment when the last COLUMN had none beside it (2026-09-15). Then a menu on
the FIRST row was clipped at the bottom, because the height the hook was handed was a guess and
the menu had since grown an item. Dan: *"Its better, but the menu is still falling off. Is it
possible to show it all?"* Each fix moved the failure to another edge, because the panel was
still a child of the box doing the clipping. **Both hooks are deleted** — do not reintroduce a
guessed panel size.

**This is not the fixed-position editor the design rules forbid.** That rule is about a dialog
COVERING the thing being edited; this stays pinned to its chip and covers only the grid behind it.

**A portalled panel cannot use `lib/useDismiss`**, which closes on a click outside ONE ref: the
panel is not inside the anchor's wrapper, so every click on a menu item would read as outside and
close the menu on mousedown before it fired. AnchoredPanel owns its dismissal and counts the
anchor as inside, so the chip's own toggle is not fighting it.

The older note, kept because the reasoning still applies to anything still positioned in flow:
menus sit at
`z-50`, above the grid's sticky day header at `z-30`: equal z-indexes paint in DOM order, so the
PM chip's menu, opened from the strip ABOVE the grid, was disappearing behind it.

**Anything that opens closes on an outside click or Escape** — `lib/useDismiss.ts`, added
2026-09-08 (Dan: *"It is normal to click outside a dialogue box and have it go away. This one
forces me to click cancel"*). It listens on `mousedown`, not `click`, so pressing another menu's
trigger closes this one and opens that in a single press. `ui/Select` and `ui/AccountMenu` keep
their own hand-written copies — they work and their effects are tangled with keyboard navigation
— but every new menu, chip menu or in-place editor uses the hook. In use: `BookingStatusChip`
(menu and the removal question), `PmStatusChip`, `RoomActionsMenu`, and the Scheduling screen's
fill picker.

**Reusable primitives** in `components/ui/`: `Button` (variants: primary/ghost/danger), `Chip` (tones: neutral/live/ot/good/danger — semantic status color, kept separate from the brand accent), `Toggle` (squared on/off switch, replaces native checkboxes everywhere), `Select` (the Showbill picker — replaces native `<select>` everywhere; zero native selects remain in the app), `NumberedHead` (numbered section head on a 3px rule), `ThemeToggle`, `AccountMenu`, and legacy `Card` (splash/onboarding/superadmin only — never new work). The old `Dropdown` primitive is deleted; `Select` is its replacement. Compose new UI from these rather than writing raw styled `<button>`/`<div>` markup.

**One deliberate exception to the token rule:** `lib/reportPdf.tsx` uses literal hex colors. `@react-pdf/renderer` renders outside the browser, so CSS variables don't exist there, and a PDF is a fixed document with no light/dark mode to respond to. Don't "fix" it into tokens.

**Responsive nav, not just responsive layout:**
- **≥1024px** (landscape iPad + desktop): `AppShell.tsx` renders a sticky **top nav bar** (logo, Shows/Directory/Settings links, theme toggle) — a mouse-driven desktop experience, not a shrunk sidebar.
- **<1024px** (portrait iPad + phone): top nav hides, a **fixed bottom tab-bar** (`position: fixed`, stays pinned while content scrolls) takes over — an app-like phone experience.
- **Not every screen is phone-first. New Show is a laptop screen** — Dan, 2026-08-03: *"I don't think that the show creation page will be used as much on the phone. Maybe an iPad. But mainly laptops."* This is the screen where somebody sits down and builds a run, so verify it at 1440×900 with a LONG run (20 days) before calling it done. Optimising it for 375px produced a real regression: day types one row per day made the page 1943px tall and pushed the positions grid nearly two screens down. The tracker is the opposite — that one is used on-site, on a phone, in the dark.
- **Desktop screens restructure, they don't just stretch mobile layouts.** Directory becomes a real data table with search on desktop, collapsing to tappable rows below 1024px. Settings goes two-column (Personal + Org side by side, AV Roles full-width) on desktop. Same principle applies to any future screen that feels sparse when simply widened.
- **Settings' section list is a sideways-scrolling strip below 1024px, and anything past the
  fourth tab is off the edge with nothing saying so.** "Companies" — the ONLY company switcher on
  a phone, since `AccountMenu` is desktop-only — was appended last and therefore invisible on the
  device where it is the one tab somebody hunts for (Dan, 2026-09-09: "How do I change my
  organization on my phone?"). It is now inserted SECOND, keeping Personal as the landing
  section. Anything added to that list needs the same thought: last means hidden on a phone.
- Any screen with a floating fixed-position action button (e.g. Edit Show's "Save Changes" pill) must clear the bottom tab-bar's position below 1024px — use an offset like `bottom-24 lg:bottom-6`, don't let two fixed-bottom elements collide.

**The tracker console's punch table** (`TimecardRow.tsx` + the room block in `shows/[id]/page.tsx`) is a genuine ruled grid on desktop (`lg:grid-cols-[...]`, shared between the header row and every crew row via `lib/trackerLayout.ts`), collapsing to labeled per-field cards on mobile. This replaced free-floating pill buttons after Dan's first-round feedback that times weren't visually separated.

**THE DAY ARROWS PREFETCH THEIR NEIGHBOURS, AND THE ARROW SAYS WHEN IT IS WAITING**
(`components/DayLink.tsx`, 2026-10-05; Dan: "so much hesitation while switching between
days"). A day switch is a full server render of the tracker (~0.5 s warm, more on venue wifi),
and `?day=N` is the same route with a different search param — so the page's loading boundary
was already mounted and nothing on screen moved until the render landed. Both trees' arrows are
now `DayLink`: the two neighbouring days are `router.prefetch`ed in FULL when a day opens, so
the click lands at once (measured: zero requests, new day on screen in under 100 ms), and
`useLinkStatus` dims and pulses the arrow while a cold day loads. Two things it does on purpose.
**It is `router.prefetch` from an effect, not the Link's own prefetch**: a Link re-prefetches
the instant a `router.refresh()` lands, and the tracker refreshes after every punch — measured
as three server renders racing each other per punch, the refresh that paints the punch taking
700 ms instead of 400. The effect re-prefetches too, but TWO SECONDS after the refresh, from
`onInvalidate`, so the refresh has the connection to itself and the arrow is still warm by the
time anybody reaches for it. **Every other link on the tracker stays `prefetch={false}`** —
the 23-render storm of 2026-10-04 is why. The same change folded two of the tracker's four
database waves into the first: the organization's rounding comes embedded in the show, the
positions check and the rates no longer wait for the caller, and when the URL names the day
(every arrow click, every post-punch refresh) the punches are found by day NUMBER through
`timecards → rooms → work_days` and go out in wave one as well.

**THE DATE IS A CONTROL TOO: tap it and the show's days drop under it** (`components/DayPicker.tsx`,
2026-10-15; Dan: "a clean way to have a date picker here. This way, I don't have to click through
all the days to get to the beginning or the end"). A paper-slip list, one row per day — day number,
date, the day's tint square — the current day marked, rows are links to `?day=N`, portalled through
`AnchoredPanel`. **A list, not a calendar**: a show has 2–20 days and a calendar offers thirty of
which four are real. **No activity words on the rows**: "Show · Load-out · Travel" crowded the date
in the mockup (Dan: "the activities is too long sometimes"); the square is the same tint the header
wears and the words ride on the row's title. The arrows stay, centred on the cluster as before. Both
trees; the crew screens' arrows (`?d=`) do not have it yet.

**The tracker renders ONE of its two trees, chosen by a cookie (2026-09-06).** The desktop grid
and `MobileRoomTracker` are separate trees, and until then the server rendered both on every
request and hid one with CSS — `display:none` hides paint, not work, and two-thirds of a tracker
response was markup for the tree the viewer could not see, hydrated on every punch's refresh.
`components/LayoutCookie.tsx` writes `ct-layout=desktop|mobile` from `matchMedia` and the page
renders only that side; with no cookie (first visit) it renders both, so nothing flashes. The
`hidden lg:grid` / `lg:hidden` classes stay on both trees on purpose — they are the fallback, and
the repair when a stale cookie names the wrong side (the component refreshes once). If the `lg`
breakpoint ever changes, `LAYOUT_QUERY` in `lib/trackerLayout.ts` must change with it.

**Safari gotcha, current: `input[type="time"]` has an intrinsic min-width that BEATS `w-full`.**
Driven by font size, so the bigger the field the worse it gets — the crew clock's `text-3xl`
picker rendered wider than its own dialog and hung off the right edge on a real iPhone while
fitting fine in Chromium. `min-w-0` is the fix (plus `max-w-full` as a belt); every
`input[type="time"]` in the app now carries it. Verified by measuring the field's right edge
against its dialog's, not by eye.

**Known Safari gotcha (now historical — zero native `<select>` elements remain; `components/ui/Select` replaced them all 2026-08-06, which sidesteps both bugs by construction).** Kept in case a native select is ever reintroduced: `<option>` needs explicit `className="bg-surface-2 text-ink"` or its text is invisible against a dark background in Safari, and iPad Safari has a hydration bug that duplicates `<option>` elements in a controlled `<select>` — fix is a `key` prop on the `<select>` tied to a stable identifier of the options list so React remounts instead of patching in place. Prefer just using `Select`.

**Logo:** `components/Logo.tsx` now renders the **real** CrewTracker mark (dropped in 2026-07-15) — two fixed blue tones (`#6699FF` / `#3366CC`), not `currentColor`, so it's already designed to sit on both light and dark backgrounds as-is rather than needing theme-aware recoloring. It has no intrinsic width/height (the source SVG has no `width`/`height` attrs, just a `viewBox`), so the component defaults to `w-7 h-7` internally and every call site should pass `className` to override when a different size is needed (login/invite use `w-12 h-12`) — **don't render `<Logo />` bare**, it'll fall back to the browser's oversized default if the default class is ever removed. `app/icon.png` and `app/favicon.ico` are also the real assets now (Next's file-based icon convention — no manual `<link>` tags needed). A duplicate lives at `public/app-icon.png` purely so the marketing page can reference it via a normal `<img>`/`next/image` src, since `app/icon.png` isn't reliably a stable public URL.

## File structure

```
app/
  page.tsx                     — public marketing landing page (logged-in visitors redirect straight to /dashboard); styles scoped via page.module.css so they can't leak into the app
  icon.png / favicon.ico       — real app icons (Next's file-based convention, auto-wired)
  join-beta/page.tsx           — "Join the Beta" interest form (emails Dan via Resend, writes nothing to the DB)
  terms/page.tsx               — PUBLIC terms of service, noindex, no account needed (2026-09-16)
  privacy/page.tsx             — PUBLIC privacy policy, same shape. Both render lib/legalDocs.ts
  auth/callback/route.ts       — OAuth callback; also finalizes invite acceptance
  auth/reset-password/page.tsx — sets a new password after a recovery-link redirect
  dashboard/
    layout.tsx                 — wraps dashboard pages in AppShell
    page.tsx                   — the shows list (masthead band + open table); onboarding fallback if no org
    directory/page.tsx         — Crew Directory list
    directory/[crewId]/page.tsx — Edit Crew Member
    team/page.tsx              — org member list (admin)
    team/[userId]/page.tsx     — per-user role + permission editor, gated on can_manage_users
    shows/[id]/page.tsx        — Show workspace: day nav, room columns, tracker console
    shows/[id]/edit/page.tsx   — Edit Show: info, timezone, financials toggle, full payroll ruleset, Crew Clock links
    shows/[id]/clock/print/page.tsx — printable venue QR sign (AppShell chrome is print:hidden)
    shows/[id]/edit?handoff=1   — the same page with the send-to-scheduling confirm already open ("Create show and send to scheduler")
    shows/[id]/schedule/page.tsx — THE SCHEDULING SCREEN: rooms down, days across, every cell a
                                  position with its answer; the strip, and the definitions editor under it
    shows/[id]/reports/page.tsx — By Day / By Crew, Master Summary, CSV/PDF export, Send Hours, Final Report
    shows/new/page.tsx          — create a show: details, payroll preset, and the rooms×days positions grid
    shows/import/page.tsx       — IMPORT A SHOW FROM A CSV: details, days, rooms and crew with their travel legs, in one file (see "Importing a show" below)
    schedule/page.tsx           — the scheduler's work queue: shows sent to scheduling that still
                                  need hands. The shows x dates chart that used to sit under it was
                                  deleted 2026-09-08; see "Already built" below.
    settings/page.tsx           — personal prefs, org settings, AV Roles editor, payroll presets
  api/
    admin/create-invite/route.ts — server-side invite creation (service role, bypasses RLS)
    invite/accept/route.ts       — finalizes invite acceptance for password sign-in path
    clock/identify/route.ts      — trades a venue QR for one person's personal link (POST only)
    clock/punch/route.ts         — the public punch write; owns every rule the DB doesn't (POST only)
    pm/invite/route.ts           — name / clear / re-invite the PM, and record that they accepted (session; the shows UPDATE policy is the authorization)
    pm/accept/route.ts           — the PM accepting from the page's button (public, POST only, rate-limited); the emailed LINK accepts through the page itself
    pm/decline/route.ts          — the PM saying no, with an optional note to whoever named them (public, POST only, rate-limited)
    shows/send-to-scheduling/route.ts — sends a show to every member with can_manage_scheduling, or takes it back (replaced approve-call)
    crew/days-changed/route.ts   — emails the crew change notice; session, scheduling-gated, caller's RLS decides who's readable
    bookings/remove/route.ts     — takes somebody off a show from the status chip: show-wide, refuses on punches, offers to tell them
    digest/route.ts              — the evening staffing digest, one email per staffed show (GET, CRON_SECRET bearer, see piece C below)
    beta-signup/route.ts         — Join the Beta form submissions -> Resend
    reports/final/route.ts       — Final Report: renders CSV+PDF server-side, emails admin-designated recipients, locks the show
    keepalive/route.ts           — daily cron ping so Supabase's free tier doesn't pause (see Notes)
  clock/[token]/page.tsx       — PUBLIC crew clock: personal link punches, venue QR picks room then name
  pm/[token]/page.tsx          — PUBLIC PM invitation: one Accept button; nothing is granted until it is pressed
  invite/[token]/page.tsx      — invite landing page
  invite/[token]/InviteAuthForm.tsx — client auth form for invite flow
  login/page.tsx               — Google SSO + email/password + magic link + forgot-password link
  superadmin/page.tsx          — super admin panel
  superadmin/invite-org/page.tsx — generate new org invite links
components/
  AppShell.tsx                 — responsive top-nav (>=1024px) / fixed bottom tab-bar (<1024px)
  Logo.tsx                      — the real CrewTracker mark (see Design system above); never render it bare
  ThemeScript.tsx               — inline pre-paint script, applies saved light/dark theme with no flash
  ui/                           — Showbill primitives: Button, Chip, Toggle, Select, NumberedHead, ThemeToggle, AccountMenu, legacy Card
  AddRoomModal.tsx               — add room to a work day (optionally all remaining days); blocks duplicate room names on the same day
  RoomActionsMenu.tsx            — rename/delete a room, plus an "Edit crew" panel (per-crew remove, role dropdown, day-rate edit)
  StaffRoomModal.tsx             — bulk staff crew into a room ("apply to all remaining days" defaults checked); role dropdown from av_roles, rate picker
  AddDayButton.tsx / CopyCrewButton.tsx — extend the show a day; copy the previous day's roster into an empty room
  TimecardRow.tsx / TimeEntryModal.tsx — punch rows + manual time entry w/ chronology validation; TimecardRow renders as a ruled grid row on desktop, a labeled card on mobile
  BatchPunchBar.tsx / BatchTimeModal.tsx — room-level batch punch actions and batch time entry
  MobileRoomTracker.tsx          — the <1024px tracker layout
  LayoutCookie.tsx               — tells the server which tracker tree (desktop/mobile) to render, so it sends ONE
  DayLink.tsx / DayPicker.tsx    — the tracker's day arrows (prefetch the neighbours, pulse while loading) and the
                                  list behind the date (a row per day, tint square, no activity words), both trees
  DayActivitiesGrid.tsx          — one row per day, five toggles, the derived label; New Show holds it in state, Edit Show saves each toggle
  CrewDirectoryClient.tsx / EditCrewMemberClient.tsx — Directory goes to a real data table on desktop
  TeamListClient.tsx / EditMemberClient.tsx / PermissionsEditor.tsx / InviteTeammateModal.tsx — org member admin
  ImportShowClient.tsx           — the import page: parse in the browser, preview, then write through the caller's session in New Show's order
  EditShowClient.tsx             — all Edit Show fields batched into one Save button; Crew & Rates $ display respects Shoulder Surfer Mode; two-column on desktop
  RulesetFields.tsx              — the shared payroll-rule form, used by Edit Show and the presets editor
  PayrollPresetsEditor.tsx       — named org-level payroll presets (Settings)
  ExportCSVButton.tsx / ExportPDFButton.tsx — gated by financials permission
  SendHoursButton.tsx            — per-crew timesheet via Text / Share / Copy, hours only, never dollars
  CrewClockPanel.tsx / CrewClockSign.tsx — mint/copy/revoke crew clock links on Edit Show, and the printable venue QR
  PositionDefsEditor.tsx / PositionDefsSection.tsx — positions by kind of day: the controlled editor (New Show) and the self-saving Edit Show section with the Move / Keep / Release flags
  RoleSelect.tsx                 — the role dropdown that can ADD a role (saved to the org's av_roles, never to one show). NOT RolePicker.tsx, which is the positions grid's role-and-quantity line adder
  PmField.tsx                    — the production manager picker: an INVITATION on both New Show and Edit Show, with Invited/Accepted/Resend/"They accepted"
  PmStatusChip.tsx               — the PM's answer on the Scheduling screen, as a chip that IS the control (record it, resend, change the PM)
  SendToSchedulingButton.tsx     — sends a show to the scheduling queue or takes it back, in-place confirm (replaced HandoffToSchedulerButton)
  NeedsSchedulingList.tsx        — the schedule screen's queue: sent shows with open slots, replies waiting, or flags, oldest first; rows open the Scheduling screen
  ScheduleBoard.tsx              — the Scheduling screen's grid: a ruled row per position across the week; the Fill picker opens under the row it belongs to
  SlotFlagActions.tsx            — Move / Keep / Release for one flagged booking, shared by the grid's cells and Edit Show's list
  BookingStatusChip.tsx          — the answer chip: hidden once confirmed on the tracker, always shown and tappable on the Scheduling screen
  CrewChangeNotice.tsx           — the offered-never-forced "tell the crew whose days changed" bar, posted from PositionDefsSection, RoomActionsMenu and AddDayButton
  CrewHoursList.tsx              — a crew member's own days and hours, the second view on both crew screens (?v=hours)
  CrewNoticesBar.tsx             — the standing version of the same thing on the Scheduling screen: whose days changed and nobody told them, with Tell them / Already told them
  SendFinalReportButton.tsx / UnlockShowButton.tsx — end-of-show sign-off and the admin unlock
  ShowNav.tsx                    — the four screens of a show (tracker / Scheduling / Edit Show / Reports), the FIRST LINE of every one of them including the tracker, current marked; replaces the old "← Back to …" line
  GoogleSignIn.tsx               — Google's own account chooser, opened OVER /login so nobody is redirected to the Supabase address. Falls back to the redirect button without NEXT_PUBLIC_GOOGLE_CLIENT_ID or if Google cannot be reached
  OnsiteContact.tsx              — who the crew ring, on their own clock screen: name, number, and
                                  real `tel:`/`sms:` targets. Plain links, no JS, so they work before hydration
  LegalDocument.tsx / LegalShell.tsx — the hand-rolled markdown renderer for the terms and privacy text, and the frame around it (no AppShell: readers have no account)
  ArchiveShowButton.tsx / PersonalSettingsClient.tsx / OrgSettingsClient.tsx / AVRolesEditor.tsx — Settings goes two-column on desktop
lib/
  crewCall.ts   — position counting (summarizeCall/describeCallSize) + day scopes
  crewCallGrid.ts — the rooms×days call model, pure and unit-tested
  bookingEmail.ts / callHandoffEmail.ts / bookingInvite.ts — crew requests and the handoff
  bookingResponse.ts — recording a crew answer; the page's buttons and the email's Confirm button both go through it
  supabase/client.ts / server.ts / admin.ts
  payroll.ts    — TypeScript port of iOS PayrollCalculator
  punches.ts    — punch ordering/labels + chronology validation; formatPunchTime takes a use24Hour flag
  datetime.ts   — wall-clock <-> instant conversion in a named timezone (see Past incidents)
  reportCsv.ts / reportPdf.tsx — the CSV and PDF documents, as plain modules so the browser download
                  buttons and the server-side Final Report render the identical file. reportPdf takes
                  @react-pdf's parts as an argument so it works in both environments.
  timesheet.ts  — per-crew plain-text timesheet for SendHoursButton (deliberately dollar-free)
  clockLinks.ts / clockSession.ts — clock link URL + expiry (pure, tested) and the service-role
                  reader for the public page; clockSession never uses select('*')
  ruleset.ts    — payroll ruleset field list + the Continuous Time / Working Lunch mutual exclusion
  permissions.ts — role presets and permission metadata, shared by the team screens
  sessionResolve.ts — PURE: which company a login is acting in and what it may do, from
                  the profile + ALL its memberships read in parallel (2026-10-04); tested in
                  schedule.mts. session.ts is server-only and cannot be imported by a test
  timezones.ts  — the one shared timezone list (New Show and Edit Show used to disagree)
  csv.ts        — a real RFC 4180 reader (quoted commas and line breaks, CRLF, BOM); the Directory's split(',') importer is NOT one
  showImport.ts — PURE: the CSV → a plan of show, days, rooms and crew, with errors and warnings by row; buildTemplateCsv()
  crew.ts       — crew-member helpers
  phone.ts      — phone formatting/normalisation
  invite.ts     — acceptInvite(): finalizes invite, seeds default av_roles for new orgs
  trackerLayout.ts — shared grid template for the tracker console punch table (kept out of a 'use client' file on purpose, see Past incidents)
  rateLimit.ts  — the throttle for the three public write routes; counters live in the database (0025)
  sendEmail.ts  — the one door every email leaves through; redirects to DEV_EMAIL_TO off production
  siteOrigin.ts — the origin for every link the app EMAILS; fixed per environment, never the Host header
  cn.ts         — tiny classnames-joiner helper used across the ui/ primitives
  legalDocs.ts  — THE canonical terms and privacy text (TERMS_MD / PRIVACY_MD). The pages
                  render it and `npm run legal` writes docs/legal/DRAFT-*.md FROM it, so the
                  page and the file can never drift. Edit here, never the .md
  dayActivities.ts — what the show does each day: five activities, any set; label and tint DERIVED; the legacy day_type mapping (fromLegacy/toLegacy). lib/dayTypes.ts is a shim over it.
  positionDefs.ts — positions "by kind of day": the browser twin of sync_position_slots() (defWants/derivedCounts/describeDefDays), so New Show previews slot counts before the show exists
  pmInviteEmail.ts / pmInvite.ts — the PM invitation and "they declined" emails, and the service-role loader plus acceptPmInvite/declinePmInvite behind the public page; explicit columns, never select('*')
  schedulingQueue.ts — the Needs-scheduling list: summarizeQueue (pure) + fetchSchedulingQueue, scoped by the caller's RLS
  useDropDirection.ts — open a menu upward when the scroll box below it has no room
  useDismiss.ts — close on an outside click or Escape; the shared version of a pattern Select and AccountMenu each wrote by hand
  scheduleBoard.ts — the Scheduling screen's model: buildBoard turns rooms x days x slots x bookings x flags into POSITION LINES (a row per position, running the width of the show), plus describeBoard's counting rules. Pure, unit-tested.
  readyEmail.ts / showReadiness.ts — the "fully staffed" email to the PM (compressDays/buildReadyEmail/sendReadyEmail) and the ONE gate that decides whether to send it (maybeSendReadyEmail)
  staffingEvents.ts — logStaffingEvent(): best-effort, never throws, the digest's diary
  finalReportEmail.ts — the Final Report's words, extracted from its route so it can be
                  read and previewed like every other message
  crewHours.ts  — a crew member's own run with hours: summarizeCrewHours (pure) and
                  loadCrewHours, behind CrewHoursList. Hours only, never money
  crewNotices.ts — who has not been told their days changed: the notifiable kinds,
                  summarizeUntold (pure) and fetchUntold, behind CrewNoticesBar
  digestEmail.ts  — the evening digest's copy (describeEvent, sendDigestEmail)
  daysChangedEmail.ts — the crew change notice's email (sendDaysChangedEmail)
proxy.ts        — auth middleware (protects all routes except /login, /auth/*, /invite/*, /join-beta, /book, /clock + /api/clock, /pm + /api/pm/accept, /api/digest, /terms, /privacy, the keepalive cron, and exactly "/")
scripts/
  run-sql.mjs   — runs a .sql file; dev by default, --prod for production (npm run db:sql)
  db-dump.mjs   — pg_dump wrapper, always production (npm run db:dump / db:schema)
  db-grants.mjs — regenerates sql/grants.sql from production (npm run db:grants)
  db-migrate.mjs— applies sql/migrations/ in order, once each (npm run db:migrate)
  db-seed.mjs   — fills a DEV database with generated fake data (npm run db:seed)
  dev-set-password.mjs — sets a DEV account's password when the generated one is lost
  legal-export.mts — writes docs/legal/DRAFT-*.md FROM lib/legalDocs.ts (npm run legal).
                  One direction only: the code is the source, the files are the output
                  (npm run dev:password -- <email> '<password>'). Service role, so it needs
                  no old password — which is why it refuses the production ref, no override.
  test/         — `npm test` runs all four in order; each is plain Node with a tiny check()
                  helper, no framework. 764 assertions as of 2026-10-28
                  (payroll 42 + schedule 464 + clock 127 + rls 131), plus import 67 since 2026-11-06.
    payroll.mts   — the calculator, against the Swift original (npm run test:payroll)
    schedule.mts  — date arithmetic, the call grid, canUseScheduling, the scheduling queue,
                    the ready email, and the crew-days-changed copy (npm run test:schedule)
    clock.mts     — crew clock URLs/expiry, the Slack list, roundWallTime, and the
                    two-check punch guard (npm run test:clock)
    import.mts    — the CSV reader and the show-import planner against hand-written files,
                    including Excel's re-saved shape (npm run test:import)
    rls.mts       — real anon/authenticated sessions against DEV; the ONLY test that can
                    catch an RLS bug, since db:sql bypasses RLS (npm run test:rls). Since
                    2026-09-06 it has a non-admin ASSIGNED PM fixture (dave) — before that,
                    every fixture either saw all shows or was in another company, so the
                    show_assignments branch of the shows policy was never exercised.
    alias-loader.mjs — resolves `@/` imports so the .mts files can import from lib/
    send-all-emails.mts — SENDS all eleven to DEV_EMAIL_TO (`npm run email:all`, or
                    `-- 5 7` for just those). Refuses against production. The only way
                    to see the HTML as it arrives on a phone.
    preview-show-emails.mts — prints every show-flow email (`npm run preview:emails`) —
                    the handoff, the ready email, the digest, and the crew days-changed
                    notice — without sending one, for reading the copy over
  sql/
    schema.sql       — generated baseline; the shape of the database. Do not hand-edit.
    out-of-schema.sql— generated; triggers pg_dump --schema=public can't see
    grants.sql       — generated; revoke-then-grant, carries the day_rate lockdown
    migrations/      — numbered changes applied by db:migrate. Append only; never edit one that ran.
                       0011 schedule indexes · 0012 crew_call_positions + booking_status
                       0013 scheduler_id/call_approved_at · 0014 booking_invites
                       0015 work_days.day_type + its UPDATE grant AND policy (both halves or the
                       silent-success bug returns) · 0016 eighth day type (show_load_out)
                       · 0017 scheduling module (organizations.scheduling_enabled +
                       memberships.can_manage_scheduling + the guard trigger)
                       · 0018 crew clock (clock_links + punches.source/created_by/source_link)
                       · 0019 punch writes require can_edit_timecards (+ is_own_timecard,
                       the placeholder second door for future crew logins)
                       · 0020 timecard writes require can_edit_timecards (same hole, table
                       above; add_show_day runs as the caller so Add Day is covered by a test)
                       · 0021 every RLS helper call wrapped as (select fn()) — the speed fix
                       · 0022 indexes on the columns the policies filter by
                       · 0023 show_id denormalized onto rooms/timecards/punches, kept true by
                       BEFORE triggers; every policy under a show becomes one level deep.
                       WRITES EXISTING ROWS (backfill) — backup first, then db:grants AND
                       db:schema after.
                       · 0024 the mechanical sweep: every remaining bare helper call wrapped;
                       positions/rulesets/rate-card write rules one level deep
                       · 0025 rate_limits table + rate_limit_hit() for the public routes
                       · 0026 timecard_day_rates learns the scheduler_id arm
                       · 0027 timecards.absence (no_show|cancelled) + cancellation_pay_percent
                       on payroll_rulesets/payroll_presets; column grant on timecards
                       · 0028 crew_members.profile_id — the login link, by email, one company
                       (WRITES existing rows: the backfill links matching entries)
                       · 0029 show_crew_access + my_pm_show_ids/my_crew_member_ids, real
                       is_own_timecard, PM-side/crew-side policies
                       · 0030 the same policies rewritten to short-circuit cheaply
                       · 0031 guard_show_unlock + the finalized-write message
                       · 0032 work_days.activities (a SET of five), backfilled from day_type,
                       which stays as a trigger-maintained mirror both ways; column grant
                       · 0033 editing a day requires can_edit_timecards (0015's policy
                       checked only visibility — a view-only member could retag days)
                       · 0034 position_defs (a role, for these kinds of day) + derived slots
                       via sync_position_slots() + position_slot_flags; the PM invitation
                       (shows.pm_*, pm_invites, show_assignments.source). Writes NO existing rows.
                       · 0035 the scheduling queue: shows.sent_to_scheduling_at/_by +
                       ready_email_sent_at; the can_manage_scheduling-and-sent arm of every
                       shows/timecards/punches visibility rule and timecard_day_rates;
                       staffing_events; extend_all_day_positions(); position_slot_flags learns
                       crew_member_id. WRITES EXISTING ROWS (backfills sent_to_scheduling_at
                       from call_approved_at).
                       · 0036 staffing_events INSERT requires can_edit_timecards (0035 let any
                       viewer of a show — crew-side logins included — write digest lines);
                       extend_all_day_positions() keeps the person's booking_status. No rows.
                       · 0040 staffing_events.crew_told_at: whose days changed
                       without the crew being told, read by the Scheduling
                       screen. WRITES EXISTING ROWS (backfills every existing
                       event as told, so the screen does not open on a year of
                       history nobody can act on).
                       · 0039 pm_invites.declined_at / declined_note: a PM's
                       decline is RECORDED rather than deleting the invitation,
                       so the email's Decline button can be definitive and still
                       reversible, and a note can follow it. No rows.
                       · 0038 colleagues can see each other's NAMES:
                       shares_my_organization() (SECURITY DEFINER) replaces the
                       memberships subquery inside the profiles SELECT policy,
                       which under the caller's own RLS matched only their own
                       row — so a non-admin could read exactly one profile,
                       their own. Permissions stay admin-only. No rows.
                       · 0041 shows.onsite_contact_name / _phone: who the crew
                       ring, shown as tappable Call and Text on the crew clock.
                       `shows` is TABLE-granted so the columns inherit their
                       grants — no column grant, unlike timecards. No rows.
                       · 0045 a DETACHED slot (position_def_id null) leaves with its
                       person: AFTER DELETE on timecards drops the slot once nobody live
                       is left on it. WRITES EXISTING ROWS (deletes every open detached
                       slot — 5 on production, all TxDOT; 218 seed-era ones on dev).
                       · 0037 sync_position_slots() makes a slot's role follow its definition;
                       deleting a definition drops its UNFILLED slots first (BEFORE DELETE
                       trigger — the FK's set-null used to orphan them as "legacy" slots the
                       sync then ignored, so a removed position kept counting). No rows.
                       ALL applied to BOTH databases (0018–0020 shipped
                       2026-09-05, 0021–0027 2026-09-06, 0028–0037 2026-09-07,
                       0038–0039 2026-09-08, 0040 2026-09-09, 0041
                       2026-09-20). Nothing is dev-only.
    applied/         — the 24 pre-migration-system scripts. Historical reference; never re-run.
    checks/          — read-only diagnostics (integrity sweep, policy checks). Safe to run anytime.
                       rls-cost.sql measures the hottest read and the punch UPDATE plan AS A
                       SIGNED-IN ROLE (`set local role authenticated` + a JWT claim), on dev or
                       --prod. It is the before/after instrument for any RLS or index change.
```

## Database schema

- `organizations` — id, name, created_at, timecard_rounding_minutes (default 1 = exact minute; 15/30 also valid), final_report_emails (comma-separated recipient list for the Final Report), default_cc_email. Has an UPDATE policy gated to `can_manage_users`. **`default_cc_email` is orphaned** — it predates the Final Report, which shipped using `final_report_emails` instead. It is still written by the Settings page but read by nothing. Wire it up or delete it; don't assume it does anything.
- `profiles` — id (= auth.uid), organization_id, full_name, email, base_role, use_24_hour_time (bool), shoulder_surfer_mode (bool), + permission booleans
- `subscriptions` — one per org, auto-created via `handle_new_organization()` trigger
- `invitations` — token-based invites; `token`/`expires_at` have DB defaults
- `shows` — id, organization_id, name, venue, start_date, end_date, timezone_identifier (default America/Chicago), archived (bool), client_company, job_number, show_notes, show_financials (bool, gates $ visibility), city_state, created_by, plus the Final Report sign-off trio: `finalized_at` (non-null = times locked), `finalized_by`, `final_report_recipients` (audit snapshot of who it went to); the scheduling-queue trio (0035): `sent_to_scheduling_at` / `sent_to_scheduling_by` (send-to-scheduling stamp — nobody OWNS a sent show, every member with `can_manage_scheduling` sees it) and `ready_email_sent_at` (the ready-email claim, see piece C below). `onsite_contact_name` / `onsite_contact_phone` (0041) are who the crew ring on this show, rendered as tappable Call/Text on the crew clock — per SHOW on purpose, because the useful number is whoever is on site that week and that is not always `pm_profile_id`, which is about ACCESS. `scheduler_id`, `call_approved_at`, `call_approved_by` are **history** — the single-scheduler handoff they supported is gone; nothing reads or writes them since 0035, they're kept only because 0035 backfills `sent_to_scheduling_at` FROM `call_approved_at` and dropping the source columns first would lose that.
- `show_assignments` — links users to specific shows (the PM-side access list); carries a denormalized `organization_id` (see Past incidents); `source` (`manual|pm`, 0034) says whether an admin granted it by hand or the person accepted a PM invitation — replacing the PM deletes only `pm` rows
- `staffing_events` — (0035) the digest's diary: show_id, organization_id (trigger-filled, same shape as `show_assignments`), at, kind (`booked|accepted|declined|released|days_changed|moved|extended`), crew_member_id/name, role, days, actor, sent_at. Select for anyone who can see the show; insert needs `can_edit_timecards` too (0036 — a staffing event is a staffing act); only the digest cron (service role) marks `sent_at`.
- `position_defs` — (0034) show_id, room_name, role, count 1–99, day_kind (`all|show|load|custom`), custom_dates, sort_order. "2 stagehands, Ballroom, load-in and load-out". `sync_position_slots(show_id)` derives `crew_call_positions` rows from these against `work_days.activities`: tops up wanted room-days, deletes only UNFILLED extras, never a booked person. Filled slots whose day no longer fits are the `position_slot_flags` view. `crew_call_positions.position_def_id` (null = a legacy or one-off slot the sync never touches).
- `pm_invites` — (0034) token, show_id, profile_id, organization_id, sent_by, sent_at, accepted_at. Readable only in-org for a visible show, so an invitee cannot read their own token; the email carries it. `shows.pm_profile_id / pm_invited_at / pm_accepted_at` mirror the state for display.
- `show_crew_access` — (show_id, profile_id, organization_id): a linked login is staffed on this show. Trigger-owned (0029); the app never writes it; its own policy is `profile_id = auth.uid()` so it can never form a cycle.
- `payroll_rulesets` — one per show; mirrors iOS `PayrollRuleset`, plus `continuous_time_enabled`
- `payroll_presets` — org-level named rule sets (one flagged `is_default`), **copied** into a show's `payroll_rulesets` at creation. Never a live link — a live link would retroactively rewrite closed shows. Writes gated on `can_manage_rulesets`.
- `work_days` — id, show_id, date, day_number, `activities text[]` (any subset of travel/load_in/rehearsal/show/load_out — 0032), `day_type` (legacy 8-value slug, now a MIRROR kept by trigger `work_days_mirror_day_type` in both directions; drop it once nothing reads it)
- `rooms` — id, work_day_id, name (scoped to a day, not persistent across the show). Has full SELECT/INSERT/UPDATE/DELETE policies (UPDATE/DELETE added when room rename/delete UI was built).
- `timecards` — id, room_id, crew_member_id, crew_member_name, role, day_rate, is_travel_day, travel_in_day, travel_out_day, pay_as_half_day, `absence` (`no_show|cancelled|null`, 0027), `show_id` (0023, trigger-derived). Partial unique index on `(room_id, crew_member_id) where crew_member_id is not null`. Four triggers: the finalized-show write block, and the two that keep `day_rate` show-wide (see Payroll business logic).
- `punches` — id, timecard_id, punch_type (`start|meal_out|meal_in|meal2_out|meal2_in|end`), punched_at,
  plus the attribution trio from 0018: `source` (`staff|crew`, default `staff` so every pre-existing
  row is correct), `created_by` (null for crew-entered — nobody is signed in), `source_link`.
  **Almost nothing is enforced here**: no chronology trigger, no uniqueness on
  `(timecard_id, punch_type)`, no day-range check. Those rules live in `lib/punches.ts` and every
  writer must apply them itself.
- `clock_links` — the no-login crew clock token. `crew_member_id` NULL = the show's venue QR;
  NOT NULL = one person's personal link. Two partial unique indexes keep one of each.
- `crew_members` — id, organization_id, full_name, email, phone, notes, `profile_id` (0028: the login this entry IS, set by email matching inside the company; app writes it only to NULL)
- `rate_cards` — id, crew_member_id, role, day_rate
- `av_roles` — id, organization_id, name, sort_order, created_at — per-org job title list, auto-seeded with 31 defaults on org creation (guarded against duplicate seeding — this broke once, see below). Existing orgs are never backfilled when the seed list changes.

Helper functions: `my_organization_id()`, `can_see_all_shows()`, `show_id_for_room()`.
Triggers: `on_auth_user_created → handle_new_user()` (had a `search_path` bug that broke all signups — needs `SET search_path = public`), `on_organization_created → handle_new_organization()`, plus the `timecards`/`punches` triggers noted above.

## Permissions system

Two-layer model on `profiles`: `base_role` (admin/staff/pm/crew preset) + individual boolean toggles, customizable per user by an admin. **No cross-organization visibility, ever — including scheduling.** One login can hold memberships in several companies, but nothing about company A's work may surface in company B. Specifically: if a person is booked on a show at A, a scheduler at B must **not** see them flagged as unavailable, busy, or double-booked. Dan stated this as a hard rule (2026-07-28), and it holds today by construction rather than by intent — `crew_members` rows are per-organization with no shared identity between them, and every schedule query is scoped by the caller's RLS, so another org's bookings are never in the result set to begin with. Two things would break it, so don't do either: matching people across organizations by email/phone/name to build a "same person" link, or reading bookings with the service role in any scheduling path. This gets more dangerous, not less, when crew logins arrive — one human with one login across two companies is exactly where the leak would appear.

**A ROLE IS NOT MONEY.** `rate_cards` carries both, and `day_rate` is the part behind
`can_view_pay_rates` (through the `crew_rate_cards_visible` view). `role` and `crew_member_id`
are not: they hold an ordinary org-scoped policy and a plain SELECT grant. `FillPositionPicker`
read roles through the pay-gated view until 2026-09-08, so every candidate showed as "No roles
listed" and the role filter matched nobody — for the schedulers the screen exists for, who have
no business holding a pay-rate permission. Read `rate_cards(crew_member_id, role)` directly for
roles; keep the view for rates. Pinned by `rls.mts`.

Financial visibility in reports/exports requires **both** `show.show_financials` (does this show track $ at all) **and** `profile.can_view_pay_rates` (is this user allowed to see pay rates).

Permission columns: `can_manage_users`, `can_manage_billing` (hidden), `can_manage_crew_directory`, `can_import_crew`, `can_view_crew_contacts` (hidden), `can_create_shows`, `can_edit_all_shows`, `can_archive_shows`, `can_duplicate_shows` (hidden), `can_edit_timecards`, `can_approve_timecards` (hidden), `can_view_pay_rates`, `can_edit_pay_rates`, `can_manage_rulesets`, `can_view_reports`, `can_export_reports`, `can_send_reports`, `view_only`.

## Payroll business logic (`lib/payroll.ts`)

- Day rate base: hourly = `dayRate / overtimeAfterHours`. Crew always get at least their full day rate (minimum guarantee).
- **A day rate is a property of the SHOW, not of a day.** It is keyed on (show, crew member, role) and must never differ between days — a per-day rate is a data-entry mistake. Role is in the key because one person legitimately holds different rates in different roles on the same show, and reports group on `name|role`. Enforced by two triggers on `timecards` (`scripts/sql/applied/show-wide-day-rate.sql`): a BEFORE INSERT that makes a new timecard inherit the show's existing rate — **overriding whatever the caller supplied**, which is why StaffRoomModal locks its rate field — and an AFTER UPDATE that propagates a change to every day of the show. A blank role counts as a role to both, and `0` is a real rate (unpaid crew), so never test `day_rate` for truthiness. Nothing writing to `timecards` needs special handling; the triggers cover it.
- OT/DT thresholds configurable per show ruleset (default OT after 10hr @1.5x, DT optional after 12hr @2x).
- Meal breaks: under `minimum_meal_break_minutes` (default 60) = no deduction; over that, deduct up to `meal_break_deduction_cap` (default 60).
- Meal penalties: triggered after `meal_penalty_grace_period` (default 6hr) without a break; max 2/day.
- Short turnaround: rest between shifts < `short_turn_rest_hours` (default 10hr) → next day is all DT, with a minimum-guarantee floor. Detection needs the **whole show's** timecards (not just current room/day) to find a crew member's previous day's end punch across rooms/days.
- Travel hybrid days: `travel_in_day`/`travel_out_day` are additive to that day's worked hours (crew can travel in AND work a full day). Plain `is_travel_day` (no work) is a separate state.
- Pay As Half Day: manual PM toggle, only shown for ≤5hr days — not automatic, since it's a negotiated/contractual call.
- **Absent days (0027):** `absence = 'no_show'` pays nothing; `'cancelled'` pays `day_rate × cancellation_pay_percent / 100` — checked in `totalPay` BEFORE the travel branch, so an absence wins over any other flag on the day. Both are zero hours and excluded from short-turnaround detection in both directions. `cancellation_pay_percent` is optional on `PayrollRuleset` (absent = 0) so older callers and fixtures keep working.
- **Worked vs Paid**: Worked = raw hours actually clocked. Paid = per-day ceiling-rounded hours (each day's net hours rounded up before summing across days) — this is what's billed. Example: 0.25hr OT Monday + 0.25hr OT Tuesday = 2hr billable OT, not 0.5hr. Validated against a real client payroll spreadsheet.
- Display convention: on-screen By Day/By Crew reports show raw **Worked** hours; Master Summary totals and PDF/CSV show **Paid** (ceiling-rounded); PDF/CSV show both explicitly.
- Timecard rounding is org-wide (`organizations.timecard_rounding_minutes`, set on the Settings page), unlike iOS's per-device `timeRounding` UserDefaults toggle. Every payroll function that calls `calculateNetHours` takes a `roundingMinutes` param (default 1 = exact minute); every call site across the app threads the org's value through explicitly. If you add a new call site, don't let it silently fall back to the default — fetch and pass the real value.

## Known gaps / not yet built

- ~~No-show / cancelled day flag.~~ **DONE 2026-09-06 (migration 0027).** Dan's answers, which
  are the design: **two different things** — `timecards.absence` is `no_show` (their fault,
  pays nothing) or `cancelled` (our call, pays `cancellation_pay_percent` of the day rate, a
  payroll rule per show and per preset, default 0 so no existing show changes); one column so a
  day can never be both. Zero hours either way, so an absent day is never the "previous day"
  for short-turnaround rest (pinned in `payroll.mts`, including a stray punch on an absent
  card). **Shown, labelled** everywhere: tracker (the punch strip becomes a muted
  NO-SHOW/CANCELLED label, like the travel banner; flagging refuses while punches exist rather
  than deleting them), Reports (both views, with the cancellation pay where money is shown),
  CSV (an `Absence` column), PDF, the crew timesheet (label only, no dollars), and the crew
  clock (banner + the route refuses). The Final Report pre-send checks no longer count an
  absent day as "not started". No iOS reference — new design, not a port.

- **Security backlog — four findings, none introduced by recent work** (surfaced 2026-09-04
  while tracing the punch guards; recorded here because they were previously only in a scratch
  plan file). None is exploitable by a stranger; all are internal-permission or
  denial-of-service shaped:
  - ~~The punch write policies check no permission at all.~~ **FIXED by migration 0019
    (on production since 2026-09-05).** The three write policies now
    delegate scope to `timecards` — inheriting the assignment-scoped visibility the old
    org-only join skipped — and require `can_edit_timecards`, OR `is_own_timecard()`, a
    placeholder that returns false until crew logins exist so the rule is already the right
    shape. Proven by real authenticated sessions in `scripts/test/rls.mts`, and the tests were
    themselves proven by temporarily re-adding the old policy and watching them fail
    (Postgres ORs policies for a command, which is why 0019 drops the old ones rather than
    leaving them alongside).
  - ~~`timecards` write policies have the SAME hole.~~ **FIXED by migration 0020
    (on production since 2026-09-05).** Same shape as 0019 — scope
    delegated to `rooms`, gated on `can_edit_timecards` — but with NO `is_own_timecard` door,
    because staffing is a PM's decision and a crew member should never create or delete their
    own booking. The trap here is that **`add_show_day` is not SECURITY DEFINER**, so it runs
    under these policies and its copy-crew step inserts timecards; a careless tightening breaks
    Add Day invisibly until somebody presses it on a real show. There is a test for exactly
    that.
  - ~~`UnlockShowButton` needs only `can_edit_timecards`, not admin.~~ **DONE 2026-09-06
    (0031)**: admins or the show's PM, enforced by `guard_show_unlock()`; copy reworded.
  - ~~No rate limiting anywhere in the app.~~ **DONE 2026-09-06 (migration 0025 +
    `lib/rateLimit.ts`).** The three public write routes — `/api/bookings/respond`,
    `/api/clock/punch`, `/api/clock/identify` — are throttled per token AND per address,
    counted in the database because Vercel instances share no memory. Limits: punch 30/10 min
    per link, 300/10 min per address; identify 200/10 min per venue code (a whole crew scans
    it at call time), 20/10 min per address; respond 5/hour per link, 30/hour per address. A
    refused call gets a plain-words 429 with `Retry-After`; if the counter itself is
    unreachable the route fails CLOSED (503). `rate_limit_hit()` is SECURITY DEFINER and
    revoked from anon/authenticated — a browser session must not be able to burn someone's
    quota — and that revoke is a function privilege `db:grants` does NOT capture, so a
    rebuild from `schema.sql` loses it (nuisance, not a leak). The keepalive cron purges
    counters older than a day. Verified on dev: 30×404 then 429; 20 codes from one address
    then 429.
  - ~~The decline email builds its dashboard link from the Host header.~~ **DONE 2026-09-06.**
    Every emailed link — booking request, invite, scheduler handoff, decline notice — now
    comes from `lib/siteOrigin.ts`: the real domain on production, the deployment's own URL
    on a preview, localhost in dev; never the request. `new URL(request.url).origin` should
    not reappear in a route that puts a link into an email.
- ~~`timecard_day_rates` never learned the `scheduler_id` arm.~~ **DONE 2026-09-06 (migration
  0026)**, pinned by two `rls.mts` checks (a scheduler with the permission sees the handed-over
  show's rates; without it, nothing). The lesson stands: the view is SECURITY DEFINER, so it
  carries its OWN copy of the shows visibility rule and must be updated by hand whenever the
  shows policy gains an arm.
- ~~`scripts/sql/schema.sql` is stale.~~ **Regenerated from production 2026-09-06, right after
  0023.** It now carries every migration through 0023. Still author policy changes from the
  migrations or `pg_policies` rather than the dump — a dump is a snapshot, and it goes stale
  again the moment the next migration runs without `npm run db:schema` after it.
- ~~Inviting people is manual and loses invitations.~~ **DONE 2026-07-27/28.** Invitations are emailed on creation from `noreply@contact.crewtracker.app` (`lib/inviteEmail.ts` + `app/api/invites/send/route.ts`), carrying the inviter's name and the company in subject and body. `PendingInvitesList.tsx` on the Team screen lets an org admin see every pending invite, copy the link again, change the role, resend the email, or cancel it — cancelling kills the link immediately. Authorization is the existing RLS policy: the invite is read through the caller's session, so another org's invitation returns 404.

- ~~Per-control UI disabling on a locked show.~~ **DONE 2026-07-27.** A `locked` flag threads into every control that writes `timecards` or `punches` — punch cells, travel/half-day toggles, reset, batch punching, staffing, copy crew, Edit crew — in both the desktop and mobile trackers, each with a title explaining why. Room rename/delete and Add Day are deliberately left enabled: the lock covers those two tables only, so disabling them would misrepresent it.

- **Per-person schedule grid — who works which days, with their own travel dates.** Raised
  by Dan 2026-09-06: *"Not everyone on the show works the same dates."* **The data already
  handles it** — a person is on a show one DAY at a time (a timecard row per person × room ×
  day, with the travel flags on that row), so "Sam works Tue–Thu, travels in Mon and out Fri"
  is five rows today and every reader (payroll, reports, timesheets, crew clock, booking
  emails) already treats a person's days as the rows they have. The gap is ENTRY: staffing is
  "add to this room, apply to all remaining days", then trim days from the room's ⋮ → Edit
  crew, then flag travel row by row on the tracker — three screens for one sentence. Build: a
  crew × days grid on the show (same shape as the positions grid in `CrewCallGrid`), one cell
  per day cycling blank / work / travel in / travel out / travel; painting a cell creates or
  removes that day's timecard and sets its flags — nothing new underneath. StaffRoomModal
  shows the person's row of it instead of the checkbox (default: every day as work, the
  day before/after as travel if the show has them); Edit Show shows the whole grid. Two rules
  it must get right: a cell belongs to a ROOM on multi-room shows (default the room they were
  staffed in, per-cell override), and un-painting a day that already has punches REFUSES, as
  the absence flag does — never silently delete a worked day. **Design it in the PM/assignment
  planning session**, not separately: that session is "how a show gets built and handed out"
  and this is its staffing step.

- ~~Change notices to a staffed show's crew — recommended, never forced.~~ **DONE 2026-09-07
  (piece C).** Offered — never automatic — from `PositionDefsSection` (move/release),
  `RoomActionsMenu` (remove) and `AddDayButton` (the all-day extension); `CrewChangeNotice`
  posts to `/api/crew/days-changed`, which lists only that person's LIVE days and never resends
  the same name twice. See "The scheduling queue and the PM emails" below.

- **Per-organization branding of outward-facing email and pages (white-label).** Raised by Dan 2026-07-28 after seeing the handoff and crew-request emails, and again 2026-09-06 with the crew clock in mind: *"Company should be able to add their logo, name, etc."* A production company sending a booking request to its own crew, or handing crew a punch link, will want it to look like *their* company, not CrewTracker. Affects every outward surface — `lib/inviteEmail.ts`, `lib/callHandoffEmail.ts`, `lib/bookingEmail.ts`, the Final Report PDF, the public `/book/[token]` page, and now the crew clock pages (`/clock/[token]`, the venue QR sign, the identify screen). Deferred, not designed. Shape when it comes: `organizations` gains `brand_name`, `brand_logo` (stored via Supabase Storage, public read) and maybe an accent colour, edited on Settings → Organization by `can_manage_users`; every outward surface reads them through one helper so a missing logo falls back to the CrewTracker mark, never to a broken image. Two things make it more than a logo swap: the sender domain (Resend needs a verified domain per sender, so `noreply@contact.crewtracker.app` cannot simply become the customer's address without them proving ownership), and the fact that a crew member working for three companies should see three different-looking asks. Build the surfaces so the org name and mark are already data rather than constants, and this stays a change of values rather than a rewrite.

- ~~The admin screens still use cards.~~ **DONE 2026-08-06** — Team, Edit Crew, Edit Show and the team member editor all went Open Paper; see the Showbill build status above. `Card` survives only in the no-org onboarding splashes, the public `/book/[token]` page, `ShowAccessEditor`, and superadmin.
- **Edit Show → Day Types: the tint bar above each day is wider than the date + picker under
  it** (Dan, 2026-09-07, screenshot). The bar spans the full grid cell while the label and
  `DayTypePicker` sit at their own widths, so the three columns read misaligned. Small polish:
  either stretch the picker to the cell (`w-full` instead of the fixed 190px) or size the bar to
  the content. `components/EditShowClient.tsx` ~L478–485.
- **The schedule grid was built and ROLLED BACK (2026-09-07).** A crew × days grid on Edit
  Show (a cell = a timecard; tap cycles Work/Travel In/Travel Out/Travel; room picker; rooms
  created on demand; punched days refuse) reached a working first cut, then Dan stepped back:
  *"We are building the end before the start."* The whole flow — New Show → staffing → PM
  assignment → scheduling → crew → tracker → reports — is being designed from show creation
  forward first. The reverted code is in git history (commits 1f2d6aa…20f8380 on `scheduling`,
  reverted immediately after) and `docs/superpowers/plans/2026-09-07-schedule-grid.md` records
  the design. Do not rebuild it until the earlier steps of that flow exist.
- **Legal groundwork before the first outside beta tester** (Dan, 2026-09-07: "research IP for
  this site… how do I set up terms to protect myself?"). Not code, but it gates handing out
  logins.
  **BOTH DOCUMENTS ARE NOW READABLE PAGES** — `/terms` and `/privacy`, live on crewtracker.app
  since 2026-09-17, signed-out and `noindex`, nothing linking to them. `lib/legalDocs.ts` is the
  source and `npm run legal` regenerates the .md files FROM it, so the page and the file cannot
  drift; edit the TypeScript, never the markdown. They still open with a DRAFT — NOT IN FORCE
  banner and still carry `⟨blanks⟩` (governing-law state, notice periods, contact address,
  minimum age), so publishing them is not the same as adopting them. The pieces, in the order that matters: (1) an LLC or similar so a claim lands on the
  company, not on Dan; (2) **Terms of Service** — DRAFTED,
  `docs/legal/DRAFT-terms-of-service.md`: the beta clause (as-is, may change or end), who owns
  what, and the one that carries the real exposure — **the app calculates, the customer pays
  people**, so the numbers are a tool and not payroll advice. Still to be shown and accepted at
  first sign-in;
  (3) a **Privacy Policy** — the factual base for it is written:
  `docs/legal/data-inventory.md`, derived from the live schema rather than memory. The shape of
  the problem, in one line: **most people in the database never signed up** — crew are typed in
  by a production company, hold no account, agreed to nothing, and the app holds their name,
  phone, pay rate and every clock-in. Data sits in **AWS us-east-2 (Ohio)** via Supabase, with
  Vercel hosting and Resend sending every email; IP addresses are kept in `rate_limits` and
  purged daily, which is the only automatic deletion in the system. The inventory ends with six
  gaps a lawyer will ask about, of which the sharpest are that **there is no deletion path for
  anybody**, no export, crew cannot see or correct their own record, and **`db:dump` backups sync
  to Dropbox**, putting production pay rates and phone numbers on personal machines via a
  processor nobody has counted; (4) a short
  **beta agreement** for testers: confidentiality, feedback belongs to CrewTracker, no
  guarantee the data survives the beta; (5) ~~**trademark**: search "CrewTracker" at USPTO~~ **SEARCHED 2026-09-16 —
  `docs/legal/trademark-crewtracker.md`.** Nothing is registered: the one USPTO record is a
  DEAD 2014 application (serial 86175766, Class 009, logo mark) by CrewTracker Software, LLC
  of Kansas, abandoned for not answering an Office action. **But they are still trading** —
  crewtracker.com is live and © 2026, selling operations software to snow/ice and landscaping
  contractors, with first use claimed since 2012. A mark does not need registering to exist,
  so the open questions are whether the markets overlap and how far their common-law rights
  reach. Both are for the lawyer, and they are the sharpest thing to bring to that consult. A
  domain is not a trademark; the code itself is copyrighted automatically. Build side: an `accepted_terms_at` on profiles and a
  click-through screen — plus **three things the privacy draft promises that the code cannot do**,
  each marked ⚠ BUILD in that file: deleting a company's data, exporting it, and doing either
  without a human doing it by hand. A policy that promises what the software cannot do is worse
  than no policy, so those ship before it does; keep the marketing page's claims modest until terms exist. A one-hour
  consult with a lawyer who does SaaS terms is the right spend before the first login goes out.
- ~~"Pencilled" is on the wording list.~~ **DONE 2026-09-09** — "Not Asked". See
  "The copy pass" below.
- ~~"Named you" has to go.~~ **DONE 2026-09-09** — a PM is INVITED. See "The copy pass".
- ~~Review every email's wording with Dan.~~ **DONE 2026-09-09**, all eleven, one at a time,
  with Dan rewriting several himself. See "The copy pass". Two follow-ups are still open and are
  listed there: the four Supabase Auth templates need pasting into the dashboard, and the
  marketing page has never been read.
- ~~Paste the two reworded Supabase Auth templates into the dashboard.~~ **DONE 2026-09-09.**
  The magic-link and password-reset emails now say the link "expires one hour after this email
  was sent", and the Email OTP Expiration setting was read on production the same day: 3600.
  Those two facts have to move together — see `docs/email-templates/README.md`, which now also
  records that the setting is under Authentication → Sign In / Providers → Email, not on the
  template screen, and that Supabase offers no placeholder for it.
- **Read the marketing page and the Join the Beta form** (2026-09-09, the one part of the copy
  pass that was never done). `app/page.tsx` and `app/join-beta/page.tsx` are the only copy a
  stranger meets, and unlike everything else they make CLAIMS about the product. Do it with the
  legal-groundwork item above rather than separately: the terms of service have to stand behind
  whatever the landing page promises, so writing them in the other order means writing the
  claims twice.
- **Scheduler digest for accepts** (Dan, 2026-09-07: "declines are instant, accepts are a
  digest"). Declines already email every scheduler the moment they land
  (`/api/bookings/respond`). Accepts tell nobody but the PM's nightly digest. Build: in the
  existing `/api/digest` cron run, one email per SCHEDULER per evening covering every sent
  show they can see — "Northwind: 3 accepted, 1 declined, 2 still waiting · Kestrel: 1
  accepted" — nothing on a quiet day. Needs a third stamp on `staffing_events`
  (`scheduler_sent_at`, one migration — 0040's `crew_told_at` is the pattern to copy) so the PM digest and the scheduler digest each mark
  their own sends; recipients = live `memberships` with `can_manage_scheduling`, shows = the
  org's sent, unfinalized, unarchived shows; group by show; reuse `lib/digestEmail.ts`'s
  shape. Never per-accept emails (three schedulers × thirty crew = ninety emails per show)
  and not browser push (a service worker + permission prompts + a key: a project, not an
  evening). Roughly one evening, inline.
- **CREW MARKING THEIR OWN TRAVEL WAS BUILT AND ROLLED BACK (2026-09-17). Read this before
  building it again.** Dan asked for it ("There is not a way to mark a day as travel in the crews
  log page"), it was built — one button, the kind of travel DERIVED from what the show is doing
  that day plus where the day sits in that person's own run, so nobody is asked a question — and
  then he stopped it himself: *"I am worried someone would click travel day, then enter the time
  they were traveling and cause a double dip situation by accident."*
  **He is right, and it is structural.** Travel pay is a FLAT amount (half or full day); the punch
  clock is paid by the hour. A day carrying both invites somebody to clock their drive and be paid
  for the trip twice. No wording fixes that.
  **The trap underneath, which cost real time to find**: `totalPay` returns 0 for a day with no
  start and end punch, and that check sits ABOVE the line adding travel pay — so making every
  travel day the travel-AND-work kind (the obvious way to let them all carry time) would silently
  stop paying people for travel days they did not clock.
  **If it comes back, the shape that works** is letting the SHOW's day decide whether there is a
  clock at all — none on a day that is only travel — which makes the mistake impossible rather
  than discouraged. For now the answer is the one Dan chose: crew record times, the PM records
  travel, which is what the app has always done. Reverted in bce9c7f; the code is in git history.
- **ONE PERSON'S DAY IS NOT THE SHOW'S DAY — travel, on the Scheduling screen** (Dan,
  2026-09-15: *"What if someone could not travel in on the travel day? So the next day because
  travel just for them. How do we depict that in the schedule screen? The change is easy in the
  tracker."*). This supersedes the older "setting travel days while booking" note, which was the
  same gap seen from the entry side only.
  **The grid cannot say it at all today.** The day header carries the SHOW's activities and a
  cell carries a name and an answer — so a scheduler looking at the sheet cannot see that Theo
  travels on the Friday while everybody else travelled Thursday. The data has handled it since
  long before the screen existed (`timecards.is_travel_day`, `travel_in_day`, `travel_out_day`,
  per person per day) and so does the crew-facing copy: `describeDayLines` already writes a
  booking request from the crew member's own side. It is the SCHEDULER who is blind.
  **Dan's case is two changes, not one, and that is the thing to get right.** "Could not travel in
  on the travel day, so the next day" means they are NOT on the show's travel day at all — no
  timecard — and their first day carries `travel_in_day`, which is the hybrid flag: they travel
  AND work that day, and payroll adds it to the hours. So depicting it needs a cell that says
  "travelling in" AND a blank where everyone else has a cell. The blank mostly works already: if
  the position runs that day their slot reads Open, which is honest — you may want to backfill
  it — and if it does not, the cell is simply empty.
  **Three states, not one**, and conflating them is the trap: `is_travel_day` is a travel day with
  no work (the tracker replaces the punch grid with a banner), while `travel_in_day` /
  `travel_out_day` are hybrids ADDITIVE to hours actually worked. A single "travel" toggle on a
  cell would quietly pick one and be wrong half the time.
  **Recommendation.** Depict it on the CELL, never in the day header — the header is the show's
  day and must stay that, or nobody can tell whose day is being described. The day-type tint
  tokens already exist (`--day-travel`, exposed as `bg-day-travel`) and the house rule is that
  colour is information, so a travelling cell wears the travel tint plus a small word. Set it from
  the chip's menu, because on this screen the chip IS the control and a second affordance in a
  cell would be the thing the Positions panel was deleted for. First concrete step is plumbing,
  not design: the Scheduling page's timecard select stops at `booking_status`, and `BoardBooking`
  carries no travel flags at all, so nothing downstream can render what it cannot see.
  **Design it with the per-person schedule grid and the PM-with-nowhere-to-stand items** — all
  three are "which days is this person actually on, and in what capacity", and solving them
  separately would produce three ways to say the same thing.
- **CREW AVAILABILITY — "blockout dates", the Planning Center idea** (Dan, 2026-10-06: *"There
  may need to be a function that allows the scheduler and others to make days where people are
  not available. Or maybe even a mechanism to allow for people to email in their times they are
  not available… like a function I see in Planning Center online."*). Not designed; a backlog
  note so the thinking is not lost.
  **What exists today**: the fill picker warns when somebody is already BOOKED on another show in
  this company (`lib/bookingConflicts.ts`). It knows nothing about a person being on holiday, on
  a job for another company, or simply off that week — the scheduler finds out by asking, after
  booking them.
  **The shape that fits this app**: a per-person list of dates they are not available, in the
  directory — `crew_unavailability` (crew_member_id, organization_id, start_date, end_date, a
  short note, who entered it and when) — read by the SAME conflict check the picker already runs,
  so a candidate reads "Away Tue 6 – Thu 8" beside "Booked on Harbour Point Gala". Shown, never
  hidden: a scheduler may still want to ask, and a person who vanishes from the list is how a
  gap goes unexplained. This is also the answer the rejected crew chart was looking for
  (2026-09-08) — availability shows where the booking decision is made, not on a sheet of
  everybody.
  **Two ways in, and the second is the one worth getting right.** (1) A scheduler types it from
  a phone call — Edit Crew, a dates picker, two minutes to build once the table exists. (2) The
  crew member says so themselves. "Email in" means parsing free text, which is how "I'm out the
  first week of Oct" becomes the wrong week; the honest version of the same wish is a PERSONAL
  LINK (the `clock_links` pattern — a token, no login) to a page where they tap dates, and the
  invitation to use it rides on emails they already get: a line at the foot of every booking
  request and change notice. A crew-side LOGIN (Section 3) edits the same rows signed in.
  **The trap**: the cross-company rule. One human working for two companies has two directory
  entries, and availability entered at A must not surface at B — so the rows are per
  organization, and a person with two companies tells each one separately. That is clumsy for
  them and correct for the companies; if it is ever relaxed it is a decision, not a shortcut.
  Design it in the same session as the per-person schedule grid and the "which days is this
  person on" items above — all of them are the directory learning what a person's calendar is.
- **The Scheduling screen on a phone.** Desktop-first by design (it is a grid, and Dan's
  scheduling happens at a desk). It scrolls sideways below 1024px rather than restructuring.
  Revisit only if Dan wants to schedule from an iPhone; the shape would be one room-day at a
  time, not a grid.
- ~~A DEMO COMPANY on production.~~ **DONE 2026-09-08** — see "The demo company" below.
- ~~The Google sign-in screen shows a Supabase project ref, not CrewTracker.~~ **DONE 2026-09-17,
  and NOT by paying for it.** It read *"Sign in to continue to nfrvxkwemtittrqboebl.supabase.co"*
  — true, since the OAuth callback really was hosted there, and indistinguishable from a phishing
  page to anybody who does not know what Supabase is, on the first screen a new customer meets.
  The documented fix was Supabase's Custom Domains add-on (~$10/month). Dan asked whether paying
  was the only way. It was not.
  **Google's sign-in now happens ON OUR OWN PAGE** (`components/GoogleSignIn.tsx`): Google's
  account chooser opens over `/login`, hands us an ID token, and `signInWithIdToken` trades it for
  a session. Nobody is redirected anywhere, so the name Google prints is ours. Live on
  crewtracker.app since 2026-09-17 and verified on a real iPhone — Safari allows the popup, which
  was the risk worth proving.
  **It degrades to the old redirect button rather than to nothing**, because this is the front
  door: no `NEXT_PUBLIC_GOOGLE_CLIENT_ID` renders exactly what it rendered before, and a
  five-second timer hands back if Google's script cannot be reached (a blocked script, an
  extension, venue wifi behind a captive portal). **Turning it off is deleting that one Vercel
  variable and redeploying** — no code change, which is the rollback.
  Things that cost an hour to learn and should not cost it twice: the nonce goes to Google
  HASHED and to Supabase RAW, and getting that backwards is the subtle way it breaks; the client
  needs **Authorized JavaScript origins**, which is a DIFFERENT box from the redirect URIs sitting
  under it and takes no path (`https://crewtracker.app`, never `.../auth/callback`); an empty
  origins list produces "Access blocked: no registered origin, Error 401: invalid_client"; the
  client id also has to be listed in Supabase → Authentication → Providers → Google → **Client
  IDs** (comma-separated) on EACH project, dev and production; and **"Skip nonce checks" must stay
  OFF**. A preview on `*.vercel.app` will always print the raw address rather than the app name,
  because Google will not let anyone claim a domain millions of sites share — that is not a fault,
  and it is why this could only be finally proven on the real domain.
  **The add-on is still worth considering for one thing this does not fix**: the magic-link and
  password-reset EMAILS still carry the Supabase host inside the link, which is a worse place for
  an anonymous address than any sign-in screen, because reset emails are the most impersonated
  thing online.
- **A "book and confirm" button for the scheduler** (Dan, 2026-09-09, in his words: "book and
  confirm button for the scheduler"). Today filling a position is two acts: `FillPositionPicker`
  books somebody as **Not Asked**, and confirming them is a second trip — the chip's menu, or the
  emailed request coming back. But a scheduler very often books somebody they have JUST spoken
  to: the phone call IS the confirmation, and making them record it twice is the kind of
  double-entry that ends with a show that reads as unconfirmed when everybody has actually said
  yes. Build: a second action on each candidate row of the fill picker — the row still books on a
  tap, with **Book + confirm** beside it — writing `booking_status = 'confirmed'` and
  `booking_responded_at` in the same insert, logging the `accepted` staffing event and running
  `maybeSendReadyEmail`, exactly as `/api/bookings/record` does when an answer is recorded by
  phone. Nothing new underneath: this is the existing record-an-answer path moved to the moment
  of booking. **Check with Dan before building**: the reading above is "the scheduler already has
  their yes". It could instead mean "book them and send the request in one press", which is a
  different button (book + email, leaving them Asked) and worth having too — possibly both, as a
  small menu on the row rather than one more button.
- **THE SHOW-WIDE ROOM WAS BUILT AND ROLLED BACK (2026-09-17).** Dan picked option 3 below (a
  room FLAGGED as being the whole show), it was built and verified end to end — migration 0041,
  `lib/showWideRoom.ts`, an option on Add Room, ordering above the rooms — and then he stopped it
  after seeing it: *"Why do I need to schedule a production manager and then put them in as a
  person to have time tracked. Why would that not be connected?"*
  **That question is the real work, and it is not about rooms.** Naming a PM points at a LOGIN;
  a timecard points at a DIRECTORY ENTRY; the two are linked only by matching email inside one
  company (0028). Checked on production: every named PM has ZERO directory entries and ZERO
  timecards, so the two halves have never once been connected. Some of that separation is right —
  not every PM is on your payroll, and naming somebody should not quietly add cost to a show — but
  making a person say it twice, in two places, with nothing joining them, is not.
  **The shape to build when this returns**: offer the second step at the moment of the first
  ("Also put Ray on the sheet?"), creating and linking a directory entry if he has none, both
  directions, offered and never automatic — the crew-change-notice pattern. The missing piece
  underneath is that a PM login with no directory entry has no way to get one.
  Reverted in 561b793; the code and the migration are in git history.
- **A PM WORKS AND GETS PAID, AND HAS NOWHERE TO STAND** (Dan, 2026-09-15: "Production
  manager doesnt always belong to a room, but needs to track time. How can we differentiate if
  they are over all and not in a room, and if they are production manager over the 'Plenary'
  only? Also, the PM is not anywhere to be found in Scheduling. Should they be at the top above
  rooms? It just says 'No PM yet'.").
  **Two problems that look like one.** The second is small: the PM chip is in the strip, so on a
  show with a PM it says their name — but the GRID is rooms and positions, and a PM is neither,
  so the person running the show is the one person not on the sheet. A PM row pinned above the
  first room, spanning the days they are on, is probably right and is mostly presentation.
  **The first is a data-model question and needs deciding before anything is built.** Hours live
  on `timecards`, and a timecard hangs off a ROOM (`timecards.room_id`, not null) — a room is
  scoped to a day, so "on the show but not in a room" has nowhere to exist. Everything downstream
  assumes it: payroll, Reports' by-day grouping, the crew clock, the venue QR's pick-a-room step.
  Three ways out, and the third is the one to argue for:
  (1) **A room called "Production"** — costs nothing, works today, and is a lie that shows up in
  every report and on the QR sign.
  (2) **Make `room_id` nullable** — honest, and it touches every reader of a timecard in the app.
  A wide, quiet change; the kind that breaks payroll grouping six weeks later.
  (3) **A SHOW-LEVEL room, flagged rather than invented**: `rooms` gains something like
  `is_show_wide`, one per work day, created on demand when somebody is staffed to the show rather
  than to a room. The shape the app already understands (a timecard still has a room, so nothing
  downstream changes), but the readers that show rooms can label it "Whole show" instead of
  printing a fake name, and the QR sign can skip it.
  **Dan's second question is the one that decides it**: a PM over the Plenary only is ALREADY
  expressible — that is just a timecard in the Plenary room with the PM role — so whatever gets
  built must not make the room-specific case harder than the show-wide one. That asymmetry is the
  test of any design here.
  Two things worth saying out loud when this is designed: it is NOT the same as
  `shows.pm_profile_id`, which is about ACCESS and an invitation, not about hours — one person
  can hold both and they must not be conflated; and a show can have more than one of these
  (a PM and a producer, say), so it cannot be modelled as a single field on `shows`.
  Design it with the per-person schedule grid item above — both are "who is on this show, on
  which days", and solving them separately would produce two ways to staff somebody.

- **EMAIL EVERY CREW MEMBER THEIR OWN PUNCH LINK, THE DAY BEFORE** (Dan, 2026-09-16: *"Can the
  crew time punch link be automatically emailed to the crew the day before the show? Each person
  gets their own link."*). Today the links exist but are handed out by hand — Edit Show → Crew
  Clock → Create links, then paste the Slack list — so the PM has to remember, the night before,
  for every show.
  **The one real obstacle is that minting links IS the opt-in.** There is deliberately no feature
  flag on the crew clock: a show uses it because somebody pressed Create links. A cron that mints
  and sends would switch the feature on for every show in every company, including PMs who have
  never wanted crew punching themselves. So this needs a switch it does not currently have —
  cheapest honest version is per show (a toggle beside Crew Clock on Edit Show, off by default),
  with an org-level default later if customers ask.
  **Fold it into the existing digest run rather than adding a cron.** `/api/digest` already runs
  daily at 23:30 UTC behind `CRON_SECRET`, which is 6:30pm Central — the night before, which is
  when somebody wants it. A third cron is allowed on Hobby (one run a day each) but a second
  moving part is not worth it.
  **Who gets one: CONFIRMED people only.** A punch link says "you are working tomorrow, here is
  how to clock in", and sending that to somebody who never answered is telling them they are on a
  job they never accepted. Not-asked and merely-invited people are the change-notice's business,
  not this.
  Traps, each of which this codebase has been bitten by before. **"Tomorrow" is per show, in the
  show's own timezone** — `Intl.DateTimeFormat('en-CA', { timeZone })`, never UTC and never the
  server's clock; this class of bug has already recurred twice. **It must send once**, so it needs
  a per-person stamp rather than a per-show one (somebody staffed later still gets theirs) —
  `ready_email_sent_at` is the shape, claimed BEFORE sending and released on failure.
  **Links may not exist yet**, so the job has to mint the missing ones, which is the first time
  anything but a human press has written `clock_links`. And **somebody with no email on file is
  skipped silently today** — they should show up somewhere the PM will see, or the person turns
  up with no way to clock in.
  It is core tracker rather than the scheduling module, so do NOT gate it on `canUseScheduling`.

- **NAMING A PM IS STILL CLUNKIER THAN IT SHOULD BE** (Dan, 2026-09-16: *"I think there is more
  around this to make it simpler for people using it"*, having asked why a crew login and a
  read-only office account were offered as production managers). The immediate fix shipped — the
  picker offers people who hold `can_edit_timecards`, i.e. who could actually run the show, rather
  than every login in the company — but the shape of the thing is worth a proper look:
  **PM is a job on ONE SHOW, not a person's title.** The same person PMs on Tuesday and is the A1
  on Thursday, which is why the field lives on the show and why filtering the list by the `pm`
  base_role would be wrong — an owner-operator is `admin` and is the PM on most of their own
  shows. Anything built here has to keep that true.
  Things that would make it simpler, none of them decided: **remembering who usually PMs** (most
  companies have three or four, and the list is every trusted login); **naming yourself in one
  tap**, which is the commonest case of all and currently takes the same trip through a dropdown
  as anybody else; **saying what the invitation will do** before it is sent rather than in the
  confirm afterwards; and **showing on the Team screen who is PM on what**, since today a person's
  PM work is only visible show by show.
  Two traps for whoever picks this up. The list is LOGINS, not the crew directory — being PM
  grants access to the show, so it can only be somebody who can sign in, and a crew member with no
  login can never be one. And a person already holding a show stays on the list even when the
  filter would now exclude them (`PmField`), or the field blanks on a show that plainly has a PM.

- **What this show is going to COST, while it is still being crewed** (Dan, 2026-09-15: "a way to
  see when a crew is scheduled what the total cost of the show could be, also what would an hour
  of overtime for the entire crew cost? This is to give as much data as possible to the admin of
  the company"). Today money appears only in Reports, which is AFTER the show — so the one moment
  an admin could still do something about the number is the one moment the app will not show it.
  **Two numbers, and they answer different questions.** *What is this show committed to* — the sum
  of the day rates already booked, which thanks to the minimum guarantee is money owed whether
  anybody works an hour of it or not. And *what does an hour of overtime cost*, which is the
  question a PM actually asks at 6pm: `dayRate / overtimeAfterHours × overtime_multiplier`,
  summed over the people on THAT DAY. Per day, never per show — an hour of OT on a show day with
  twenty people and one on a travel day with three are not the same number, and averaging them
  produces a figure that is true of no day.
  **The permission shape is the hard part, and it is the reason this is not just a line on the
  Scheduling strip.** Money needs `show.show_financials` AND `can_view_pay_rates` — and the
  scheduler this screen was built for has neither (that is the whole point of Sasha in the demo
  table). So the strip has to render this for an admin and show nothing at all to the person
  usually standing in front of it. Read rates through `timecard_day_rates`, the SECURITY DEFINER
  view that already checks the caller per query, so the boundary is the existing one rather than
  a new one.
  Three things it must get right. **An unconfirmed booking is not a commitment** — split it the
  way the counts already split, committed versus if-everyone-says-yes, or the number lies in
  whichever direction is most expensive. **An OPEN position has no person and therefore no rate**,
  so a "fully staffed cost" has to assume the role's directory rate card and say out loud that it
  is assuming. And **`lib/payroll.ts` must not learn about any of this**: this is a projection of
  what might happen, the calculator is the record of what did, and the day the two share a code
  path is the day an estimate can move somebody's pay.
- ~~The four show screens do not link to each other.~~ **DONE 2026-09-17** — see
  `components/ShowNav.tsx` and the note in the Scheduling screen section.
- **Delete a show** (Dan, 2026-09-07). There is Archive and there is no Delete. Wanted, with a
  real guard against an accident: a warning that spells out what goes with it (every day, room,
  timecard and punch; positions; booking invites; clock links; the PM invitation) and a typed
  confirmation. Recommend typing the SHOW'S NAME rather than a password: Google sign-ins have no
  password to re-enter, and naming the thing you are about to lose is the stronger check. Admin
  only, refused on a finalized show unless unlocked first, and never from the tracker — Edit Show,
  at the bottom, below Archive. Cascades already exist on every child table, so the write is one
  verified delete on `shows`; the work is the dialog and the permission.
- ~~Booking status on the tracker crew row, and the chip IS the control.~~ **DONE 2026-09-07
  (`components/BookingStatusChip.tsx`)**, refined 2026-09-08 — Pencilled / Asked chips on every
  crew row in both trackers open an in-place menu of **Confirmed / Declined / Remove**; a
  confirmed row shows no chip at all; the room band reads "2 of 3 confirmed". The Scheduling
  screen passes `context="scheduling"` for the other half of the same control (see that section).
  **Remove** was added 2026-09-08, Dan reversing his earlier call that removal should live under
  ⋮ → Edit crew: *"I would like add the option to remove in the penciled dropdown."* Plus the GROUP ask
  (`components/AskPencilledButton.tsx`, on Edit Show's Scheduling section and on each
  Needs-scheduling row): one booking-request email per person still pencilled, through the
  same `/api/bookings/send` as the single Ask. The Positions panel's name column got `flex-1`
  (it collapsed to nothing beside the action cluster). Original ask, kept for the reasoning
  (Dan, 2026-09-07:
  "The 3 dots are not intuitive and that is critical information… Click the pencilled to have
  a context menu… The less extra buttons on the tracker the better"). Build: a chip beside the
  role on every crew row — Pencilled / Asked / Confirmed (`booking_status` is already in
  `TIMECARD_SELECT`; reuse `CrewCallModal`'s label/tone mapping). Pencilled and Asked are
  TAPPABLE and open a short in-place paper-slip menu under the row: **They confirmed**, **They
  declined**, and **Ask by email** (pencilled only) — the same `POST /api/bookings/record` /
  `/api/bookings/send` calls the Positions panel makes, show-wide like today, so a recorded yes
  still runs the ready-email check. Confirmed is a plain chip with nothing to tap. The room's
  masthead band says "4 of 6 confirmed". Both tracker trees (desktop `TimecardRow`, mobile
  `MobileRoomTracker`). Also fix while there: the Positions panel's rows do not show the
  person's NAME or role beside the chip (seen 2026-09-07 — only chip, Ask/Yes/No, Work, Remove).

- **Declined bookings are filtered on read, in one place.** A declined person keeps their `timecards` row on purpose (migration 0012: it records that we asked and they said no) and does not hold their position. Nothing taught the *read* side that, so until 2026-08-02 a decliner rendered as ordinary staffed crew on the tracker, in reports, and in the emailed Final Report — while the same position also showed as Open. `lib/timecardFields.ts` now owns the rule via `fetchLiveTimecards()` and `liveBookings()`, applied in SQL (`.neq`) so a caller who forgets to select the column can't silently compare `undefined`. **Some queries must still see declined rows** and say so in a comment: `lib/crew.ts` (a write that nulls the FK before delete), the duplicate-staffing guards in `StaffRoomModal`/`CopyCrewButton` (`timecards_room_crew_uniq` has no `booking_status` predicate, so a declined row still occupies the slot), the booking API routes that set the status, and `lib/bookingInvite.ts` (the page a person declines *on*). `lib/payroll.ts` must never read `booking_status` — filter the input set, never the calculator.
- **Historical shows have no positions**, so the shows list reports them as booked-without-positions. Whether to backfill positions from existing timecards is an open data decision, not a display one.
- **Stripe billing** — planned. `can_manage_billing` and the `subscriptions` table exist as placeholders; no integration started.
- ~~Supabase auth emails are unbranded.~~ **DONE 2026-07-28.** Custom SMTP points Supabase Auth at Resend (`noreply@contact.crewtracker.app`), which also lifts the built-in sender's rate limit, and all four templates are branded — source of truth in `docs/email-templates/`, applied by hand in the dashboard. Verified live: password reset and magic-link sign-in both arrive branded and work. Supabase's "Invite user" template is deliberately untouched; CrewTracker sends its own.

- Microsoft/Azure SSO, Capacitor iOS/Android wrapping — still deferred
- Crew app access (crew role) — schema ready, UI deferred
- **A web texting service (Twilio et al.) is deliberately not being used.** Crew timesheet delivery is device-native — `SendHoursButton` offers `sms:` / Web Share / clipboard depending on what the browser supports. That feature is **built**; this note is about not replacing it with a paid SMS gateway.
- ~~Superadmin pages still on the old zinc palette.~~ **DONE 2026-07-27** — all of `app/superadmin/*` and `SuperAdminClient.tsx` are token-driven; no hardcoded colours or raw radii remain.
- No public self-serve signup — new orgs are onboarded only via superadmin-generated invite links. The "Join the Beta" form is a lead-capture funnel, not an auto-provisioning flow, so this stays true. **One thing did quietly contradict it:** `signInWithOtp` defaults `shouldCreateUser` to TRUE, so the login page's "Send magic link instead" created an account for any address typed in and sent the *Confirm signup* email. Found 2026-07-28 when a magic-link request recreated an account deleted the day before. The login page now passes `shouldCreateUser: false`; the invite page keeps the default, because creating an account is the point there and it is gated by a valid token. Any future `signInWithOtp` call needs the same decision made explicitly.

## Scheduling is a switchable MODULE (2026-08-09)

The tracker is the product; scheduling is an add-on, eventually a paid one. Dan:
*"maybe not everyone will use scheduling. Or maybe that will be a paid upgrade as it involves
email and such."* The landing page has only ever sold the tracker, so the commercial shape
already matched.

**Two gates, and neither implies the other** — the same shape as `canSeeFinancials`:
- `organizations.scheduling_enabled` — the company's entitlement. **Operator-only**: the
  `organizations` UPDATE policy is COLUMN-BLIND, so without `guard_organization_disabled_at()`
  (which despite its name now guards this column too) any customer admin could switch on their
  own paid feature. Verified 2026-08-09 through a real authenticated session that the guard
  raises — `npm run db:sql` bypasses it and would report a false pass.
- `memberships.can_manage_scheduling` — which people inside that company may use it.

Ask **`canUseScheduling(user)`** (`lib/permissions.ts`, re-exported from `lib/session.ts`).
It lives in permissions.ts because it is pure and session.ts is server-only — importing
session.ts into a test drags in `next/headers` and dies.

**What is in the module**: positions (`crew_call_positions`) and the New Show positions grid ·
the Scheduling screen (`/dashboard/shows/[id]/schedule`) and everything on it · the scheduling queue ·
booking requests (emails, SMS text, `/book/[token]`, record-by-phone) · `/dashboard/schedule` ·
the shows list's **Staffing** column and its sort. **What is NOT**: everything else, including
**day types** (they label what the production is doing and belong to the show) and staffing crew
into rooms (recording who worked is the core product).

**Switching it off deletes NOTHING.** Positions, booking invites and `booking_status` all stay;
the UI is hidden and switching back on restores the feature whole. This is why
`lib/timecardFields.ts` needs no change — with the module off nothing ever reaches `'declined'`,
so the decline filter is simply inert. **Not enforced in RLS**, deliberately, matching the call
recorded for `disabled_at`: a commercial state is not a security boundary, and an RLS gate would
risk cutting a downgraded customer off from exports they are still owed. The API routes
(`api/bookings/*`, `api/shows/send-to-scheduling`, `api/crew/days-changed`) re-check server-side
and 403; `/book/[token]` stays public and ungated so an invite already sent can still be answered.

**The trap worth knowing**: `CrewCallGrid` is also the ONLY room editor on New Show. With the
module off it collapses to a rooms-only editor (`schedulingEnabled={false}`) rather than being
hidden — otherwise there would be no way to create a room at all. `roomDayIndices()` already
creates a position-less room on every day, which is exactly the right no-scheduling behaviour.

**Deployment order is load-bearing**: `getCurrentUser()` selects every key in
`ALL_PERMISSION_KEYS` and `my_perm()` raises `undefined_column` on an unknown one, so shipping
the code before migration 0017 makes **every page 400**. Migrate first, then deploy.

Flip it from the superadmin panel (`Scheduling: on/off` beside Suspend →
`api/admin/org-scheduling`). `subscriptions.plan` is deliberately NOT the gate: entitlement and
billing stay separate, so a beta customer can be granted scheduling without inventing a plan.

## Crew clock links — crew punch themselves, no login (2026-09-04)

Dan's purpose: **the PM cannot see everyone** on a multi-room or staggered show, **and the PM
wants crew to carry responsibility for their own punches.** Built toward crew logins, not
instead of them — everything keys on `crew_member_id`, so a real session later resolves to the
same rows through the same write path.

**Crew punches are REAL punches, and finalize is the sign-off.** An earlier design had them
land in a `punch_proposals` table the PM accepted row by row; that was dropped before any code
existed, because four punches × fifty crew is two hundred approvals — more work than batch
punching, and the PM stays the author, so responsibility never transfers. It is also **not**
the `booking_status` / `day_type` case: those are *scheduling states* walled off from payroll.
A punch is not a scheduling state; it is the same time data the PM already enters unverified.
The question was never "is it payroll data" but "is it attributable", and columns answer that.

**`punches.source` is ATTRIBUTION ONLY. `lib/payroll.ts` must never read it** — a crew-entered
hour is worth what a PM-entered hour is worth, and the moment the calculator can tell them
apart somebody will make it pay differently. The tracker marks it (dotted underline + tooltip);
the Final Report's pre-send checks count it. Nothing else.

**Two kinds of link, one table** (`clock_links`): a **personal** link per crew member — the
normal route, handed out in bulk paste-ready for Slack from Crew Clock on Edit Show — and one
**venue** QR per show, printed from `/dashboard/shows/[id]/clock/print`, which carries no
identity and asks for a room then a name before trading itself for that person's link.
Generating links IS the opt-in; there is no separate feature flag. **Core tracker, ungated** —
recording who worked is not the paid module.

**The public route must apply TWO checks, not one.** `getChronologyError` only orders the
punches that EXIST, so it happily accepts an M1 In from somebody who never went to lunch —
there is no earlier time to contradict. "The previous punch must exist" is a separate rule and
`isEligibleForBatch` already owns it. This shipped as a real bug during the build and is now
pinned by tests in `scripts/test/clock.mts`. The database enforces neither.

**Crew pick their own time, and it snaps to the company's grid.** The picker is TWO `Select`s
(hour, and minutes generated from `roundingMinutes`) rather than `input[type="time"]`: iOS
ignores that control's `step` and offers every minute, which defeats the grid — and the same
control's intrinsic min-width overran its own dialog on a real phone. Offering only grid minutes
makes the rule structural instead of a correction applied afterwards.

**THE VENUE LINK IS COPYABLE TEXT, not only a QR** (2026-09-20). It existed solely as a code on a
printable sheet, so the only way to reach the address was to point a phone at a piece of paper
(Dan: *"I can't get it unless I scan the QR code right now"*). Crew Clock on Edit Show now shows
the URL in full with a Copy button: the QR is for the wall, this is for pasting into a message,
testing it yourself, or sending it to somebody not in the room. Shown rather than hidden behind
the button, because a link you are about to hand out is worth reading and it is the only way to
tell which show's code you have. **`copy()` takes which text to fall back to** — the clipboard is
refused often enough (no user activation, unfocused document, non-secure context) that the
fallback matters, and it used to reveal the Slack list and select THAT whatever had been copied,
so pressing Copy on the venue link and following the instruction would have put the whole crew
roster on the clipboard.

**WHO THE CREW RING IS ON THEIR OWN SCREEN** (0041, 2026-09-20). Dan: *"What if we added a PM
contact information on the individual time card. That could be helpful. Mobile tapable."* Somebody
looking at a punch that will not take had no way from that screen to reach anybody.
**PER SHOW, not per person** — his call when asked, and the right one: the number a crew member
needs is whoever is ON SITE that week, which is not always `shows.pm_profile_id` (that field is
about ACCESS and an invitation). It also means a production office can put the floor lead's mobile
on the sheet without giving them a login. `profiles` has no phone column and did not gain one.
**A NUMBER IS WHAT MAKES IT A CONTACT**: with a name and no phone there is nothing to tap, so the
phone decides whether the block renders at all, and the name falls back to "Your PM". The href is
stripped to digits (`tel:2145550148`) because a formatted one is not reliably dialled; the display
keeps `formatPhone`. Plain `<a>` links, no JavaScript, so they work on the server-rendered page
before hydration — which matters on venue wifi, the one place this screen is used.

**AND SO DOES THE VENUE CODE** (2026-09-20). `pickShowDay` fixed the PAGE in 2026-09-08 and
`/api/clock/identify` was left demanding a work day dated strictly today — so scanning the QR the
evening before a load-in listed day one's whole roster and then refused every name on it (Dan, on
PwC CIPs: *"There isn't anything scheduled, but he should be able to get in at least"*). The route
now picks the same day the page did. It is not a loosening: the named person must still hold a
live timecard on the day it picks, which is what stops a venue code minting a link for any
`crew_member_id` somebody can guess. **Two rules for one screen is the bug**; if a third reader of
"which day is this" appears, it uses `pickShowDay` too.

**A crew screen opens on a day of the SHOW, not on a dead date** (`pickShowDay` / `stepDays` in
`lib/clockLinks.ts`, fixed 2026-09-08). Today wins while the show is running — that is the point
of the screen — but a link opened before the run started landed on today, which is not a work
day, and the arrows were computed from `days.indexOf(selectedDate)`: −1, so BOTH went dead on the
very screen that says "use the arrows to find your day" (Dan, opening a crew link two days
before the show). Outside the run it now lands on the nearest day of the show, the first if it
has not started and the last if it is over, and the arrows step by DATE so they work from a date
that is not in the list at all. Both crew paths share it — the no-login clock link and the
crew-side login.

**Crew can walk the show's days** (arrows in a light strip under the masthead, `?d=YYYY-MM-DD`).
A requested day is honoured only if it is genuinely a work day OF THAT SHOW, else it falls back
to today. The punch route takes the date from the TIMECARD's own work day and never from the
request, so the reachable days are exactly the days that person is staffed. This deliberately
loosens the original today-only rule (Dan, 2026-09-05 — crew need to fix a punch missed
yesterday); finalize is still the sign-off.

**`<ClockPunch key={selectedDate}>` is load-bearing.** It seeds punch rows into `useState`, which
initialises once, so navigating days reused the instance: the header updated from props while the
cells still held the PREVIOUS day's timecard ids, and punching silently wrote to the wrong day —
overwriting a real punch. Caught only by reading the database rather than the screen.

**THE CREW READ "MEAL 1", THE PM READS "M1"** (2026-09-20). Dan, after a show: *"M1 and M2
have shown a little bit of confusion."* They are shorthand a PM learns on their first day; a crew
member meets them once, on a phone, and has to guess. `CREW_PUNCH_LABELS` in `lib/punches.ts` is
the crew's copy — Meal 1 Out, Meal 2 In — used by the punch cells, the editor heading, and every
refusal a crew member reads (`lib/clockPunch.ts`, plus `getChronologyError` and
`clearBlockedReason`, which now take the label map as an argument defaulting to the PM's). **The
messages had to move with the cells**: a screen saying Meal 1 with an error underneath saying M1
is worse than either on its own. **The tracker keeps the abbreviations** because its desktop grid
is eight equal columns and "Meal 1 Out" does not fit one (see `lib/trackerLayout.ts`), and so do
the CSV and the PDF; the crew screen is three chunky cells serving one person and has the room —
measured at 320px, the narrowest phone: 71px of label in an 85px cell. A new punch type must be
named in BOTH maps, which the `Record<PunchType, string>` type enforces. Still shorthand, and
deliberately not changed here: the crew HOURS view ("M1 break 60 min", `lib/crewHours.ts`) and the
texted timesheet (`lib/timesheet.ts`), both via `mealLabel`.

**A travel day replaces the punch grid with a banner**, mirroring `TimecardRow`. Without it
every cell is disabled showing "—" and the crew member sees six dead squares with nothing saying
why. Plain `is_travel_day` only — `travel_in_day`/`travel_out_day` are HYBRID days additive to
hours actually worked, so those still punch normally.

**Which cells are tappable is `isEligibleForBatch`, the same rule the server enforces**, never
"is this `nextPunchType`". An earlier version used the latter, which left Wrap dead until every
meal was filled in — and plenty of days have no second meal, so crew could not go home. `next`
survives purely as the VISUAL lit key; other legal punches sit in the ghost register.
**A WRAPPED DAY STILL TAKES A MEAL PUNCH** (2026-10-28). The rule used to refuse every meal
punch once Wrap existed, so a PM who wrapped a room and then noticed M1 In was never recorded got
"This action isn't available yet" from M1 IN ALL while the same time entered row by row worked
(Dan, on a real show). Wrap first, fill the lunch in after, is an ordinary end of day. ORDER was
never that clause's job: the batch picker and the crew route both run `getChronologyError`, which
keeps a meal between its neighbours and before Wrap. Eligibility now asks only "does the
predecessor exist", on the tracker and the crew clock alike. Pinned in `clock.mts`.

**The crew screen is the tracker, for one person.** Same gesture (tap a punch cell → the
TimeEntryModal-shaped editor, pre-filled, Save), same vocabulary (ink `BAND` masthead, the
mobile tracker's 3-across punch grid, `RULE_MAJOR` closing), scaled up from `h-12` to `h-24`
because the whole phone serves one person. Two earlier cuts were rejected and are worth not
repeating: a bespoke "Tap to Start" button plus a separate "Different time" link (two
affordances for one action), and full-width rows inside a `Card`, which Dan read as "a little
small". The message screens (bad link, expired, closed out) keep the centred `Card`; the
working screens sit on the paper ground.

**`roundWallTime` is NOT the rounding `calculateNetHours` does, despite reading the same
`organizations.timecard_rounding_minutes`.** The payroll one ceilings a finished day's total NET
MINUTES; this one moves the punch itself. They give different answers, so do not "unify" them.
**Always UP to the next mark, never nearest** (Dan, 2026-09-04) — which does match the direction
`calculateNetHours` rounds, so the app only ever rounds one way. A time already on the grid does
not move. Note this is not uniformly in the crew member's favour: rounding a START up costs them
the difference, rounding a WRAP up pays them to the next mark; that is the policy, not a bug. It
rounds WALL CLOCK, not the instant, because a zone offset by :45 or :30 would otherwise land on
a clean quarter in UTC and an ugly one on the clock the crew member is reading.

**EVERY punch in the app goes through it** (Dan, 2026-09-04: "Every punch should land on the
organization time rounding rules. Everywhere."). There are exactly three places that build a
punch instant — `TimeEntryModal`, `BatchTimeModal` and `app/api/clock/punch` — and all three
round before calling `zonedWallTimeToUtc`, honouring the `dayOffset` it returns. A fourth writer
must do the same; `roundingMinutes` is a REQUIRED prop on the components that reach those modals
precisely so the compiler names every call site instead of a default silently hiding one. The
"Recorded in 15-minute steps, always rounded up" line both PM modals used to carry was REMOVED
2026-12-08 (Dan: not needed) — on a computer the typed field shows the rounded time beside what
was typed, and on a phone the pre-filled time is already on the grid.

**ON A COMPUTER THE PUNCH TIME IS TYPED, AND ENTER APPLIES** (2026-12-08; Dan: "type 1145a enter
and have it enter the time and apply it"). The browser's own time field splits into hour, minute
and AM/PM boxes on a laptop, so `TimeEntryModal` and `BatchTimeModal` render
`components/TypedTimeField.tsx` instead whenever `usePreciseTyping()` finds a mouse or trackpad
(`(hover: hover) and (pointer: fine)`); a phone keeps the native wheel. The field opens focused
with the time selected, shows the time it read — ALREADY ROUNDED — on its right, says "Not a time"
in red and refuses Enter for anything it cannot read, and Escape cancels. Enter saves or applies,
and the batch summary's Done button is focused so a second Enter closes it: the whole punch stays
on the keyboard. `lib/typedTime.ts` is the reader, pinned in `clock.mts`: a or p decides the half
of the day; an hour over 12 or a leading zero (`0600`) is 24-hour; a bare 12 is noon; otherwise a
bare hour takes the half of the day of the time the box OPENED on; an account set to 24-hour time
reads every bare number as 24-hour, which is why `use24Hour` now reaches both dialogs. It returns
the time as typed and the dialogs round on save exactly as before — a fourth rounding path would be
the bug. **The pre-filled "now" is rounded too**
(2026-09-06): both modals used to open on the raw clock (5:02) and only round at Save, which
Dan read as the rounding setting not working. `step` never touches the initial value.

Other things that are load-bearing and were each verified:
- **The show's timezone decides "today"**, server-side, which is what stops a bookmarked link
  back-dating. `clockLinkExpiry` goes through `zonedWallTimeToUtc` for the same reason — a
  local-midnight version expires links mid-show for a Los Angeles show built on a UTC server.
- **Expiry is DERIVED from the show (`isClockLinkExpired`), never read from
  `clock_links.expires_at`.** The stored column goes stale the moment a show gets longer:
  `add_show_day` extends `shows.end_date`, so links minted earlier would expire BEFORE the show
  ends — locking the whole crew out on exactly the days they most need to clock out. Deriving it
  cannot drift; patching `add_show_day` would fix that one path and leave a trap for the next
  writer of `end_date`. Nothing is lost, because "stop working after the show" IS a property of
  the show and an early kill is already `revoked_at`. `expires_at` stays as a record of intent
  at mint time — **do not reintroduce `new Date(link.expires_at) < new Date()` as the gate.**
  Both directions are pinned by tests and were verified on dev: a link with a lapsed stored
  expiry still works while the show runs, and a link stops working once the show has ended.
- **`shows.finalized_at` is pre-checked before every write.** `punches_blocked_when_finalized`
  is a TRIGGER and the service role does **not** bypass triggers, so without it a crew member
  gets a raw 500.
- **Crew may change or CLEAR a punch they entered, never one a PM entered** — the whole point of
  `source`. `TimeEntryModal` and `BatchPunchBar` therefore stamp `source: 'staff'` on UPDATE as
  well as INSERT, so a PM correcting a crew time becomes its author. Clearing (Dan, 2026-09-05)
  goes through `clearBlockedReason`, which refuses a delete that would orphan a later punch —
  removing M1 Out while M1 In stands would leave `mealBreakPairs()` reading a lunch that ended
  without starting.
- **`ClockAssignment.punches` requires `source`, unlike the shared `Punch` type where it is
  optional.** That is deliberate: `lib/clockSession.ts` originally did not select the column, so
  `done.source` was `undefined`, `undefined !== 'crew'` was true, and EVERY punch rendered as
  "set by PM" — locking crew out of editing their own times. It was invisible until a punch
  survived a page reload, and was caught by comparing the screen against the database. The
  required field turns a forgotten column into a compile error.
- **POST only**, both routes, and both allowlisted in `proxy.ts` (`/clock`, `/api/clock`).
  Slack unfurls every link pasted into a channel, and these links exist to be pasted there.
- **THE LOADER IS THREE WAITS, NOT EIGHT** (2026-09-17). Dan: "Why would it take the crew
  timecards so long to load on their individual links?" Measured on production before touching
  anything: a static page answers in ~0.2s of server time, this page with a BAD token — one
  query, then the error card — in ~0.6s, and a real link in ~1.1s. So half the wait was ours.
  It was eight queries, seven of them waiting on the one before, on the slowest connection any
  screen in this app runs on. The link row already carries `show_id` and `organization_id`, so
  the show, the organization, the work days and the crew member's name go out in ONE batch; the
  days query returns ids as well as dates, so the chosen day needs no second lookup; and the
  punches come back EMBEDDED in the timecards query. 1030ms → 490ms measured with the app's own
  loader against dev, and ~1.4s → ~0.6s warm on the live site. The signed-in crew path got the
  same treatment. Anything added here goes in an existing batch rather than after it.
- Service role means the `day_rate` column lockdown does not apply. `lib/clockSession.ts` uses
  explicit column lists and **never `select('*')`** — the same convention, and the same lack of
  a lint rule, as `lib/bookingInvite.ts`.
- **THE PUNCH ROUTE IS THREE WAITS, NOT EIGHT** (2026-10-05). The write behind a crew
  member's tap was the throttle, the link, the show, the show AGAIN, the timecard, its punches,
  the organization and then the write, each waiting on the one before, on the slowest
  connection in the app. Now: the throttle and the link lookup go out together (the limiter's
  answer is still read first, so a refused caller learns nothing); `applyCrewPunch` makes ONE
  read — the timecard with its show, the company's rounding, its work day's date and its
  punches embedded — and then the write. The expiry rule moved into `applyCrewPunch` behind
  `linkExpiry`, which only the link route sets. Measured against dev from this machine: 600–890
  ms → 205–300 ms per punch. Anything added here goes into that one read, not after it.

Rate limiting on both routes since 2026-09-06 — see the security backlog entry for the limits.

### Their own hours (2026-09-09)

**Both crew screens have a second view: every day of theirs on the show, with hours.** Dan,
2026-09-08: *"For the crew links. Would it be possible to have an overview type screen they can
click on and see the week's hours?"* Until then both screens showed ONE day behind arrows, so
"did all my punches land, and how many hours am I on for" meant walking the run a day at a time.

`?v=hours` on either path — `/clock/[token]` and the crew-side login's `/dashboard/shows/[id]` —
swaps the punch grid for `components/CrewHoursList.tsx`. A toggle at the top of each says which
you are on. It is a page swap, not a tab component: nothing to hydrate, nothing to keep.

**THE MASTHEAD NAMES THEM** (Dan, 2026-09-27): "AVERY FERREIRA HOURS", not "Your hours". The page
is screenshotted, forwarded, and opened by the PM checking somebody's link, so "your" is either
wrong or tells the reader nothing. The TOGGLE keeps "Your hours" — that is the viewer choosing a
view, and a name on a tab would be odd. `crewName` comes from `view.me.name` at both call sites.

**THE TEXTED TIMESHEET CARRIES A LINK TO IT** (2026-09-27). Dan: *"send each person's link to
their personal tracker on the hours page when I send the text after the event is over."* The page
already outlived the show by design, so this was plumbing: the Reports page now reads the show's
personal `clock_links` in its existing `Promise.all` and `buildCrewMessage` takes an optional
`hoursUrl`. **Position is the design** — after the totals and BEFORE "let me know if this does not
match", because the link is the answer to that sentence; under the sign-off it is buried, above
the sheet it invites a tap before reading. Pinned by a test on the ordering.
**Revoked links are excluded** (revoked outranks everything, so it would land on the dead-link
card) and somebody with no link simply gets the message exactly as before — links are minted by
hand, so on a show that never used the crew clock nobody has one. **The URL comes from
`lib/siteOrigin.ts`, never the browser's origin**: this text is SENT, which is the 2026-09-06 bug.
Not yet built, and worth knowing: minting a link on demand when Send Hours is pressed. Minting IS
the crew clock's opt-in, so it would have to be scoped to a show that is over or finalized.

**THE WHOLE SHOW, not a calendar week.** For a normal run they are the same, and slicing seven
days out of a ten-day show would be arbitrary.

**IT OUTLIVES THE SHOW, AND THE DEAD-END SCREENS ARE THE DOOR** (Dan, 2026-09-09). The hours
render on an EXPIRED link and on a FINALIZED show, above both gates — reading is not changing, and nobody asks "what did I work?"
during the load-in; they ask the week after, checking their pay. Punching stays blocked in both
cases, and once the show is over the rows stop being links and the toggle disappears, because
there is nothing left to open. `revoked` still outranks everything: a PM killing a link means
dead. This was found by building it — the only dev shows with complete punches were a finished
one and a closed-out one, and neither could reach the screen.

**The way IN had the same bug one level up**, and Dan found it the same day on the first show he
tried: the only door to the hours was the toggle ON the punch screen, which is exactly the screen
"This link has expired" and "closed out" replace. So both of those messages now carry a **See
your hours** button. A feature that survives the show is worth nothing if the screen that
survives with it has no link to it.

**THE CREW SCREEN SHOWS PAID HOURS, AND SAYS SO** (2026-09-20). Dan, asked to see regular hours
and OT per day, then stated the rule behind it: *"we always round up once an hour goes past :00.
So :01 rounds to the next hour and it should show that."* That rule is `paidNetHours` (a plain
`ceil`), which payroll has always applied — the screen was simply showing the raw worked figure,
so the rounding a crew member is PAID under was invisible to them.
**The day's number is now the PAID one**, with `ST · OT · DT` under it, and the three always sum
to it. That summing is the whole reason the total had to move: worked hours beside paid bands
gives a row like "10.5 · ST 10 · OT 1", which does not add up, and a crew member reads that as an
error in somebody's favour. Pinned by a test that adds the bands on every worked day.
**The bands appear only when there IS a split** — "ST 8" beside "8" is noise on the one screen
that has to stay scannable in a loading dock. OT and DT wear `--ot`; "Short turnaround" stays a
note, because the band says only DT and why the whole day is double time is the useful part.
**The run's line is DAY RATES, TRAVEL and overtime** — "3 day rates · 2 travel · 5 OT" beside the
hours. **A TRAVEL DAY IS NOT A DAY RATE**: it is paid its own flat travel amount, often half a
day and a separate line on an invoice, so it is counted beside them and never folded in (Dan,
2026-09-20, checking a real show: *"It has 3 day rates and 2 travel days plus overtime"* — the
first cut added the two together and read 5). A worked day earns one rate, a half day half (the
0.5 the texted timesheet already counts), and a day started and never wrapped earns none yet,
because there are no hours to read and no way to tell a half day from a full one.
**A travel or absent day says what it is WHERE THE HOURS WOULD BE**, not as a dash with the word
tucked under the date (Dan, 2026-09-20: *"Each travel day should be labeled as well and not the
— in its place"*). Amber stays reserved for Missing: a travel day is not a problem to fix.
**NO EXPLANATORY FOOTNOTES.** Two were written — the rounding rule and what Missing means — and
Dan removed both: *"the 2 instructional lines at the bottom. They are not necessary."* The screen
states the numbers and trusts the reader. Do not add another.
**TWO ROUNDINGS, IN ORDER, and they are not the same rule**: the org's `timecard_rounding_minutes`
snaps the PUNCH (9:37pm → 9:45pm on a 15-minute grid), then the DAY ceilings to the next whole
hour to be paid. Both round up, both are pinned, and neither should be "unified" into the other.
**This screen now agrees with the Master Summary, the PDF and the CSV**, which have always shown
paid hours — and it deliberately DISAGREES with the tracker and Reports' By Day / By Crew, which
show raw worked hours by the convention recorded under Payroll business logic. That gap is known
and was Dan's call: the crew are told what they are paid, the PM is shown what was clocked.

**A CREW MEMBER'S OWN TRAVEL LEG IS SHOWN, ON BOTH SCREENS** (2026-09-21). Dan, having just
marked Paul travel-in on a live show: *"His individual page doesn't say anything about it."*
**The cause was an ORDER of branches, not a missing feature.** `summarizeCrewHours` read the legs
among the details of a finished day, BELOW the no-punches early return — so a leg was invisible
until the person clocked out, on the one day it needed saying. The legs are now read above that
branch, because a leg is a fact about the day the moment a PM sets it, not a property of a
completed timecard. They also never reached the punch screen at all: `lib/clockSession.ts` did not
select the two columns.
**IT IS TWO WORDS AND A PLANE**, under the date, in `--day-travel`. Dan cut the explanatory lines
that were drafted with it. No button, because crew cannot change it — the PM sets it, deliberately
(see the rolled-back crew-travel item). It must never read as "today is a travel day": that is the
plain `is_travel_day` flag, which replaces the whole grid with a banner. A LEG IS A DAY THEY WORK,
so the grid stays live and the screen only says the leg is there. On the punch screen it is an OR
across the day's assignments — somebody in two rooms has one trip, not two.
**Legs are NOT repeated in `notes`**: one trip said twice in two registers reads as two.

**UPCOMING IS NOT MISSING** (2026-09-21, same screenshot). Every day of a show that had not
happened read MISSING in amber — six alarms about days nobody had reached. `CrewHoursDay.upcoming`
is a day after today IN THE SHOW'S ZONE; it renders as a dash and says nothing under its date.
Missing keeps its meaning for today and earlier. `summarizeCrewHours` takes `today` as an optional
last argument, so omitting it is the old behaviour rather than a silent change for another caller.

**A day is one of four things, and the order matters**: absent beats travel beats missing beats
worked, which is the same precedence `lib/payroll.ts` applies — the two must not disagree about
what a day was. **Missing** (started, never wrapped) is the state the screen exists to surface,
and it is deliberately not "0". `lib/crewHours.ts` holds the rule (pure, unit-tested in
`clock.mts`) and the loader; hours come from `calculateNetHours` with the show's ruleset and the
org's rounding, so they cannot drift from the tracker or the reports.

**IT CARRIES WHAT THE TEXTED TIMESHEET CARRIES, in the same words** (Dan, 2026-09-09: "Can the
crew hours show more? Like meal breaks and OT?"). Per day, when there is something to say: the
meal break as DEDUCTED (capped), meal penalties as a COUNT, half day, travel legs, OT and DT —
short turnaround named as such rather than as bare double time. Totals for the run underneath.
`lib/timesheet.ts` is what a PM sends from Send Hours, and two surfaces describing one week
differently is how somebody ends up asking which is right, so the numbers come from the SAME
functions: `paidOvertimeHours` / `paidDoubleTimeHours`, never recomputed.

**A day's hours are WORKED; its overtime is PAID.** They will not always look consistent: a
10.5-hour day shows 10.5 and "OT 1", because paid hours ceiling-round per day, so 10.5 becomes 11
and a full hour is past the threshold. That is the rule payroll runs on and the one Reports and
the timesheet use — a friendlier-looking number here would simply disagree with the money. Pinned
by a test that says so out loud.

**Hours, never money** — the loader does not even select `day_rate` — and it never reads
`punches.source`: a crew-entered hour is worth exactly what a PM-entered one is.

## Importing a show from a CSV (2026-11-06)

Dan: *"a way to import a full crew and rooms and dates into a show without manually adding."*
`/dashboard/shows/import`, reached from **Import CSV** beside + New Show, same `can_create_shows`
gate. One file, two parts: `Key,Value` rows for the show details (Show, Venue, City, Client, Job
Number, Timezone, Confirmed, Financials, Contact Name, Contact Phone, Notes, Payroll Preset — only
Show is required), then a roster whose header is `Name, Role, Room, Day Rate, Phone, Email` plus
one column per date; an optional `Day` row under the header says what the SHOW does each day
("Travel + Load-in"); a crew cell is that PERSON's day — blank off, `W` works, `T` travel day,
`TI` travels in and works, `TO` works and travels out. Download template on the page writes the
example, and **the key is in the file**: rows starting with `#` are ignored by the parser, and the
template ends with four of them explaining the Day words and the cell codes (Dan, 2026-11-06: "How
do I explain the day type options?" — in the spreadsheet, where the typing happens, not on the
page). **Built to survive Excel**: `M/D/YYYY` dates, padded commas and quoted `"Dallas, TX"`
all parse (`lib/csv.ts` is a real reader; the Directory importer's `split(',')` is not).

`lib/showImport.ts` is PURE and judges the whole file before anything is written: every error
names the spreadsheet row, and the Create button does not exist while there is one. The client
then writes in New Show's order through the caller's own session — shows (with `created_by`),
the preset copied into `payroll_rulesets`, `work_days`, every room on EVERY day (a travel-day
timecard still needs a room), new `crew_members` and `rate_cards` (a read then a plain insert,
never StaffRoomModal's `onConflict` upsert, which has no matching index), new `av_roles`, then
`timecards` with the three travel flags and `booking_status = 'confirmed'` — the sheet is a roster
of people already booked, and a Not Asked chip on sixty rows would be noise. Not transactional,
like New Show: the created id is kept and pressing again RESUMES, reading what landed before
writing. No positions, no punches, no migration, no service role. Shoulder-surfer-shaped rules
hold: a caller without `can_manage_crew_directory` is refused on an unknown name in the preview,
and one without `can_edit_pay_rates` is told the rates will land as 0 (the trigger drops them
silently otherwise).

## Show access: PM-side and crew-side (2026-09-06)

Decided with Dan in a planning session; spec in
`docs/superpowers/specs/2026-09-06-show-access-and-schedule-design.md`, plan in
`docs/superpowers/plans/2026-09-06-show-access-and-crew-side.md`. The same person is a PM on
one show and an A1 on another, so what a login may do is decided PER SHOW, not per company:

| You are… | because… | and you see… |
|---|---|---|
| **PM-side** | you can see all shows (`can_edit_all_shows`), OR created it, OR are its scheduler, OR are on its access list (Edit Show → Show Access) | everything, as always |
| **Crew-side** | your DIRECTORY ENTRY is staffed on it (a live timecard) and is linked to your login | only your own timecards and punches — other rows do not exist for you at the database |

- **The link is by EMAIL, inside one company** (0028): `crew_members.profile_id` is set by
  triggers when exactly one directory entry and exactly one live member share an email
  (case-insensitive); zero or several → no link, and Edit Crew says why. The app writes
  `profile_id` only to NULL (Unlink). Company B's entry for the same person links only inside
  B — the cross-org rule holds by construction.
- **`show_crew_access` is trigger-owned, never written by the app** (0029). It exists because
  the shows visibility rule must not read `timecards` (the recursion incident); it is the fifth
  door in that rule. `my_pm_show_ids()` and `my_crew_member_ids()` are the two helpers; the
  policies use them only as `in (select …)`. **0030 rewrote the timecards/punches rules so
  `(select can_see_all_shows())` short-circuits first** — as written in 0029 they cost 9× (the
  punches rule re-derived every visible timecard). Measured after 0030: app punch read 1.9 ms.
- **`is_own_timecard()` is real** — the placeholder 0019 left is now the crew-side write door.
  Timecard writes stay `can_edit_timecards`: a crew-side person cannot change their own flags.
- **A crew-only login is not offered Shoulder Surfer Mode** (2026-09-08). The switch hides dollar
  amounts, and a crew-only person is never shown one anywhere in the app, so offering it reads as
  a feature they are missing rather than one they do not need (Dan: "That would be confusing").
  `PersonalSettingsClient` takes `canSeeMoney`, which the Settings page sets from `isCrewOnly`.
  They keep 24-hour time, which is about their own punch times, and the theme.
- **The crew screen from a login** is the crew clock (`components/CrewShowScreen.tsx` →
  `ClockPunch` with `endpoint="/api/clock/punch-me"`). `lib/clockPunch.ts` is the ONE place the
  crew-punch rules live; both routes call `applyCrewPunch()`. `loadClockViewForProfile()`
  shares `assignmentsFor()` with the link path. Pages branch on `isPmOnShow()`; Reports and
  Edit Show send a crew-side visitor back to the show; the Directory is hidden from a
  crew-only login (`isCrewOnly()` = no company permission at all).
- **The `crew` preset exists and nothing hands it out yet** — Dan chose to build the model
  first; the invite path (from the directory) is a later, small job. Until a link exists,
  every rule reduces to what it was.
- **Unlock** (0031): admins or PM-side, enforced by `guard_show_unlock()`; the button shows to
  PM-side people who may edit timecards. Copy everywhere: "An admin or the show's PM can
  unlock it."
- Proven by `rls.mts` fixtures `sam` (crew on showA, assigned on showA2) and `samCrewA/B`:
  link exactly-one/never-cross-org/relink, own rows only, own punches only, no flags, PM-side
  on the assigned show, decline and unlink revoke, unlock matrix. 86 checks.

### Day activities (piece A of the show flow, 2026-09-07)

**A day is a SET of five activities — Travel, Load-in, Rehearsal, Show, Load-out — not one of
eight compound labels.** The old list tried to name every combination and could not be finished
(Dan: "we haven't covered all the possible combinations"). `work_days.activities text[]` is the
truth; `lib/dayActivities.ts` derives the label ("Show · Load-out", chronological; travel reads
LAST on a load-out day because it is the trip home) and the tint (show > rehearsal > load-in/
load-out (shared amber) > travel). Chosen on `DayActivitiesGrid`: one row per day, five squares,
"Reads as" beside — appears on New Show once both dates are set, and on Edit Show where each
toggle is a verified write. Two visible changes from the old list, both deliberate: the label
separator is " · " and a travel+load-in day is amber, not slate.

`work_days.day_type` stays as a MIRROR (migration 0032's trigger keeps it true in both
directions) so code on either side of the deploy gap agrees; a load-out-only day mirrors to
NULL because the legacy list never had a plain load-out. `lib/dayTypes.ts` is a shim whose two
readers accept a slug or an array. `isKindOfDay()` is there for piece B (positions "by kind of
day"). The column-grant trap: `work_days` UPDATE is column-granted, so 0032 grants `activities`
explicitly; 0033 closed the pre-existing hole that let a view-only member retag days.
`lib/payroll.ts` never reads any of it. Spec: `docs/superpowers/specs/2026-09-07-show-flow-design.md`.

### Positions by kind and the PM invitation (piece B of the show flow, 2026-09-07)

**A position is "a role, for these kinds of day", not a cell in a grid.** Sales says "2 stagehands
in the Ballroom for load-in and load-out"; `position_defs` records exactly that, and the database
derives the per-day slots (`crew_call_positions`) from the definitions and the day grid with
`sync_position_slots(show_id)`. The slots stay what the scheduler fills; they simply gained a
parent that says why they exist, so they follow the day grid when it changes. `lib/positionDefs.ts`
is the browser twin (New Show previews the counts before the show exists; the grid's cells are
read-only there). **THE ONE RULE: the app adds open slots freely and NEVER removes a booked
person.** The sync deletes only unfilled slots; a booked slot whose day no longer fits its
definition is a FLAG (`position_slot_flags`), listed on Edit Show → Positions with three human
choices — Move (to one of the definition's open days), Keep (the slot detaches from the
definition and becomes a one-off), Release (the booking is removed). The sync runs after every
definition change, every day-activity toggle on Edit Show, and Add Day. Legacy slots
(`position_def_id` null — everything that existed before 0034 and anything the room's ⋮ →
Positions panel creates) are untouched by it. Since 0037 a definition's role change renames
its slots, and deleting a definition removes its unfilled slots BEFORE the FK can orphan them
(Dan hit both on the preview: an added-then-removed position kept counting). **Fill position** on a definition slot asks which
of the definition's other open days the person is doing (all ticked; one slot per room-day, never
the clicked slot's own room) and books them in ONE multi-row insert; a 23505 names the clashing
day. A slot without a definition fills one day, exactly as before.

**THE EMAIL CARRIES BOTH ANSWERS: an Accept button and a Decline button** (2026-09-08). Dan: *"I would like the accept from the email to be an
actual accept."* The link carries `?accept=1`, the page accepts before it renders, and what opens
is a confirmation — you have the show, here is the run day by day, here is how to hand it back.
One tap, the way Planning Center does it. **Decline** is the second button: it opens the same
page on its note step, because a decline carries a message back and the reason is the useful
part — one tap in the email, then send. I argued for the button first, on the grounds that
Microsoft Defender Safe Links and gateways like Proofpoint fetch URLs before a person reads them
and would accept on their behalf; Dan's answer is the right one and is now the design: **the page
carries DECLINE**, so an accidental acceptance is undone in a tap, and whoever named them is told.
Accepting is idempotent, so a scanner's fetch and a refresh both change nothing the second time.
This is the ONLY GET in the app that writes anything.

**BOTH BUTTONS ANSWER ON THE CLICK, AND THE ANSWER IS FINAL** (Dan, 2026-09-08: "A click from
the email is definitive"; 2026-09-09, removing the reversal that first shipped alongside it: "An
email button press is final" — see "The copy pass"). Declining removes the pointer, both stamps and any
access the acceptance granted, so the show honestly has no PM again, and emails whoever named
them at once. **The invitation itself SURVIVES** (0039: `pm_invites.declined_at` /
`declined_note`) — deleting it, as the first cut did, left the token dead, so there was no way
back and no way to add a note. The declined page offers "Actually, I can do this show", which
re-points the show at them, and a note box: the reason is worth having but must never stand
between somebody and saying no, so it is sent afterwards, on its own. `replaced` now means
"somebody ELSE holds this show", because a declined invitation points at nobody and must still
open. The crew booking request works the same way, through `booking_invites`, which has recorded
answers since 0014.

**The PM is INVITED, and accepting is the only thing that grants access** (Dan: a silent accept
is dangerous). Naming somebody — `PmField` on New Show or Edit Show, confirmed in words —
writes `shows.pm_profile_id` through the caller's session (the shows UPDATE policy is the
authorization) and mints a `pm_invites` token, then emails `/pm/<token>?accept=1`. Naming grants NOTHING;
the `show_assignments` row with `source='pm'` is what opens the show, and exactly two things
write it: `/api/pm/accept` (public, POST only, rate-limited per token and per IP) when the PM
presses Accept, and — since 2026-09-08 — `/api/pm/invite` with `{ markAccepted: true }` when
somebody who can edit the show RECORDS that they said yes (Dan: *"I should also be able to accept
for them as well"*). The second path is not a loosening: whoever can edit a show can already
grant the same access by hand on Edit Show → Show Access, so this is the same power where the
answer arrives, and it is deliberate rather than silent — a confirm that says it opens the show
to them, offered from the Scheduling screen's PM chip and from `PmField`'s "They accepted". It
takes the same authorization as naming (a verified update through the caller's session), checks
the membership BEFORE stamping, releases the stamp if the grant insert fails, and marks the
`pm_invites` row accepted so their emailed link cannot grant a second time. Replacing or clearing
the PM deletes only `source='pm'` rows, so an admin's hand-granted access is never touched. `rls.mts` pins all of that: named-but-
not-accepted sees nothing and cannot read the token; accepted sees the show; replacing keeps a
manual assignment. **Two finish buttons on New Show**: "Create show" lands on the tracker;
"Create show and send to scheduler" (disabled until the definitions produce at least one slot,
the send-to-scheduling route's own rule) lands on `/edit?handoff=1` with the send-to-scheduling
confirm already open — piece C (below) replaced the pick-a-scheduler handoff with the queue.
Plan:
`docs/superpowers/plans/2026-09-07-positions-by-kind-and-pm.md`.

### The scheduling queue and the PM emails (piece C of the show flow, 2026-09-07)

**Sending a show to scheduling no longer names one person — it opens the show to everyone
who can schedule.** The old handoff picked a single scheduler (`shows.scheduler_id`); that
became a bottleneck the moment more than one person in a company did scheduling work, and it
meant a PM had to know WHO to hand a show to rather than just "is it ready for someone to
schedule." `SendToSchedulingButton` (replaced `HandoffToSchedulerButton`) just stamps
`shows.sent_to_scheduling_at` and emails every live member holding `can_manage_scheduling`
via `lib/callHandoffEmail.ts` (reworded "needs scheduling," not "call"). **Nobody owns a sent
show** — first scheduler to open it works it, same as the tracker never assigning a room to
one PM. **There is no taking it back** — that control existed until 2026-09-08, when Dan cut it
("I don't think we need take back. That is just confusing."): sent is a state a show reaches, not
a switch, a show sent by mistake is archived, and one with nothing left to do drops off the
Needs-scheduling queue by itself. Do not reintroduce it without asking. The `shows`
UPDATE policy deliberately has NO scheduler arm: sending and taking back are the show
builder's acts, not the scheduler's.

**`shows.scheduler_id`, `call_approved_at`, `call_approved_by` are history — written and read
by nothing.** They stay in the schema only because migration 0035 backfills
`sent_to_scheduling_at`/`_by` FROM them, so a show handed off under the old system keeps its
state. Don't resurrect them for anything new; `lib/showStatus.ts` reads `sent_to_scheduling_at`
exclusively now.

**The permission door — "holds `can_manage_scheduling` AND the show is sent" — replaced the
old `scheduler_id` arm in the SAME five places**, because all five had grown their own copy of
"can a scheduler see this": the `shows` SELECT policy, `my_pm_show_ids()` (so a scheduler
counts as PM-side once a show reaches them), the `timecards` and `punches` SELECT policies, and
the `timecard_day_rates` view (SECURITY DEFINER, so it always needs its own copy of the shows
rule — the same lesson 0026 already taught once). Miss one of the five and a scheduler can see
a show's roster but not its punches, or the reverse — pinned by `rls.mts`.

**`/dashboard/schedule` gets a Needs-scheduling list** (`lib/schedulingQueue.ts`,
`components/NeedsSchedulingList.tsx`): every sent show that still has an open slot, a booking
waiting on a reply (pencilled/invited), or a position-slot flag, oldest-sent first — scoping
is RLS, so a scheduler's session only ever returns shows they're entitled to. A sent show with
nothing left to do simply doesn't appear; it isn't a "done" list, it's a work queue.

**The ready email has ONE gate: `lib/showReadiness.ts`'s `maybeSendReadyEmail(admin, showId)`.**
Two callers — `/api/bookings/respond` after a confirmation, `/api/pm/accept` after the PM's
acceptance stamps land — because either one can be the event that completes a show (the last
open slot gets confirmed, or a PM accepts a show that was already full). "Ready" means an
accepted PM AND no open slot AND no booking still pencilled/invited; a show with no positions
and no timecards at all is "nothing to staff," not ready. **The stamp is claimed BEFORE
sending, with a conditional `UPDATE ... WHERE ready_email_sent_at IS NULL`** — two confirmations
landing at once would otherwise both read the column as null and both fire Resend; only the
first claim's `UPDATE` matches any rows, so the loser sees "already sent" and does nothing. If
the send itself then fails, the claim is released so the next trigger can retry — and a failed
release is logged loudly rather than silently leaving a show stamped sent with no email ever
sent. Once sent it never resends, even if a slot later reopens — this is a "you're staffed,
go" email, not a live status page. The function never throws into its callers; every branch
returns `{ sent, reason }`, and both call sites' error logging shares `isExpectedReadyReason()`
so "already sent" doesn't spam the log next to a real failure.

**`staffing_events` (0035) is the digest's diary, and the digest is a SEPARATE email from the
ready email — it only starts once the ready email has already gone.** `lib/staffingEvents.ts`'s
`logStaffingEvent()` is best-effort (never throws, console.error and move on — it runs after
the write it's annotating has already landed, so it must never make that write look failed);
writers are `/api/bookings/respond`, `FillPositionPicker`, `PositionDefsSection`,
`RoomActionsMenu` and `StaffRoomModal`. `app/api/digest` (GET, `CRON_SECRET` bearer like
keepalive, allowlisted in `proxy.ts`, `vercel.json` cron `30 23 * * *` — 11:30pm UTC) finds
every show with an accepted PM, a `ready_email_sent_at`, not finalized or archived, that has
unsent `staffing_events` rows, builds one email per show, and marks those rows sent. Each
line's status is looked up FRESH against the show's current timecards at send time, not frozen
at the moment the event happened — a person booked and then later declined shows as "declined,"
not "accepted," even though the event that triggered the line said "booked." A failure on one
show (bad PM email, a send error, an unexpected exception) is logged and skipped; the run
still processes every other show, and the unsent rows stay unsent so the next day's run tries
again rather than losing the event.

**`staffing_events` carries TWO stamps and they are not interchangeable.**
`sent_at` means the row appeared in the PM's evening digest; `crew_told_at`
(0040) means somebody passed the change on to the CREW MEMBER. Different
audience, different day — reusing one for the other would make the digest
silently mark people as told. The Scheduling screen reads the second: any row
with a notifiable kind and no `crew_told_at` is somebody nobody has told,
listed by `components/CrewNoticesBar.tsx` under the strip with **Tell them**
and **Already told them**. Notifiable is any DATE change, added or subtracted
(Dan, 2026-09-09) — `moved`, `released`, `extended`, `days_changed`.
Deliberately not `booked`, because the booking request is how somebody is told
they are on a show at all, nor `accepted`/`declined`, which are the crew
member's own answers.

**AND ONLY IF THEY EVER KNEW.** Dan, 2026-09-15, removing somebody who was still
Not Asked and being prompted to tell them: *"He did not even know he was
tentatively scheduled."* Being ASKED is the moment a person learns they are on a
job — the same reasoning that kept `booked` off the list — so a change to
somebody nobody has contacted is news to nobody, and prompting about it is how
schedulers learn to ignore the count. `worthTelling()` in `lib/crewNotices.ts`
is the rule: **asked OR confirmed, not confirmed alone**, because somebody who
was asked and has not replied may have the dates in their own diary and is owed
the news just as much. The decision is made at WRITE time — pass
`nothingToTell` to `logStaffingEvent`, which stamps `crew_told_at` on the way in
— because once the timecards are deleted the status that answers the question is
gone. The row is still written: the PM's digest should carry it either way.
All three writers of a notifiable kind do this now:
`/api/bookings/remove` reads the status off the cards it is deleting;
`RoomActionsMenu` takes it on `RoomCrew`, which the tracker fills from the
timecard it already selects; and `AddDayButton` reads it back off the rows
`extend_all_day_positions` just wrote, because the RPC returns who it booked and
not what state they are in — and since the extension KEEPS a person's answer
(0036) that read IS their standing status. **The bar and the in-place offer are
one judgement**: each of those writers also filters the people it offers to tell,
so a Not Asked person is neither counted nor suggested. **The second button is not a convenience**: if the only
way to clear the count were to send an email, people would send unwanted ones
or learn to ignore the number, and a counter everyone ignores is worse than
none. It runs BEFORE the has-an-email check, so somebody with no address on
file can still be cleared instead of sitting there forever. The rule is
`lib/crewNotices.ts` (pure, unit-tested); the stamping is
`/api/crew/days-changed`, which takes `markOnly` for the no-email path.

**A MOVE TO ANOTHER DAY UN-ASKS THE PERSON** (2026-09-09,
`moveResetsAnswer` in `lib/scheduleBoard.ts`). They answered about the day they
were on; nobody has asked about the new one, and leaving the answer alone is
how a show comes to read as fully staffed with somebody confirmed for a date
they have never heard of. Only that day resets — their other days are still
days they agreed to — and only when the DATE changes: shuffling rooms on the
same day keeps the answer. Losing days deliberately does NOT reset anything
(you do not need somebody's consent to not need them), and neither does Add
Day, which keeps the answer on purpose (0036).

**`extend_all_day_positions(show, work_day)`** is Add Day's answer to "positions by kind"
making plain copy-crew stop making sense: once a show has position DEFINITIONS, adding a day
should top up the all-day ones automatically rather than asking the PM to re-staff by hand.
For every `day_kind = 'all'` definition, it books whoever held one of its slots the day
before into the first open slot of that definition on the new day (SECURITY INVOKER, so the
ordinary `timecards` write policy still decides who may call it) and returns who it booked —
`AddDayButton` logs an `extended` staffing event for each and offers the crew change notice
for the same people, because their schedule just grew without them being asked. The extended
booking KEEPS the person's `booking_status` (0036) — somebody confirmed for the whole run is not
re-asked because the run got a day longer. **On the tracker the refresh WAITS for the notice**:
the tracker renders the Add Day circle only on the last day, so refreshing the moment the new
day exists unmounts the button — and the notice with it — from the day the PM is still looking
at (found on the phone tracker 2026-09-07; Edit Show keeps its button, so it never showed
there). `AddDayButton` therefore refreshes from the notice's `onDone`, not before.

**A hand-staffed person is NOT staffed until somebody has said yes** (Dan, 2026-09-07: "We
can't count them as staffed if they haven't confirmed"). `timecards.booking_status` defaults to
`pencilled`, and only two things ever write `confirmed`: the person pressing Confirm on
`/book/[token]`, or the scheduler recording the answer they were given — the Positions panel's
**Yes / No** beside anyone `pencilled` OR `invited` (`POST /api/bookings/record`, through the
caller's session, show-wide like a decline). That route logs the `accepted`/`declined` staffing
event and runs `maybeSendReadyEmail`, so a yes written down by phone can be the one that
completes the show exactly as a clicked Confirm can. Do not make readiness count pencilled crew.

**The 0035 cutover (done 2026-09-07 late evening) had one extra step, kept here for the next
time a visibility rule moves.** The backfill turns every show handed to ONE named
scheduler into a show visible to everyone with `can_manage_scheduling` — and INVISIBLE to that
named scheduler if they do not hold the permission (they had access through `scheduler_id`
alone). Before `--prod`, run read-only:
`select s.id, s.name, s.scheduler_id from shows s where s.call_approved_at is not null and not
exists (select 1 from memberships m where m.profile_id = s.scheduler_id and m.organization_id =
s.organization_id and m.can_manage_scheduling)` and grant the permission (or a manual
`show_assignments` row) to anyone it returns. After: the count of `sent_to_scheduling_at is not
null` must equal the old `call_approved_at` count.

**Crew change notices are offered, never automatic, from three places**: `PositionDefsSection`
(a Move or a Release), `RoomActionsMenu` (removing someone from a room) and `AddDayButton` (the
extension above). `components/CrewChangeNotice.tsx` is the same in-place confirm-bar shape as
`PmField` — a suggestion, not a dialog blocking anything — and posts to
`POST /api/crew/days-changed { showId, crewMemberIds }` (session, scheduling-gated, the
caller's RLS decides what's readable — no service role, because this only reads and emails).
`lib/daysChangedEmail.ts` lists only that person's LIVE days (a declined day is never one of
theirs) and the route de-dupes so nobody named in two rooms on the same show gets counted, or
named, twice.

**`npm run preview:emails`** (`scripts/test/preview-show-emails.mts`) prints every email this
piece introduced — plus the reworded handoff email — without sending one, the same shape as the
existing PM-invite and booking-message preview scripts. Test count as of 2026-09-17:
payroll 42 + schedule 346 + clock 124 + rls 131 = 643 assertions.

Plan: `docs/superpowers/plans/2026-09-07-scheduling-queue-and-pm-emails.md`.

### The Scheduling screen (2026-09-08) — and what left the tracker

**The tracker is show day. Scheduling is weeks earlier, at a desk, and now has its own screen.**
Dan, testing piece C on the preview: *"Too much lives there. I think we need to rethink the
scheduler page. Maybe scheduling is separate from the tracker."* And repeatedly: *"the tracker
should be simple."* Spec: `docs/superpowers/specs/2026-09-07-scheduling-screen-design.md`.
Plan: `docs/superpowers/plans/2026-09-07-scheduling-screen.md`. No migration — composition of
what piece B and piece C already built.

`/dashboard/shows/[id]/schedule` is **a grid: rooms down the side, days across the top**, ruled
like a table — a room is a strip, and under it one ROW per position, read across the week. Tap
**Open** and `FillPositionPicker` opens in a full-width row under that room (never a dialog over
the cell). Tap a **chip** and the answer menu opens in place. A booking whose day no longer fits
its definition says **Day no longer fits** and opens Move / Keep / Release right there. Above the
grid, one strip: the counts, the PM chip, **Ask everyone pencilled**, and Send to scheduler /
With scheduling since …. **The PM's chip is a control too**, for the same reason a
crew member's is (Dan, 2026-09-08: *"Why would the PM say not accepted yet? Instead of the same
pill actions as the crew?"*): a PM says yes on the phone as often as crew do. Tapping it records
the acceptance — which grants the show, so the confirm says exactly that — resends the
invitation, or goes to Edit Show to change who it is. Below it, the definitions editor
(`PositionDefsSection`, unchanged — Edit Show keeps its copy). Reached from the tracker header,
from Edit Show, and from every Needs-scheduling row, so **a scheduler never has to open a
tracker**. Desktop-first, like New Show; it scrolls sideways on an iPad and is not built for a
phone.

**The fill picker is capped at 620px and its rows ARE the buttons.** It opens inside a grid that
can be 1200px across, and at full width the name sat at one end of a candidate row with its Book
button at the other (Dan, 2026-09-08: *"the name and book are so far apart"*). So the panel is a
slip at the left of the row it belongs to, and clicking anywhere on a candidate books them; the
right-hand end carries a word rather than a control — **Book**, **Book anyway** for a conflict or
a decline, **In room** when they are already there and it is refused.

**The fill picker scrolls itself into view.** It opens under the row it belongs to, and the grid
is its own scroll box, so on a row near the bottom it opened out of sight and the only thing that
happened on screen was the button reading "Filling…" (Dan, 2026-09-08). The scroll is instant,
not smooth: a smooth scroll is driven by animation frames and silently does nothing in a
backgrounded tab.

**The day header and the position column stay put** (Dan, 2026-09-08: *"Can the position date
header be sticky to the top?"*). The grid is its OWN scroll box to make that possible: a
horizontal scroller is a vertical one too — CSS turns the other axis to `auto` whatever you ask
for — so a header sticking to the page would leave with the box. Two traps came with it, both
fixed and both invisible until you scroll sideways: the rows are block-level, so without the
grid's own width (`190 + days × 150`) a sticky header's BACKGROUND stopped at the box edge and
the rows underneath showed through the right-hand days; and a room strip that already spans the
scroll cannot stick to the left, so the room NAME is what sticks, not the strip.

**IT IS A GRID, AND A GRID KEEPS ITS ROWS.** The first cut stacked whatever a room-day held into
its cell, and Dan took it apart in two messages (2026-09-08): *"Why are the names in different
orders?"* — slots are per room-day rows and filling one takes whichever is open, so the same four
BO Techs came out in a different order in every column — and then *"Shifting things down when a
stagehand joins and not having them line up doesn't make sense. Make this more gridline with
lines and line everything up down the row."* So `buildBoard` builds a room as LINES, one per
position, each running the width of the show: a person holds ONE line all week, an unfilled slot
shows Open on the line's day, and a day the position is not needed is simply blank — nothing ever
shifts because a stagehand joins on Tuesday. Lines are packed, so two people who never work the
same day share a line rather than each holding a mostly empty row; the busiest person takes the
top line. Roles keep the room's own order (where each first appears in its slot list); a role
that only exists because somebody was hand-staffed sorts last. **Rooms keep the order they were
ENTERED IN** — `buildBoard` sorted the names alphabetically until 2026-09-16, which put Breakout A
above the Keynote Hall and made one show read one way here and another on the tracker (Dan: *"I
would like them to go in the order entered in the show creation page, just like it is in the
tracker"*). Both pages already read rooms `.order('created_at')`; a name takes the position of its
FIRST appearance, so a room added later lands at the end rather than jumping into the middle of
the sheet because of its initial. **EDIT SHOW HAD THE SAME BUG AND WAS FIXED A DAY LATER**
(2026-09-17, Dan adding positions to a show he had just built): its Positions list sorted the
names alphabetically AND its rooms query had no `.order()` at all, so removing the sort alone
would have left them in no order. Any third screen that lists rooms needs both halves. Inside a cell the chip ALWAYS sits
under the name rather than beside it: wrapping only when a name was long put the control in a
different place in every cell, and a column you scan cannot have its buttons wandering.

**The counting rules are in `lib/scheduleBoard.ts` and are unit-tested, because the units are
what got misread before** (Dan on a "12 waiting" that was person-days: *"There are not 12 people
on the Test Show 3"*). The strip reads `12 of 20 positions confirmed · 2 people waiting · 3 open
· 1 to sort out`: **positions** are grid entries — one person on four days is four positions, and
the word "positions" is on the line on purpose; **waiting** is distinct PEOPLE, the same unit and
wording as the Needs-scheduling row. Counts are computed FROM THE CELLS, so the strip can never
disagree with the grid. **A person staffed by hand with no slot** (StaffRoomModal, Copy Crew, Add
Day) is a real booking and appears on the grid and in the counts; leaving them off would make the
screen lie about who is on the show.

**What left the tracker:** the room ⋮ → Positions panel (`CrewCallModal`, deleted), the Fill
picker's tracker entry point, and the open-position rows (`OpenPositionRow`, deleted). The
tracker keeps exactly ONE scheduling thing: the status chip on a crew row, and only while an
answer is owed — a confirmed person's row is name and role. The room ⋮ is back to room jobs:
Edit crew, Rename room, Delete room.

**`BookingStatusChip` has two contexts.** `tracker` (the default): a confirmed chip renders
nothing, and the menu is Confirmed / Declined (Dan, 2026-09-08: the words on the menu are the
statuses themselves, not a second vocabulary on top of them). `scheduling`: the confirmed chip IS shown and
tappable (that is where "they backed out" gets recorded), and a pencilled chip also offers **Ask
by email** — the single-person ask the Positions panel used to hold. The chip re-seeds its status
from its prop on every refresh: recording an answer is show-WIDE, so one click changes every day
that person holds, and on this screen those other days are on screen (an effect, not a `key` —
a key would remount the chip and close an open menu when a sibling's refresh lands).

**"Ask everyone pencilled" appears only while somebody has not been asked.** It emails people
whose every live booking is still `pencilled`, so once they have all been asked it had nobody to
write to and said so only after being pressed (Dan, 2026-09-08). Both the Scheduling strip and
each Needs-scheduling row now gate on a count of exactly those people — `pencilledPeople` on the
board summary, `pencilled` on the queue summary — not on "somebody has not answered", which
stays true long after everyone has been asked.

**Remove offers THIS DAY or the whole show, and refuses on punches per day**
(`app/api/bookings/remove`). It was show-wide only until 2026-09-15, on the reasoning that
everything else the chip does is show-wide — and that survived until Dan tried to use it: *"I just
tried to remove a person from one day. Under the idea that they weren't available. I could not
remove from just one day, it pulled from all"*, and then *"Without day editing capabilities, this
grid is nothing more than an overview of the week."* Somebody losing a Thursday is ordinary; making
a scheduler drop the run and rebook four days is not.

**The distinction that holds is ANSWER versus ACT.** Recording Confirmed or Declined stays
show-wide, because that is the crew member's answer to being booked and they did not answer one
day at a time. Removal is the scheduler's own act on a date, so it is offered by date: the menu
carries **Remove this day** above **Remove from the show**, the day first because it is the
commoner one. A booking that only runs one day shows the single **Remove** it always had, and so
does the tracker, which passes no dates.

The route takes an optional `dates` — omitted still means the whole show, which is what every
earlier caller meant. **The punch guard is per day too**: a punch on Monday is no reason to refuse
giving Thursday back, and the refusal names the days to go and clear. **The notice follows what
actually happened**: losing every day sends the removal wording ("you are no longer on Northwind"),
while losing some sends the ordinary change notice through `/api/crew/days-changed`, which lists a
person's LIVE days — after the delete those are exactly the days they have left, so the remove
route never grew a second copy of that email. It deletes every timecard of theirs on the show, declined rows included, so
nothing of theirs is left behind — but a timecard carrying PUNCHES is worked time, and the route
refuses rather than take real hours out of payroll to tidy a schedule ("Clear those on the
tracker first"; the absence flags are what a day that went wrong is for). Authorization is RLS,
the delete is verified, and a `released` staffing event is logged. **Telling them is a yes/no in
the same breath, not a second dialog**: a pencilled person was never contacted, so the slip just
asks to remove; somebody ASKED or CONFIRMED is expecting to work, so the slip says which and
offers **Remove and tell them** beside **Remove, say nothing** (Dan, 2026-09-08). In the menu,
**Confirmed and Declined are both ink** and only Remove is red: they are answers being written
down, and the red belongs to the one item that destroys something (Declined was danger-coloured
until Dan said he could not tell it from Remove at a glance). The email is the
crew change notice's removal wording — `buildDaysChangedEmail({ removed: true })`, "you are no
longer on Northwind" — because a person with no days left must not be sent an empty schedule.

**Booking somebody who DECLINED is an UPDATE, not an insert** (`FillPositionPicker`, fixed
2026-09-08 while proving this screen). A decline keeps its timecard on purpose (0012) and
`timecards_room_crew_uniq` has no status predicate, so that row still occupies (room, person) —
inserting a second one is refused by the index, which made "Book anyway" on a decliner impossible
however many times it was pressed, with a clash message that named nobody. Reviving their own row
is what "they changed their mind" means, and it keeps THE ONE RULE: nothing is deleted.

**EVERY SCREEN OF A SHOW LINKS TO THE OTHER THREE** (`components/ShowNav.tsx`, 2026-09-17). A
show has four screens and only the TRACKER carried links to the others, so it was a hub
everything routed through: Edit Show to Scheduling meant two hops through a screen you did not
want (Dan: *"the only place I can go is back to the tracker then to the edit show or
scheduling"*). The nav REPLACES the old "← Back to …" line on Scheduling, Edit Show and Reports
rather than sitting beside it — the tracker is one of the four, so a back link to it would say
the same thing twice — and keeps a "← Shows" out to the list. The current screen renders as a
marked span, not a link. **The Scheduling item is gated on the module** (`canUseScheduling`, or
on Edit Show the presence of its `scheduling` prop, which is omitted when the module is off);
everything else is safe to offer because all three screens already refuse anyone who is not
PM-side. **The tracker uses it too, since 2026-10-15.** It did not at first: its desktop header
already carried the same places as ghost buttons beside Add Room, and its phone header as two
icons, and show day was judged not the screen to redesign for symmetry. Dan found the opposite
(*"The menu moves between Tracker, Scheduling and Edit show and reports. It's a bit
confusing"*): the menu sat ABOVE the title on three screens and BELOW it, in a different shape
with different words ("View Report"), on the fourth — and the phone tracker had no Scheduling
link at all. Now it is the first line of all four, in one place; "+ Add Room" stands alone on
the tracker's strip and the add-crew icon alone beside the phone title. Its links are
`prefetch={false}` for the tracker's sake (the 23-render storm), and **on a phone "← Shows"
takes its own row** — measured at 375px, the four tabs fit the row and the back link is what
wrapped REPORTS onto a second line by itself.

**THE DEFINITIONS EDITOR PAINTS FIRST AND SAVES A BEAT LATER** (2026-09-17), the same rule as a
punch on the tracker. Every tap used to be its own write plus a `router.refresh()`, and a custom
date is tapped several times in a row — so picking four days out of six was four writes and four
full page refreshes, each re-rendering the section under the cursor (Dan: *"when I remove a day in
custom days, it reloads and jumps each time"*). The old guard also returned early while a write
was in flight, so a tap in that window did not even paint. Now the tap paints, the write follows
600ms after the tapping stops, and the one refresh the flags and the tracker's open rows need
happens at the end. The diff is against what the DATABASE holds (`savedRef`), not against what is
on screen, because the screen is deliberately ahead of it. **A Save button was offered and Dan
declined it** (*"works well. I think we can leave it as it"*): every other field on Edit Show
saves itself, so a button on this one section would make the page's own "changes save
automatically" a lie. The known trade is that a tap in the last 600ms before the tab closes is
best-effort — it is written, but it cannot be awaited.

**The fill picker's day chips are in DATE order**, with the clicked day in its own place in the
week rather than leading the row — it led whatever its date until 2026-09-17, so a position opened
on the Wednesday read "Wed 23 · Mon 21 · Tue 22 · Thu 24". It is still the one chip that cannot be
dropped, and it still wears ink rather than accent to say so.

**Two things deliberately did NOT move here**, so don't go looking for them: setting a person's
travel day (the tracker's flag pills own it — the Positions panel could set it at booking time
and no longer can), and editing day activities (the grid's day header shows each day's label and
tint, which is what explains which cells exist; changing them stays on Edit Show).

### Already built — do not rebuild these

- **Scheduling (2026-07-28; in production since the 2026-08-06 cutover).** The whole workflow:
  - `/dashboard/schedule` — **the scheduler's work queue, and nothing else since 2026-09-08.**
    It used to carry a chart under the queue: shows down the side, dates across the top, a
    headcount in each cell, with an unstaffed show day drawn as a visible gap. Dan asked what it
    was for, and the honest answer was that the queue built after it does the same job better —
    it lists the shows needing work and says why, instead of leaving you to spot a gap. Two
    other things sealed it: **the headcount could not tell the truth**, because it counted people
    booked rather than people who had said yes, so a show nobody had answered looked exactly like
    a confirmed one; and it never answered the question its shape implied. Turning it round into
    a CREW chart — "is Alex free next Tuesday" — is the version that would earn its place, and
    Dan killed that too: *"The number of people that would need to be on that sheet would be
    terrible to look at."* A directory of dozens, nearly all idle in any given fortnight, is not
    a chart anybody reads. **Do not rebuild either without asking.** Availability is still
    checked where the decision is actually made: `FillPositionPicker` warns that somebody is
    already booked that day, inside this company only. Deleted with it: `components/ScheduleGrid`,
    `components/ScheduleAgenda`, `lib/schedule.ts` (the only cross-show query in the app) and 35
    assertions in `schedule.mts`.
  - **Positions** — `crew_call_positions`, one row per person per day, hung off a room. Built in the rooms×days grid on `/dashboard/shows/new` or from a room's ⋮ → Positions. `lib/crewCallGrid.ts` is the pure model; `lib/crewCall.ts` has `summarizeCall`/`describeCallSize` and the day-scope helpers.
  - **The scheduling queue** — `shows.sent_to_scheduling_at`, sent from the show page to EVERY member holding `can_manage_scheduling` (nobody owns a sent show; see piece C below). Requires at least one position. `shows.scheduler_id` / `call_approved_at` are history, superseded 2026-09-07.
  - **Booking requests** — `booking_invites`, with **Confirm and Decline as two BUTTONS in the email** (2026-09-08, Dan: "This should have a Accept or Decline button. Not a link to accept or decline"). Confirm answers on arrival — `?a=confirm`, handled by the page through `lib/bookingResponse.ts`, the same function the page's own buttons post to. Decline does NOT answer on the link: `?a=decline` opens `/book/[token]` with the note box ready, because a decline carries a message to whoever is staffing the show and the reason is the useful part. No login either way. The SMS version still carries **no link at all**, deliberately. `booking_status` on `timecards` is `pencilled → invited → confirmed | declined`. A decline frees the position (partial unique index) while keeping the row.
  - **Filling positions** — `FillPositionPicker`, role-filtered, warns on conflicts *within this
    organization only* — **across every day the booking covers, not just the day clicked**. That
    scope was the clicked date until 2026-09-16, which was right while a click booked one day and
    became a hole the moment the row booked the whole run (2026-09-15): somebody free on the
    Wednesday could be booked straight over a job they held for the rest of the week, silently.
    The warning names the show AND the overlapping dates (`lib/bookingConflicts.ts`, unit-tested)
    — "Booked on Harbour Point Gala — Tue 6 – Wed 7 · Booked on Westbrook Sales Meeting — Sat 10"
    — because a run is booked in one press, so "they are busy" without "on which days" gives a
    scheduler nothing to judge with. Grouped by show, days compressed, and a merely-asked booking
    reads "Pending on" rather than "Booked on": it has not taken the day off the table. Reached by tapping **Open** in a cell of the Scheduling screen (the tracker's open rows and Positions panel are gone since 2026-09-08). Since piece B it books a definition's other open days too (a checklist, one insert), and since 2026-09-08 booking somebody who DECLINED revives their own row instead of inserting a second one.

This list drifted badly once and sent a session off to re-implement finished work. If something here looks missing, search the repo before believing it.

- **Crew clock links (2026-09-04/05)** — the whole no-login punching workflow: `clock_links`
  (personal links + one venue QR per show), the Crew Clock panel on Edit Show with the
  Slack-ready list and the printable QR sheet, the public `/clock/[token]` page with day arrows,
  the two POST-only API routes, the tracker's crew-entered mark and the Final Report's count.
  See the dedicated section above before changing any of it.
- **Admin UI for user privileges** — `app/dashboard/team/` + `PermissionsEditor.tsx`, gated on `can_manage_users`.
- **`day_rate` column-level lockdown** — done, and this entry replaces a stale "not yet built" one that survived here after the work shipped. `authenticated` holds **no `SELECT` grant** on `timecards.day_rate` or `rate_cards.day_rate`; reads route through the `timecard_day_rates` / `crew_rate_cards_visible` SECURITY DEFINER views, which check the caller's permission per query. Re-verified on production 2026-07-27: a direct read returns `42501` for every account including admins, and the write side is guarded separately by `enforce_pay_rate_write_permission` (raises on UPDATE, silently drops the rate on INSERT so staffing still works). This is what makes "the PM never sees the numbers" a real boundary rather than a convention.
- **Multi-organization data model** — one login can hold memberships in several organizations, with separate permissions in each, and switch between them from the account menu. `memberships` is the source of truth; `profiles.organization_id` and the 18 `can_*` columns still exist as a derived mirror and are due to be dropped. See migrations 0001–0006.
- **Email report delivery via Resend** — the Final Report (`api/reports/final/route.ts`), which also locks the show.
- **"Join the Beta" interest form** — `/join-beta` + `api/beta-signup/route.ts`.
- **Per-crew timesheet Text/Share/Copy** — `SendHoursButton.tsx`.
- **Named payroll presets, Continuous Time, Pay As Half Day UI, room rename/delete, per-crew removal, show archiving, batch travel-day toggle, reset punches, Copy Crew, Add Day from the tracker** — all shipped.
- The whole Settings page: 24-hour time, Shoulder Surfer Mode, org-wide timecard rounding, AV Roles editor, payroll presets, Final Report recipients.

## The copy pass (2026-09-09)

Every message this app sends was written by Claude, and none of it had been read by the person
whose name goes on it. Dan read all eleven, one at a time, and wrote several of them himself.
What follows is the set of RULES that came out of it — the individual wordings live in the files.

**ACCEPT AND DECLINE. Those two words, nowhere else, green `#1A7F37` and red `#C0392B`.** Three
emails had three different pairs ("Yes, I'll do it", "Confirm", "Yes, that works") and the two
public pages had two more. Dan, having asked more than once: *"I need an accept and decline. I do
not know how many times I have to say this. No other wordings. Green accept, red decline."* The
pages use a `good` Button variant off the existing `--good` token, so they follow the theme.
Pinned by tests on both the words and the hexes.

**AN ANSWER FROM AN EMAIL IS FINAL** (*"An email button press is final"*). Both reversals are
gone — no "Change my answer" on `/book`, no "Actually, I can do this show" on `/pm` — and the
state behind them was deleted rather than hidden. Somebody whose situation changes rings whoever
booked them; a decliner is re-booked from the Scheduling screen, where `FillPositionPicker`
revives their own row. This REPLACES the earlier "there can be a reversal" design. The note after
a PM's decline survives: it undoes nothing.

**THE SIGN-OFF SAYS WHO CAUSED THE SEND.** "Sent by CrewTracker.app" when the app decided — the
evening digest, and the fully-staffed email that fires when the last confirmation lands. "Sent
from CrewTracker.app" when a person pressed something — every invitation, request, notice,
decline notice, handoff, the Final Report and the texted timesheet. The rule is written into
`lib/sendEmail.ts`, the one door, so a tenth sender has to choose.

**A CREW DAY IS WRITTEN FROM THE CREW MEMBER'S SIDE, in the shop's shorthand**: "Travel +
Load-in", "Show + Load-out + Travel", "Work" where nobody typed the day. `describeDayLines` in
`lib/bookingEmail.ts` is the single builder behind the email, the text, the `/book` page and the
change notice, so they cannot disagree. It used to print the production's day beside the person's
travel flag, which on a travel day read "Travel · Load-in · Travel and work" — the word travel
twice, both halves true, the line useless. When the person's own travel is stated the show's
travel is dropped, because it is the same trip.

**"NOT ASKED", never "pencilled"** — the chip on every crew row, the confirm sentences, and the
Edit Show explainer. The button that emails them all is "Send email invites". The database value
`booking_status = 'pencilled'` stays: renaming a column value is a migration for no visible gain,
the same call `crew_call_positions` already got.

**THE COMPANY INVITES, not a named person.** "Dan Smith at Wood & Waves Productions has invited
you" became "Wood & Waves Productions has invited you", in the email and on the page: a PM works
for the company, and a personal name dates the page the moment that person leaves.

**WHERE means the venue AND the city.** It was `venue || cityState`, so a show with both printed
only the building — and the city is the half that says whether this is a drive or a flight, which
is most of what a crew member is deciding. Email, text and `/book` page all carry both.

**The PM invitation carries the run day by day** (*"It is all about the dates at this point"*),
using `dayLabel`'s own words so the email and the day header cannot describe a day differently.

**The Final Report email lives in `lib/finalReportEmail.ts`**, extracted from its route on
2026-09-09 — being written inline is exactly why it went until that day with no HTML version
while every booking request looked designed. The route still owns the attachments, the recipients
and the lock.

**`npm run email:all` sends all eleven to `DEV_EMAIL_TO`** (`scripts/test/send-all-emails.mts`),
which is the only way to see the HTML as it arrives on a phone; `-- 5 7` sends just those. It
refuses to run against production, where the redirect does not apply and these would be real
emails to real crew.

**Still open from this pass:**
- **The four Supabase Auth templates are edited in the dashboard, not here.** `docs/email-templates/`
  now says the magic-link and password-reset links "expire one hour after this email was sent" —
  that text is NOT live until somebody pastes it in, and it is a lie if the Email OTP Expiration
  setting is ever moved off 3600 seconds. Both facts are in that folder's README.
- **The marketing page and the Join the Beta form have never been read.** They are the only copy
  a stranger meets, and the claims on them are what the terms of service will have to stand
  behind — do it with the legal groundwork item.

## The demo company (2026-09-08)

**There are two organizations on production and both are Dan's.** They were renamed the day the
demo was built, because the names said the opposite of the truth: the live PwC work was sitting in
"Test Production Company" and the spare org was called "Smith Audio, LLC".

- **CrewTracker Shows** (`ccfbe4b6-…`) — the real one. Dan's own shows, real crew, real emails.
  **Nothing may be pressed here**: every scheduling button sends real mail to real people, which
  is why a production check is reads only (see the shipping procedure below).
- **CrewTracker Demo** (`e24655eb-…`) — the safe one. Twelve crew whose addresses are ALL
  `dan+alex@theaudiosmith.com` style aliases and whose phones are all in the `(214) 555-01xx`
  range reserved for fiction, so a booking request, a PM invitation, a removal notice and a ready
  email can be pressed in front of somebody and every one of them lands in Dan's inbox. This is
  the answer to "there is nowhere safe to show the app": dev is on localhost or behind Vercel's
  login, and it is the wrong database to demonstrate anyway.

**Renaming an organization is SQL — there is no field for it.** Settings → Organization carries
only timecard rounding and the Final Report recipients, so both renames were two `UPDATE`s. A name
field on that screen is a small job (the `organizations` UPDATE policy is already gated to
`can_manage_users`, and `name` is not one of the operator-guarded columns) and worth doing before
a customer ever asks.

**`scripts/sql/demo/seed-crewtracker-demo.sql` builds the demo org, and re-running it is the
reset.** It deletes the demo org's shows and crew and builds them again, so a rehearsal that ended
with everything confirmed is one command from being a fresh demo, and the show's dates are
computed from `current_date + 7` so it is always next week. Two guards, both load-bearing: the
organization id is hard-coded AND its name is checked before the first delete, so pointing it at
the wrong database or renaming the org raises instead of deleting somebody's shows; and the file
is sent as ONE query, so a DO block that fails part-way rolls the whole thing back rather than
leaving a half-built show.

    npm run db:sql -- --prod scripts/sql/demo/seed-crewtracker-demo.sql

**The show is built to show every scheduling state at once** — *Northwind Global Sales Kickoff*,
Hilton Anatole, six days (travel · load-in · rehearsal · show · show · show + load-out + travel),
two rooms, six position definitions by kind of day, 33 derived slots. Dan is the PM and has
accepted, and the show is sent to scheduling, so it sits in the Needs-scheduling queue. Of the
crew: four confirmed, two asked and waiting, one declined, one still pencilled, and five positions
open (three Camera Operator, two the decliner's — a declined booking does not hold its slot). Four
more people sit in the directory unbooked so the fill picker has somebody to choose between.

**There is a SECOND demo show, and it is the finished one** —
`scripts/sql/demo/seed-crewtracker-demo-past-show.sql`, added 2026-09-11 while writing the
overview video. *Meridian Partner Summit*, Gaylord Texan, five days ending a fortnight ago,
six crew, 78 punches, closed out and signed off. Northwind is a show being CREWED; Meridian is a
show already PAID, so the tracker, the reports, a texted timesheet and a crew member's own hours
can all be shown without opening the real company.

**And a THIRD show, which exists only to clash** —
`seed-crewtracker-demo-clash.sql`, *Cypress Dealer Meeting* (Dan, 2026-09-11: *"what it looks
like when a crew is already booked for the dates. That is a selling point"*). Three days sitting
across Northwind's SECOND and THIRD show days, with Theo Lindqvist, Nina Brennan and Chris
Ferraro confirmed on it — exactly the people a scheduler reaches for on Northwind's open Camera
Operator, Stagehand and A1 positions. Opening one of those on Northwind's first show day books
cleanly; the next day says **Already scheduled on Cypress Dealer Meeting** and the button becomes
**Book anyway**.

Three things in it are load-bearing. **It is SENT to scheduling**: the picker's conflict query
runs under the caller's own RLS, and a scheduler sees a show only once it has been sent — record
the demo as Sasha with this show unsent and the warning simply does not appear, the app being
right while the demo looks broken. **Its dates are derived from Northwind's**, not from
`current_date`: both seeds date themselves from the day they are run, so a fixed offset drifts
apart the moment they are run on different days, and the overlap has to land on the show days
where the open slots are. **Everybody on it is confirmed and it has no position definitions**, so
it has no open slot, nobody waiting and no flag — which is what keeps it off the
Needs-scheduling list while the demo is looking at that list.

**A FOURTH seed tops the directory up and holds a week hostage** —
`seed-crewtracker-demo-oct-availability.sql` (Dan, 2026-09-15, staffing Oct 1-5 with 3 BO Techs,
1 A1, 1 V1, 1 LD and 1 Stagehand). The twelve people in the main seed hold **no BO Tech at all**,
which was three of those seven positions, so the fill picker opened on an empty list on the
busiest line of the sheet. It ADDS ten people (six BO Techs, an A1, a V1, two LDs) and builds
*Lakeshore Investor Day* across the same five days with ONE person from each of those roles
confirmed on it — so every line meets a clash and every line still has somebody free.

It is the one demo seed that is **additive and safe to run twice**: every insert is guarded on
the person not already being there, and the show is deleted by name first. Its dates are the
first October still ahead rather than an offset from today, because Dan named them — but not a
hardcoded year, since a show in the past raises no conflict at all and the demo would look broken
while the app was right. **Run it LAST**: the main seed deletes every crew member in the org, so
running that afterwards takes these ten with it.

Run all four with **`npm run demo:reset`**, which is the main seed (it deletes every show in the
org) followed by the other three, which each delete only their own by name. Order matters. Two things in it are load-bearing: punches are written BEFORE `finalized_at` is set,
because `punches_blocked_when_finalized` is a trigger and the service role does not bypass
triggers; and punch instants are built from the day's own date `at time zone` the show's zone,
never from a UTC literal — Grapevine is CDT in September, and a hand-written "13:00Z" is how a
demo ends up showing 8am as 1pm.

It is built so every state the reports can show appears somewhere: overtime and double time on
the long days, a plain travel day and a travel-out leg, meal breaks, meal penalties (the 6-hour
grace means a 12:30 lunch on a 7pm wrap earns one, which is realistic rather than a mistake),
one **cancelled** day paying 50%, and Alex Reyes's punches marked `source = 'crew'` so the
tracker's crew-entered treatment is visible. Verified by running the app's own
`loadCrewHours` against it rather than by reading the SQL back.

**Five logins, one per view of the app** (`npm run demo:team`, `scripts/demo-team.mts`), because
one login cannot show what this product does — the permissions model's whole point is that these
people open the same show and see different apps. All four new addresses are aliases of
dan@theaudiosmith.com, all share one password, and all are members of the DEMO org only, so no
password on this list can reach the real company:

| Login | Is | Sees |
|---|---|---|
| `dan@theaudiosmith.com` | Admin | Everything: builds the show, writes positions, names the PM. |
| `dan+sasha@…` | Scheduler (staff + `can_manage_scheduling`) | The queue and the Scheduling screen. Books and asks crew. No pay rates, cannot build a show. **Her permission is OFF right now** — see the note below. |
| `dan+ray@…` | PM (the `pm` preset) | The tracker, punches, reports, rates — on his shows only. He is the demo show's ACCEPTED PM. |
| `dan+meredith@…` | The office (staff, reports and money, no editing) | Reads and exports reports, sees rates, cannot touch a punch or staff anybody. |
| `dan+alex@…` | Crew | Their own six days and their own punches. Nothing else exists for them. |

Two things make that table work and would break quietly if changed. The crew login's address is
**the same address as the Alex Reyes row in the crew directory** — migration 0028 links
`crew_members.profile_id` by email inside one company, and that link is the entire crew-side
story; the seed prints whether it landed. And the seed script makes **Ray** the PM when his login
exists (falling back to Dan when it does not), so the two scripts compose in either order and
re-running the seed does not hand the show back to the admin.

**ONE SCHEDULER AT A TIME, while the video is being made** (Dan, 2026-09-16: *"Currently, I get
all the scheduler emails… Then I will only get one popup"*). Sending a show to scheduling emails
EVERY member holding `can_manage_scheduling`, and in this org every address is an alias of the
same inbox — so three holders meant three copies of one message on his desktop. Only
`dan@theaudiosmith.com` holds it now; `scripts/sql/demo/demo-one-scheduler.sql` is what did it.

**This costs the demo something, so put it back**: Sasha is the persona the Scheduling screen was
built for, and without the permission she cannot open it — the table above is describing a view
she no longer has. `scripts/sql/demo/demo-restore-sasha-scheduling.sql` returns it in one run.
Note `npm run demo:team` would also restore it, since it writes the presets fresh.

The PM invitation itself is already accepted, so Ray's view works out of the box; to demonstrate
the invitation arriving, use the PM chip's "Send the invitation again" — it lands in Dan's inbox
like everything else.

## Shipping migrations to production — the procedure (first run: the 2026-08-06 cutover, DONE)

**Latest run: 2026-10-09, 0045 (detached slot leaves with its person).** Dan, on TxDOT
Breakouts: a Production Manager position on the Scheduling screen that neither Edit Show nor
the tracker showed and nothing could delete. He had added the definition, booked himself,
deleted the definition (0037 keeps a FILLED slot and detaches it — right), then removed
himself — leaving five open slots with no definition and no screen that lists them. Backup
(`backups/crewtracker-2026-10-09T15-44-14.sql`) → `db:migrate --prod` → `db:grants` (no
diff: no table or grant changed) → `db:schema` → commit → `main`. Verified read-only either
side: 14 shows, 568 timecards, 1048 punches, 58 definitions unchanged; slots 351 → 346, the
five TxDOT orphans and nothing else; the trigger present. No app code changed, so the deploy
carried only the migration and the regenerated schema.

**Previous run: 2026-10-01, 0042 + 0043 + 0044 (Show Confirmed).** Backup
(`backups/crewtracker-2026-10-02T01-54-32.sql`, 594 KB) → `db:migrate --prod` →
`db:grants` (header-only diff again, which is the proof `shows` is table-granted
and its three new columns needed none) → `db:schema` → commit both → merge
`scheduling` → `main` @ e18c078 → live check.

**TWO OF THE THREE WRITE EXISTING ROWS**, so it was verified either side rather
than assumed: 13 shows, 396 timecards, 826 punches, 9 profiles, 66 crew, 80 rate
cards, 6 assignments — identical before and after, because both backfills UPDATE
and neither inserts or deletes. All 13 shows stamped confirmed from their own
`created_at`, none left confirmed-but-untold, `confirmed_by` null throughout as
0042 intends. 0044 rewrites a pay-rate guard, so the lockdown beside it was
re-checked on production: the function is still SECURITY DEFINER with a pinned
search_path, its trigger is still attached to `rate_cards`, and `authenticated`
still holds NO SELECT on `timecards.day_rate` or `rate_cards.day_rate` (the two
SECURITY DEFINER views keep theirs, which is how rates are read). `rls.mts` runs
against DEV, which carries the identical migration set — 131 green.

Live afterwards: `/` 200, `/login` 200, `/terms` 200, `/dashboard` 307,
`/book/<bad token>` 200 rendering "This link isn't valid", `www` 308. Reads only,
as production checks have been since 2026-09-08.

**Previous run: 2026-09-20, 0041 (onsite contact).** Backup
(`backups/crewtracker-2026-09-20T22-11-56.sql`) → `db:migrate --prod` → `db:grants`
(header-only diff, which is the proof `shows` is table-granted and the new columns needed no
column grant) → `db:schema` (the two columns and their comments, nothing else) → commit both →
merge `scheduling` → `main`. Writes no existing rows: both columns are nullable and a show
without them renders no contact block.

**Previous run: 2026-09-09, 0040 (crew_told_at).** Backup
(`backups/crewtracker-2026-09-09T20-05-07.sql`) → `db:migrate --prod` →
`db:grants` (header-only diff: the column needs no grant, `staffing_events` is
table-granted) → `db:schema` → commit both → merge `scheduling` → `main`.
Verified read-only either side: 6 shows, 211 timecards, 467 punches, 8
profiles, unchanged. The backfill wrote nothing because production had no
staffing events yet — the scheduling flow has not been used on it — so the
"everything so far counts as told" clause was a no-op there and matters only on
dev and in future.

**Previous run: 2026-09-08, 0038 + 0039.** Backup (`backups/crewtracker-2026-09-08T17-18-02.sql`)
→ `db:migrate --prod` → `db:grants` → `db:schema` → commit both generated files → merge
`scheduling` → `main` @ 16fe900 → live check. Verified read-only either side: 6 shows, 261
timecards, 475 punches, 4 profiles, 2 assignments, unchanged; `shares_my_organization` present
and SECURITY DEFINER; the profiles policy carrying it; both `pm_invites` columns there; the
schema diff nothing but those two changes. Live routes 200 / 200 / 307 / 401. **Dan could not
smoke-test the app itself — crewtracker.app has real crew on it, and every scheduling button
sends real email — so the verification was reads only.** That is now the normal constraint: a
production check means HTTP status codes, read-only SQL, and looking at screens, never pressing
anything that reaches a person. It is also why the demo-company backlog item exists.


**The 2026-08-06 cutover shipped everything**: migrations 0011–0016 applied to production
(verified: all 161 existing timecards backfilled to `booking_status='confirmed'`, zero nulls;
day_type column, crew_call_positions and booking_invites present; 16 rows in
schema_migrations), grants.sql regenerated from production — which closed the known drift, it
now carries booking_invites, crew_call_positions and the 0012/0015 column grants — and
`scheduling` merged to `main`, deploying the scheduling feature and the full Showbill/Open
Paper redesign to crewtracker.app. Backup taken first: `backups/crewtracker-2026-08-06*.sql`
(Dropbox-synced off this machine).

**The procedure below is reusable for every future migration.** In this order — each step
exists because of a specific failure mode:

1. **Fresh backup first**: `npm run db:dump`. backups/ is gitignored but Dropbox-syncs.
2. **`npm run db:migrate -- --status --prod`** to see the pending list, then
   **`npm run db:migrate -- --prod`**. Write and verify on dev first, always; the branch
   preview exercises dev, so a feature working on preview is the proof. Migrations are
   forward-only; the backup is the undo. If a migration writes to existing rows, say so in
   its header and verify the write with a read-only check afterwards.
3. **Immediately after: `npm run db:grants`, and commit the regenerated `scripts/sql/grants.sql`.**
   Order is critical — db:grants reads PRODUCTION, so running it before step 2 silently writes
   a grants.sql missing whatever the migration granted. Skipping it means the next database
   rebuild loses those grants and the affected queries return 42501.
4. **Only then merge/push to `main`** (the step that deploys crewtracker.app) and verify the
   live site — including a smoke test of whatever the new migrations enable, since production
   exercises them for the first time only after this deploy.

**Working rhythm after the cutover**: day-to-day work continues on the `scheduling` branch
(pushes there build a preview against dev); merging `scheduling` → `main` is the deliberate
act that ships to customers, and any pending migrations go through the steps above FIRST.

## Past incidents worth remembering

- **A READ REFUSED AS "NOT SIGNED IN" IS ASKED ONCE MORE, A SECOND LATER**
  (`lib/supabase/retryFetch.ts`, both Supabase clients, 2026-12-09). Dan: a tracker left open in
  a tab came back reading "No days generated for this show yet" until refreshed. The production
  edge logs showed why: the session renewed on return (a token lives an hour), the tracker's
  twelve parallel reads went out a second later on the SAME fresh token, eleven answered 200 and
  `work_days` alone answered 401 — no reason logged. The page took the failed read for an empty
  show. The same refusal on the `shows` read is a `notFound()`, which is the parked "random 404,
  refresh fixes it". The wrapper retries a `/rest/v1/` 401 once after 1 s (a 401 changed
  nothing, so writes are safe too; auth calls and one-shot bodies are left alone), and the
  tracker now THROWS on a failed show or days read instead of rendering empty.
  **The same file says a dropped connection in words**: a request that throws, or gets no answer
  in 15 s, comes back as an error reading "Couldn't reach the server. Check your connection."
  (Dan's wording) instead of "TypeError: Load failed" — reads as a 503 (postgrest-js retries
  those), writes as a 504 (it does not: a lost write is never resent behind anybody's back).
  A timed-out write MAY HAVE LANDED, so a retry must check first: TimeEntryModal reads the punch
  back before inserting again (verified on dev: a landed-but-unanswered save, then Save again,
  left one punch), and BatchPunchBar reloads the page after every attempt. Any page that
  turns a read error into "nothing here" has the same latent bug; check `error` before `data`.
- **EVERY `router.refresh()` PAINTED ONE WRITE BEHIND for nine days, and the fix is one
  component** (2026-10-04 → 10-13; `components/RefreshNudge.tsx`). Dan, on TxDOT: *"I clocked
  the time here and the accrued hours stayed at 0. If I click travel in, the hours populate."*
  Reproduced on a local production build: the refresh after a save went out and came back
  (9 KB, fresh data) but nothing on screen changed — not the row's hours, not the day's
  server-rendered totals — until the NEXT click of any kind, when it all painted at once with
  zero network. Opening the account menu was enough. Bisected by rebuilding: it commits on its
  own with no `loading.tsx` above the page and stalls with one at any level (the per-screen
  skeletons went live 2026-10-04, which dates it). Not the dialog unmounting before its
  refresh, not deferring the refresh a tick, not `useLinkStatus`, not the arrow prefetch —
  each was tried and ruled out. The mechanism is in Next 16.2's `layout-router.js`: with a
  loading boundary a segment carries a `prefetchRsc`, and every change of its content — a
  refresh included — renders through `useDeferredValue(cacheNode.rsc, prefetchRsc)`, old
  content first and the new in a deferred re-render that was never flushed by itself. Any
  state update anywhere re-kicks the scheduler, so `RefreshNudge` (mounted once in
  `app/layout.tsx`, renders nothing) ticks its own state 50/400/1500 ms after every `_rsc=`
  response. 83 call sites of `router.refresh()` were affected and none needed changing. The
  file says how to retire it after a Next upgrade. Found because the TimeEntryModal path was
  the one Dan watched; the same lag was on every chip, flag and Edit Show save.
- **A punch paints at write acknowledgement, not after the page re-renders — "paint first,
  reconcile second".** Until 2026-09-06 every punch save ran `router.refresh()` and the row only
  changed once the entire tracker had re-rendered (~20 round trips), which is what "punches are
  the worst" meant. Now `TimeEntryModal` writes with `.select(...)` — a VERIFIED write, since an
  UPDATE that matches no policy returns success with zero rows — and hands the returned row to
  `TimecardRow`, which keeps a LOCAL copy of its punches and flags (seeded from props, re-seeded
  by a `useEffect` on the prop — deliberately not a `key`, which would remount the row and
  drop an open editor whenever a sibling's refresh landed), paints it at once, closes the modal,
  and only then calls `router.refresh()` so day totals and the batch bar catch up in the
  background. Flag pills flip optimistically and revert on refusal. `BatchPunchBar` writes ONE
  bulk UPDATE plus ONE multi-row INSERT (there is no unique key on `(timecard_id, punch_type)`,
  so no true upsert) and reports what the database actually accepted, not what was asked.
  Measured on dev: row painted at write-ack (992 ms, the instant the modal closed) and survived
  the refresh; "Start All" for 8 = one `/rest/v1/punches` request, 272 ms, 645 ms to summary.
  Any new write path on the tracker follows this shape: verified write → local paint → refresh.

- **Every helper call in an RLS policy MUST be wrapped as `(select fn())`. Bare calls run
  once per row and made the app 100× slower than its own queries.** Measured 2026-09-06:
  one show's punches read in 0.27 ms with RLS off and 30–62 ms with it on (50 ms on
  production), with `shows` scanned five times and `my_organization_id()` invoked ~70 times
  per statement — because a policy term that contains a column reference is a per-row filter,
  and every level of the chain punches → timecards → rooms → work_days → shows → show_assignments
  re-derives "which shows can I see" from scratch. Worse, 0019's `my_perm('…') OR
  is_own_timecard(timecard_id)` made `my_perm` per-row too, and a single punch UPDATE walked
  the whole chain three times — the day it shipped, Dan reported punching had got "much
  slower". Wrapping a call as `(select my_perm('…'))` makes Postgres hoist it into an InitPlan
  evaluated ONCE (verified by EXPLAIN on Postgres 17.6: the call moves from `Filter:` to
  `InitPlan`), and `($1 OR is_own_timecard(timecard_id))` still short-circuits. 0021 did this
  for the shows root, the 0019/0020 write policies, crew_members and the two SECURITY DEFINER
  views: execution 62 → 14 ms on dev, per-row helper calls 70 → 0, same permissions
  (`rls.mts` 45 green). **The chain DEPTH was a separate cost** (~26 SubPlans, `shows`
  scanned 8× per statement) — 0023 removes it by denormalizing `show_id` onto
  rooms/timecards/punches (precedent: `show_assignments.organization_id`), so every policy
  under a show is `show_id in (select id from shows)`. The triggers that derive `show_id`
  are therefore part of the security boundary: they fire on UPDATE OF the parent key AND of
  `show_id` itself, so a client cannot choose it — pinned by seven `rls.mts` checks. Write
  any new policy in the wrapped, one-level form; measure with
  `scripts/sql/checks/rls-cost.sql` (note its nested query touches eight tables, so it
  counts one `shows` scan per table — the app's flat `.in(ids)` reads pay for one); and read
  policy text from `pg_policies` or the migrations, never from `schema.sql`. 0023 reached
  production 2026-09-06 (470 punches backfilled, 0 null, 0 mismatched; the app's punch read
  went from ~14 ms to ~1.5 ms on dev).

- **`npm run build` and `next dev` share `.next`, and building while the dev server runs makes
  every route 404.** The production build overwrites the dev manifests, so `next dev` then serves
  a tree it cannot resolve — the terminal still says "Ready in 331ms" and every page, including
  `/`, returns 404. It looks like a routing or middleware fault and is neither. Fix: stop the dev
  server, `rm -rf .next`, restart. Cost several detours in one session because the symptom
  (everything 404s) points nowhere near the cause (a build ran). If a change needs verifying in
  the browser AND a production build, do the browser pass first.

- **`next dev` blocks cross-origin dev resources, and the failure is a page that renders
  perfectly and does nothing.** Opening the dev server from a phone on the wifi
  (`http://192.168.x.x:3000` instead of localhost) got `Blocked cross-origin request to Next.js
  dev resource /_next/webpack-hmr`, which stops the dev runtime booting, so **React never
  hydrates** — the server-rendered HTML looks completely correct and every tap is dead. Cost a
  long session on the crew clock, where testing on a real phone is the entire point, and it
  survived several wrong theories (viewport meta, horizontal overflow, iOS touch handling, stale
  chunks) because the page *looked* fine and worked perfectly on localhost. `next.config.ts` now
  computes this machine's LAN addresses via `os.networkInterfaces()` and passes them as
  `allowedDevOrigins` — computed, not hard-coded, because DHCP changes the address and a stale
  literal fails in exactly the same silent way. **Dev only**: production has no HMR and ignores
  the setting entirely. If a page ever renders but nothing responds, check hydration first
  (`Object.keys(el).some(k => k.startsWith('__react'))`) before suspecting the UI.

- **The repo lives inside Dropbox, including `.git`.** Mid-session, working-tree files *and* `.git` were replaced by Dropbox sync: `git show HEAD:components/RoomActionsMenu.tsx` returned 131 lines early on and 260 lines later, with `HEAD` reported as the same commit both times. Any file read before that sync completed was stale. Practical consequences: a two-machine edit can corrupt the index or produce torn commits, `git status` can disagree with disk, and analysis done against a partly-synced tree is unreliable. **Re-read files rather than trusting an earlier read in the same session** — and this is a large part of why targeted edits beat whole-file rewrites here, since a targeted edit fails loudly on a stale read while a rewrite silently overwrites from memory. Running only one Claude session at a time avoids the worst of it.
- Invite-seeding logic once fired twice for one org, creating duplicate `av_roles` rows — surfaced as doubled dropdown options on iPad Safari. Fixed via SQL cleanup + guarding on `existingRoleCount` before seeding.
- `TimeEntryModal` used to default new punches to the browser's real-world "today" instead of the show-day being viewed — silently produced a 33.5-hour day and broke short-turnaround detection. Fixed (see [components/TimeEntryModal.tsx](components/TimeEntryModal.tsx)).
- Same bug, different spot: the tracker console picked "today" via `new Date().toISOString()` (UTC), which rolls to tomorrow's date in the evening in any US timezone — opened the wrong day by default. Fixed by computing today's date via `Intl.DateTimeFormat('en-CA', { timeZone })`. **Any "what day is it" logic in this app must derive from the show's timezone, never from UTC or raw `Date()` — this class of bug has now recurred twice.**
- `AddRoomModal` had zero uniqueness check, so the same room name could be added twice to one day. Fixed by checking existing room names (case-insensitive, per work_day_id) before inserting.
- `totalPay` initially miscalculated by multiplying straight-time hourly instead of using the flat day-rate guarantee — corrected against the real Swift source.
- RLS was originally SELECT-only on most tables; INSERT/UPDATE/DELETE policies were retrofitted per table as each feature hit a wall. **Do not assume a new table has full RLS coverage.**
- A plain string constant (`PUNCH_GRID_COLS`, the shared grid template for the tracker console) was exported from `TimecardRow.tsx`, a `'use client'` file, and imported into the server-rendered `shows/[id]/page.tsx`. Next.js can't safely pass non-component named exports across that client/server boundary — it silently serialized the constant into a broken function reference instead of the string, so the header row rendered with no `grid-template-columns` at all (looked like a total layout collapse, not an obvious "undefined" error). Fixed by moving the constant to a plain file with no `'use client'` directive (`lib/trackerLayout.ts`). **Never export non-component values from a `'use client'` file for a Server Component to import — put shared constants in a plain module instead.**
- During the Signal redesign, one push (Edit Show conversion) deployed to production with `x-vercel-cache: MISS` on every request yet kept serving the *old* component markup, even though the source on GitHub was confirmed correct via `git show origin/main`. This wasn't edge/CDN caching (verified via response headers) — it looked like a stale Vercel **build** cache serving an old compiled artifact for that one route. Fixed with `npx vercel --prod --force` (skips the build cache, full clean rebuild). **If a deploy status shows "Ready" and the source is confirmed correct but the live site still shows old UI, don't assume it's browser cache — verify with a `fetch(url, {cache:'no-store'})` from the browser console (or `curl`) to see what's actually being served, and if it's genuinely stale server-side output, force a clean rebuild rather than re-pushing trivial commits and hoping.**
- `Logo.tsx`'s SVG has no `width`/`height` attributes (Illustrator export, just a `viewBox`). The first version of the landing page + login/invite screens rendered it with no sizing class at all, so it fell back to the browser's default SVG box — looked fine in dev screenshots taken mid-flow but showed up huge on `/login`. Fixed by giving the component a default `w-7 h-7` internally rather than trusting every call site to remember to size it. **Any raw `<svg>` without intrinsic dimensions needs either an explicit size or a safe default baked into the component — don't rely on callers.**
- The landing page's hero icon (`next/image`) didn't center under `text-align: center` on its parent — `next/image` renders as a block-level element, and `text-align` only affects inline/inline-block content. Fixed with `display: block; margin: 0 auto;` directly on the image. **`text-align: center` silently does nothing for block-level images/components — center those with margin auto or flex, not text-align.**
- A security fix scoped `show_assignments`' SELECT policy by making it query `shows` — but `shows`' own SELECT policy already queries `show_assignments`, and Postgres refuses to evaluate that circular RLS reference at all (`infinite recursion detected in policy for relation "shows"`), which broke show creation and viewing entirely. Two attempts to fix it via a `SECURITY DEFINER` helper function (first plain SQL, then PL/pgSQL, to rule out planner inlining) both still recursed — **Postgres's RLS recursion guard is structural and per-relation, and does not care about function wrapping, language, or security-definer bypass semantics; two tables whose policies reference each other will recurse no matter how the reference is indirected.** The real fix was to denormalize `organization_id` directly onto `show_assignments` (populated by a `BEFORE INSERT` trigger) so its policy never needs to touch `shows` at all. **Never write two tables' RLS policies that reference each other, even indirectly through a function — break the cycle by denormalizing the key one side needs, not by hiding the reference.** Also: `show_assignments` currently has no INSERT/UPDATE/DELETE policy at all (SELECT-only) — the usual retrofit-as-needed gap in this schema; the next feature that writes to it needs to add one, and should keep the new `organization_id` column and its trigger in mind.
- SQL verification via `scripts/run-sql.mjs`/`DATABASE_URL` connects as a role that bypasses RLS entirely (needed for admin/service-role work) — it can confirm a policy's *text* is as intended, but it can never catch a real RLS enforcement bug (like the recursion above), since that connection never actually enforces RLS. **Real RLS verification requires either a genuine authenticated app/browser session, or a direct REST call using the public anon key** (as used to confirm the `invitations` table leak was actually exploitable, and later actually fixed).

## Environment variables

`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (server-only, never expose to browser) — in `.env.local` and Vercel project settings. `RESEND_API_KEY` (every email). **`NEXT_PUBLIC_GOOGLE_CLIENT_ID`** — the Google OAuth *web* client id, which is public by design (it is in the page source of every site offering Google sign-in; the SECRET is the private half and lives only in Supabase). Present = Google signs people in ON our page; absent = the old redirect button. Deleting it from Vercel and redeploying is the rollback. `CRON_SECRET` (Vercel-only, not in `.env.local` — locks down the keepalive cron endpoint; see Notes). **`DEV_EMAIL_TO`** — the one inbox every email goes to while the app is pointed at a NON-production database (see "One door for email" below). Set in `.env.local` and in Vercel's **Preview** scope; production neither has it nor needs it.

## One door for email (2026-09-08)

**Every message this app sends goes through `lib/sendEmail.ts`, and when the app is not pointed
at the PRODUCTION database it is redirected to a single inbox** (`DEV_EMAIL_TO`), with the
intended recipient written into the subject: `[dev → alex@example.test] You are booked`. Dan:
*"I have real people on the production site. I cannot test there. Emails would go out."* So
testing lives on dev — and dev was sending real mail to whatever address was on the row, which
for the seeded crew is `@example.test`: it bounces, and the bounce rate is charged against
`contact.crewtracker.app`, the same domain the real invitations leave from.

Three things about it that are deliberate:

- **The test is the DATABASE, not `NODE_ENV`.** Vercel builds every deployment as production,
  preview included, and the preview is exactly where the guard has to work because it carries the
  dev database. `NEXT_PUBLIC_SUPABASE_URL` names the project, so that is what decides.
- **It fails CLOSED.** On a non-production database with no `DEV_EMAIL_TO`, nothing is sent and
  the caller is told who it would have gone to. The senders surface that as their usual warning
  ("they are named, but the email did not send: …"), so it is visible rather than silent.
- **Supabase Auth's own emails do not come through here** — magic link, password reset and
  recovery are sent by Supabase over its own SMTP, so those still reach whatever address is typed
  into the login page. That is the one hole, and it only opens for an address somebody types.

All nine senders were converted (`inviteEmail`, `pmInviteEmail`, `callHandoffEmail`,
`bookingEmail`, `readyEmail`, `digestEmail`, `daysChangedEmail`, the Final Report route and the
beta-signup route) and none constructs Resend for itself any more. `routeEmail()` is pure and
unit-tested in `schedule.mts`; a tenth sender that skips the door would be a real bug, so grep
for `new Resend(` before adding one.

## Notes

- Supabase free tier pauses projects after 7 days of inactivity. A **keepalive cron** guards against this: `vercel.json` schedules a daily Vercel Cron (08:00 UTC) that hits `app/api/keepalive/route.ts`, which runs one trivial `select` against Supabase — that query counts as DB activity and resets the 7-day timer. The route is allowlisted in `proxy.ts` (otherwise the auth middleware redirects the cron to `/login`) and gated by the optional `CRON_SECRET` env var (Vercel Cron sends it as a `Bearer` header; unauthenticated hits get `401`). If it ever pauses anyway (broken deploy, disabled cron), just unpause from the dashboard. Note: Vercel Hobby crons run at most once/day, which is why the schedule is daily, not more frequent.
  **It keeps DEV alive too (2026-10-21).** Crons run only on production, whose Supabase client is the production project, so dev was touched only by local runs, previews and the tests — and a quiet week earned the "about to be paused" email. The same route now also reads one row of `shows` from dev with the dev project's ANON key, held on the PRODUCTION deployment as `KEEPALIVE_DEV_SUPABASE_URL` / `KEEPALIVE_DEV_SUPABASE_ANON_KEY` (the values are dev's `NEXT_PUBLIC_SUPABASE_URL` / `_ANON_KEY` from `.env.local`). Anon on purpose: RLS returns nothing, the query still runs, and no project's service key lives in the other's deployment. `shows`, not `organizations` — that table's policy calls a helper anon cannot execute and answers 42501. The JSON carries `dev: "ok" | "skipped: …" | "error: …"`; a dev failure never turns production's keepalive red. If the email comes again, the immediate fix is any `npm run db:sql` against dev.
- **Custom domain:** `crewtracker.app` (registered + DNS-hosted at Netlify via NS1) points at the Vercel app. Only the website records changed — apex `A @ → 76.76.21.21` and `www A → 76.76.21.21`; `www.crewtracker.app` is set to a 308 redirect to the apex in Vercel's domain settings. **DNS deliberately stays at Netlify** so the verified Resend email records (`contact.crewtracker.app`: MX/SPF/DKIM, plus `_dmarc`) are preserved — don't move nameservers to Vercel or those break. Supabase Auth Site URL is `https://crewtracker.app` with `https://crewtracker.app/**` and `https://www.crewtracker.app/**` in the redirect allowlist. All app auth redirects derive from `window.location.origin`, so no code is domain-pinned. To roll back: repoint the apex/www A records to Netlify's IPs (`98.84.224.111`, `18.208.88.157`) and re-add the domain to the Netlify site.
- `crewtracker-lime.vercel.app` remains the stable Vercel origin (still valid); deployment-specific preview URLs are not.
