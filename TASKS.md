# TASKS — Pocket Guard MVP build plan (from setup to release)

Companion to `PRD.md`. Work top to bottom. Each task is small enough for one agent session, has a **Done when** check, and should end with a commit. Tasks marked 👤 need the owner (accounts, keys, device); the agent must stop and ask rather than guess.

## Rules for the coding agent (copy into `CLAUDE.md` / `.cursor/rules` in Task 1.3)

- Read `PRD.md` before starting. If a task conflicts with the PRD, stop and ask.
- Money is **integer XAF** everywhere. Never use floats for money. Format only at the UI edge.
- Business logic lives in `src/domain/` as pure functions with unit tests. No React, no SQLite imports there.
- UI reads data via repository functions in `src/data/`; UI never writes raw SQL.
- Use NativeWind/Tailwind for layout and styling across screens; prefer reusable components over inline `StyleSheet` blocks.
- Use a shared `PageLayout` wrapper for app pages and keep card-based layout patterns consistent with the approved design files in `designs/`, especially the UI mockups in `designs/mockup/`.
- Offline-first: every write goes to SQLite first, then the outbox. Never block UI on network.
- Every table has `id uuid` (client-generated), `household_id`, `created_at`, `updated_at`, `deleted_at`.
- Never store derived totals (spent, remaining, balances). Compute from transactions.
- Never put secrets in the app bundle or in git. `.env*` stays in `.gitignore`; keep an `.env.example`.
- Use the latest stable Expo SDK; when an API is uncertain, check current Expo/Supabase docs instead of guessing.
- After each task: run `npx tsc --noEmit`, lint, and tests; fix before moving on. Small commits, imperative messages.
- Do not add features beyond the current task. Phase 2 (SMS) and Phase 3 (family/SaaS/web) are out of scope.

---

## EPIC 0 — Prerequisites (owner)

- **0.1 👤 Accounts:** GitHub, Expo (expo.dev), Supabase, Anthropic API (console). Free tiers are enough to start.
- **0.2 👤 Dev machine:** Node.js LTS, Git, Android Studio (SDK + emulator) or a USB-debuggable Android phone with Developer Options enabled.
- **0.3 👤 Keys:** Supabase project URL + anon key + service role key (service key only in Supabase secrets, never in the app); Anthropic API key (only as Supabase secret).
- **Done when:** the owner can run `node -v`, `git --version`, `adb devices` (shows the phone/emulator).

## EPIC 1 — Project setup

- **1.1 Scaffold:** create the Expo TypeScript app with Expo Router (`npx create-expo-app@latest`), strict TS, path alias `@/`. Remove template demo screens.
  _Done when:_ app boots on Android emulator/device showing a blank Home screen.
- **1.2 Dev build:** add `expo-dev-client`; produce an Android development build (local `npx expo run:android` or EAS Build). Needed because speech recognition and later SMS use native code.
  _Done when:_ the dev build installs on the phone and hot-reloads.
- **1.3 Tooling and rules:** ESLint + Prettier, Vitest, `.gitignore`, `.env.example`, and a `CLAUDE.md` containing the "Rules for the coding agent" above. Add npm scripts: `typecheck`, `lint`, `test`.
  _Done when:_ `npm run typecheck && npm run lint && npm test` all pass on an empty project.
- **1.4 Folder structure:**
  ```
  app/                 Expo Router screens
  src/domain/          pure logic (money, budget engine, spend check, dates)
  src/data/            Drizzle schema, repositories, migrations, seed
  src/sync/            outbox, push, pull
  src/voice/           STT wrapper + parse client
  src/notifications/   scheduling
  src/ui/              components, theme
  supabase/            migrations, functions, seed
  ```
  _Done when:_ folders exist with a README line each; imports via `@/` work.
- **1.5 Theme and base UI:** colours (green/amber/red states), typography, light/dark, `Money` text component (`120,000 XAF`), `Button`, `Card`, `ProgressBar`, `Screen`.
  _Done when:_ a storybook-style demo screen shows all components in both themes.
- **1.6 Navigation shell:** bottom tabs: Home, Transactions, Budget, Savings, More (Debts, Inbox, Settings). Floating `+ Add` and 🎤 buttons on Home.
  _Done when:_ all tabs navigate; placeholders render.

## EPIC 2 — Local database and domain logic (no UI yet)

- **2.1 Money and date utils (`src/domain/money.ts`, `dates.ts`):** `formatXAF`, `parseAmountInput` (handles `20k`, `20,000`, `20 000`), month key helpers in `Africa/Douala`, days elapsed/remaining.
  _Done when:_ unit tests cover edge cases (month ends, leap year, DST-free zone, empty/negative input).
- **2.2 Schema + migrations (`src/data/schema.ts`):** Drizzle tables per PRD §9 (households, household_members, budget_lines, allocations, transactions, debts, savings_goals, savings_commitments, settings, sync_state, outbox). Migration runner on app start.
  _Done when:_ app launches and creates the DB; a test inserts and reads each table.
- **2.3 Repositories (`src/data/repos/*`):** typed functions: `lines.list/create/update/archive`, `allocations.set/get/copyForward`, `transactions.add/update/softDelete/listByMonth`, `debts.*`, `savings.*`, `settings.get/set`. Every write also appends to `outbox` inside the same SQLite transaction.
  _Done when:_ tests prove a write creates both the row and an outbox entry atomically.
- **2.4 Budget engine (`src/domain/budget.ts`):** pure functions: `lineStatus(planned, spent, daysElapsed, daysInMonth)` → `{remaining, pctUsed, state, projectedFinish}`; `monthSummary`; `savingsProgress`; `debtBalance`.
  _Done when:_ table-driven tests cover: zero planned, over budget, first 2 days (no projection), month rollover.
- **2.5 Spend check (`src/domain/spendCheck.ts`):** implements PRD §7.4 algorithm → `OK | WARN | BLOCKED` with reason text and remaining-after.
  _Done when:_ tests include the Fuel example (planned 120,000, spent 100,000, check 30,000 → BLOCKED if hard cap, WARN otherwise).
- **2.6 Alert rules (`src/domain/alerts.ts`):** pure functions returning which alerts should exist for a given state (threshold 50/80/100, pace alert, savings due, debt due, daily summary content).
  _Done when:_ tests assert exact notification titles/bodies for sample states.
- **2.7 Seed (`src/data/seed.ts`):** function `loadPlanSep2026()` from PRD §10 (lines, allocations for Sep–Dec, debts, goal, commitments). Idempotent.
  _Done when:_ running it twice gives the same row counts; computed Sep planned savings = 359,500 and total planned = 1,508,000 (the shortfall figure 492,000 must be reproducible from the engine).

## EPIC 3 — Core screens (manual flow)

- UI mockup reference: the working visual specs for the app screens live in `designs/mockup/` and should be used as the source of truth for layout, hierarchy, and interaction details throughout Epic 3 and any future UI work. When a requirement is ambiguous, match the mockup first and use the HTML/PNG design exports as supporting references.
- Mockup map for Epic 3 and future screens: `1 First launch`, `2 Home dashboard`, `3 Add transaction`, `4 Blocked + override`, `5 Voice entry`, `6 Can I spend`, `7 Inbox`, `8 Transactions`, `9 Budget plan`, `10 Savings`, `11 Debts`, `12 More and settings`.

- **3.1 Onboarding stub:** first-run creates a household locally (now runs after sign-in, in the signed-in user's own database) and offers "Load my Sep–Dec plan" (calls 2.7).
  _Done when:_ fresh install → seeded → Home shows data.
- **3.2 Home dashboard:** month header, per-line progress bars from the budget engine, totals, savings ring, debt remaining, status banner (PRD FR-19–21).
  _Done when:_ numbers match a hand calculation for seeded data and a few test transactions.
- **3.3 Add transaction screen:** keypad, line chips (recent first), note, date, save. Uses spend check before saving; WARN shows a confirm dialog.
  _Done when:_ adding a 20,000 Fuel expense updates Home immediately, in airplane mode.
- **3.4 Hard stop + override:** when `BLOCKED` and line `hard_cap`, require reason + app-lock auth (`expo-local-authentication`); store `override_reason`; "Overrides" list in Settings.
  _Done when:_ cannot save an over-cap expense without reason + auth; override appears in the list.
- **3.5 "Can I spend?" sheet:** input amount + line → shows result and remaining-after; nothing is saved.
  _Done when:_ matches spend-check tests for 5 scenarios.
- **3.6 Transactions list:** month filter, line filter, edit, soft delete with undo.
  _Done when:_ edit/delete recalculates Home; deleted rows never appear.
- **3.7 Budget screen:** edit allocations per line per month, copy-forward, add/archive lines, toggle hard cap, show unallocated/flexible remainder.
  _Done when:_ changing Fuel's December plan changes Home for December only.
- **3.8 Savings screen:** goal progress, monthly commitments, **"I have saved"** button (default planned amount, editable), gap analysis (projected vs target).
  _Done when:_ tapping the button updates goal progress and the commitment's saved state.
- **3.9 Debts screen:** list, schedule, payment history; payments are transactions tagged to a debt; balance derived; OVERDUE logic.
  _Done when:_ recording 150,000 to Mom reduces her balance to 150,000.
- **3.10 Income and transfers:** record salary (income) and bank→MoMo transfers (`transfer`, excluded from spend).
  _Done when:_ transfers never change any line's "spent".

## EPIC 4 — Notifications

- **4.1 Permissions and channels:** request notification permission (Android 13+), create channels (daily, alerts, reminders), onboarding card for battery-optimisation exemption.
  _Done when:_ a test notification appears from Settings.
- **4.2 Scheduler (`src/notifications/schedule.ts`):** cancels and reschedules all notifications from `domain/alerts` output on app start and after every data change (debounced).
  _Done when:_ changing data re-plans notifications; no duplicates (verify by listing scheduled ones).
- **4.3 Daily 8 pm summary:** content from PRD FR-22; time configurable in Settings.
  _Done when:_ fires at the set time on a real device with the app closed (set it 2 minutes ahead to test).
- **4.4 Threshold + pace alerts:** immediate local notification on save when a threshold is crossed; pace alert evaluated daily at 08:00 and at summary time.
  _Done when:_ adding expenses that cross 80% and 100% each fire exactly one notification.
- **4.5 Savings and debt reminders:** per PRD FR-25/26.
  _Done when:_ an unconfirmed commitment past due triggers a reminder; confirming cancels it.
- **4.6 Smart notifications (implemented; physical-device timing verification pending):** independent local MoMo alert, morning greeting, and evening reminder settings; per-type channels; default morning 07:00 and evening 20:00 local time; persisted toggles/times; OS-restored scheduled reminders; reschedule after settings changes, app start, timezone/app foreground refresh, and reboot. Morning uses an offline 100+ quote cycle with no repeat until the cycle completes. Evening uses positive wording whether or not a transaction was logged. Android 13+ notification permission is preceded by an explanation; denied permission leaves all smart notification switches off and cancels their scheduled work.
  _Done when:_ unit tests cover defaults, persistence, no-repeat quote cycling, schedule replacement/cancellation, local-time triggers, and evening wording; a device check confirms morning/evening delivery after app close and reboot.
- **4.7 MoMo transaction alerts (implemented; physical SMS delivery verification pending):** the Android receiver processes only the configured MoMo sender, matches transaction messages, deduplicates by Financial Transaction ID in a no-backup local ledger, queues the SMS on-device, and sends a per-transaction notification only when MoMo alerts and SMS permission are enabled. Tapping opens the matching pending item in the shared editable review form; nothing is committed until confirmation. SMS content is never synced.
  _Done when:_ parser/store tests cover duplicate IDs and confirmation; Android module and full debug app compile; on-device test confirms one alert per message and review navigation.

## EPIC 5 — Supabase backend and auth

- **5.1 Supabase project setup 👤→agent:** init `supabase/` folder (CLI), link project, write SQL migrations that mirror the SQLite schema (PRD §9) with `household_id` on all tables.
  _Done when:_ `supabase db push` succeeds; tables visible.
- **5.2 Row Level Security:** enable RLS on every table; policy: row's `household_id` must be in the caller's `household_members`. Add a SQL test or script that proves user A cannot read user B's rows.
  _Done when:_ the cross-user test fails to read/write as expected.
- **5.3 Auth in app:** Supabase client with secure storage for the session, email magic link or email+password screen, sign-out. Sign-in is required before use (auth guard redirects to login); offline use works once signed in. Profile screen (display name, password, sign-out) under More; each account has its own local database.
  _Done when:_ sign in works; killing/reopening keeps the session; offline launch works signed in.
- **5.4 Household bootstrap:** on first sign-in, create `households` + `household_members` row server-side (RPC or trigger) and map the existing local household id to it.
  _Done when:_ local data re-keys cleanly to the server household without losing rows.

## EPIC 6 — Sync

- **6.1 Push:** read `outbox`, upsert rows to Supabase by `id`, mark sent, retry with backoff, idempotent.
  _Done when:_ creating a transaction offline, then going online, shows it in Supabase exactly once.
- **6.2 Pull:** per table, fetch `updated_at > last_pull_at`, apply last-write-wins, handle `deleted_at`, update `sync_state`.
  _Done when:_ editing a row in the Supabase dashboard appears on the phone after sync.
- **6.3 Triggers and indicator (done):** run sync on app start, connectivity regain (`@react-native-community/netinfo`), after writes (debounced). Show status: synced / N pending / offline / error.
  _Done when:_ airplane mode on/off cycle drains the outbox and indicator reflects it.
- **6.4 Restore test (automated test done):** clean-database restore test covers every currently synced table, row counts, references, and soft-deleted rows. Loans remain excluded until Task 10.4; the physical uninstall/reinstall check remains device-only.
  _Done when:_ row counts per table match before/after.
- **6.5 Sync unit tests (done):** tests cover duplicate/idempotent push, out-of-order pull, and delete-restore-edit push behavior.
  _Done when:_ tests pass.

## EPIC 7 — Voice entry

- **7.1 Speech-to-text wrapper (done; device verification pending):** `src/voice/stt.ts` uses `expo-speech-recognition`, English, a microphone/speech permission flow, start/stop, partial results, and on-device recognition when the English offline model is installed. A native development-build rebuild and device verification are required.
  _Done when:_ saying "twenty thousand on fuel" shows the transcript on screen in airplane mode (if on-device model is installed) or online.
- **7.2 Edge Function `parse-expense` (implemented; deployment pending):** Deno handler verifies JWT, Zod-validates input/output, calls Claude using a forced structured tool at temperature 0 with a 10 s timeout, and enforces the 60/day per-user UTC quota with the private quota table/RPC. Apply the approved migration, verify RLS, set `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL`, then deploy.
  _Done when:_ `curl` with a sample body returns valid JSON; invalid JWT → 401; oversize body → 400.
- **7.3 Parser tests (implemented; live accuracy pending):** 25 phrase fixtures, mocked handler contract tests, and an opt-in live test that measures the deployed model's accuracy and checks ambiguous lines remain unassigned.
  _Done when:_ ≥90% of fixtures parse to the right amount and intent; ambiguous lines return `line_id: null`.
- **7.4 Voice sheet UI (implemented; device verification pending):** mic capture and transcript review; editable amount, line, note, and date cards; expense, spend-check, savings-confirmation, and income intent handling.
  _Done when:_ end-to-end voice expense lands in Transactions with `source = 'voice'` and the raw transcript.
- **7.5 Offline drafts + Inbox (implemented; device verification pending):** parser failures save voice `draft` transactions with their original `raw_text`; Inbox shows drafts and ready-to-confirm cards; drafts automatically parse after connectivity returns.
  _Done when:_ record in airplane mode → disable airplane mode → draft turns into a confirm card.

## EPIC 8 — Hardening and polish

- **8.1 App lock (implemented; device verification pending):** optional biometric/device-passcode lock on open and for spend overrides; the opt-in preference is stored locally.
- **8.2 CSV export (implemented; native share-sheet verification pending):** transactions, budget lines, allocations, loans, and repayment history.
- **8.3 Optional workbook import (script implemented; owner workbook run pending):** one-time script reads the `Transactions` sheet, skips incomplete amount/category rows, validates dates and categories, and writes transactions plus outbox entries to a copied database.
- **8.4 Empty/error states (implemented; acceptance walkthrough pending):** shared loading state and screen-specific loading, empty, and error feedback for data-backed flows.
- **8.5 Accessibility and performance pass (implemented; device audit pending):** common controls and editable fields have ≥48 dp targets, system font scaling remains enabled, and a 1,000-transaction dashboard snapshot test checks the 2 s target.
- **8.6 Time-travel debug tool (implemented; device verification pending):** development-only local date override for month rollover, pace alerts, and overdue debt; notification rescheduling is suppressed while a simulated date is active.
  _Acceptance:_ `ACCEPTANCE.md` tracks PRD §16 items 1–7 separately from automated checks. Device, live Supabase, and owner-workbook checks remain unchecked until performed.

## EPIC 9 — Release (personal)

- **9.1 Production Android build (configuration prepared; EAS project/build pending):** internal, EAS-managed signed APK; app name/icon are configured and the permanent application ID is `com.nkabeh.pocketguard`. Follow `README.md` to link the owner's EAS project, configure public Supabase build variables, build, and retain the artifact.
- **9.2 Install on the owner's phone (pending):** verify the release APK, disable battery optimisation for the app, and run one real week of use. Owner/device check.
- **9.3 Backup check (instructions documented; live check pending):** confirm Supabase has the supported data and perform a reinstall restore with the same user. Loans and device-local preferences are not currently backed up; see `README.md`. Do not uninstall the existing app before pending supported writes are synced.
- **9.4 Review (pending two weeks of use):** compare the personal metrics in PRD §13, list the top 5 annoyances, and decide whether to start Phase 2. Record observations in `README.md`; do not start Phase 2 without the owner's approval.

## EPIC 10 — Loans (money lent to others; see PRD §7.8b)

Approved by the owner, to be done **before Task 6.3**. Rules: no change to finished Epics 1–6.2 behaviour; new tables only; ask before each task; one task at a time with typecheck, lint, all tests and a short summary.

- **10.0 Impact audit (done):** no code changes; sync lists in `src/sync/push.ts`/`pull.ts` are hard-coded; notification kinds live in `scheduler.ts`; `expo-contacts` is not installed.
- **10.1 Update PRD and TASKS (done).**
- **10.2 Local tables:** `loans`, `loan_installments`, `loan_payments` via a new migration (new tables only, existing tables untouched).
  _Done when:_ migration applies on a fresh and an existing database and schema tests pass.
- **10.3 Supabase migration + RLS:** same three tables, RLS, own-household policies, `anon` revoked. Ask before `supabase db push`.
  _Done when:_ extended `verify_rls.sql` passes (owner runs it).
- **10.5 Status engine and installment generator:** pure functions for derived balance and status (Pending / Partial / Complete / Overdue / Written off) and installment schedules (single, N monthly, flexible).
  _Done when:_ unit tests cover every status and edge date.
- **10.6 Repositories:** create/update loan, record repayment, write-off, per-person summary; every write appends an outbox row.
  _Done when:_ tests pass, including overpayment rejection.
- **10.7 Contact picker:** `expo-contacts` on request, with manual name/phone fallback (and on web). Needs a dev-build rebuild (device-only check).
- **10.8 Loans list screen** and a Loans row in More (small edit to More).
- **10.9 Add/edit loan form:** date, person, amount, plan, deadline; optional Lending line check (E4, off by default).
- **10.10 Loan detail:** repayments, write-off, per-person summary, WhatsApp "Send reminder" link.
- **10.11 Reminders (done):** `loan_due` alert kind (7d, 2d, due day, weekly overdue) added to the Epic 4 scheduler without changing existing alerts. Reminders are future-dated at 09:00 and rebuilt on every refresh; a reminder whose time has passed is skipped, never fired late.
- **10.16 Income-source attribution (done):** Add/edit loan can optionally link an income stream; a nullable local migration preserves existing loans, and the selected stream is retained in loan form data. Transactions → Repay debt now opens the Debt screen's shared Record payment form; debt/source/date/note/amount are editable, and one debt-linked transaction records the payment and updates derived balance/history. Debt stream references are included in push/pull sync and a Supabase migration.
  _Done when:_ migration preserves legacy rows; tests cover source push/pull, payment history attribution, one transaction per payment, and fully-paid status.
- **Postponed:** 10.4 sync push/pull for loan tables (after 6.3–6.5), 10.12 "Owed to you" Home tile, 10.13 loan rows in Activity, 10.14 voice (with Epic 7), 10.15 CSV export and acceptance (with Epic 8).

---

## EPIC 11 — UX polish and feature expansion (owner requests after the MVP screens)

Done as small, verified changes (typecheck, lint, all tests). Visual changes are not yet checked on a device. Native changes need `npx expo run:android`.

- **11.1 Budget line dropdown and unique icons (done):** `BudgetLinePicker` dropdown; `src/ui/lineIcons.ts` gives every line a distinct icon (tested against the Ionicons glyph map).
- **11.2 Transactions redesign (done):** Day / Week / Month / Custom ranges (`src/domain/dateRange.ts`, tested), summary strip, client-side filtering by local day, and per-line balance left with green / orange / red tones (`src/domain/lineBalance.ts`, tested).
- **11.3 Contacts permission fix (done):** `READ_CONTACTS` in `app.json` and the manifest; permission requested before the picker. Native rebuild required.
- **11.4 Loans redesign (done):** calendar date pickers, separate lending-cap screen (`app/lending-cap.tsx`), visual Loans screen with cap progress.
- **11.5 Debts redesign (done):** amber hero, add at top, swipe-to-delete (`deleteDebt`), remove and reschedule planned payments (`removePlannedPayment`, `reschedulePlannedPayment`), duplicate-key fix.
- **11.6 Profile (done):** photo (device-only, `src/auth/avatar.ts`), personal details, email change with verification, invite/share (`src/auth/invite.ts`). Needs `expo-image-picker` (native rebuild) and the Supabase redirect URL.
- **11.7 Voice (done):** redesigned Voice screen and `MicButton`; microphone and speech-recognition permissions enabled (`RECORD_AUDIO`, speech service query; the image-picker plugin no longer blocks the microphone); on-device fallback parser (`src/voice/localParse.ts`, tested) used by both Voice and Add transaction; voice fill on Add transaction.
- **11.8 Savings redesign (done):** multiple goals, `addSavingsGoal`, `deleteSavingsGoal`, `getSavingsPlanner` (tested), `app/savings-form.tsx`, monthly and annual views, goal cards.
- **11.9 Budget plan redesign (done):** Add line in the header, month strip, collapsible categories, hard-cap pill.
- **11.10 Home redesign (done):** greeting header with avatar, spending hero, voice strip, Savings & goals, Debt, analytics (`src/domain/spendingInsights.ts`, tested), Needs attention; one theme colour per feature (spending indigo, savings green, debt amber).
- **11.11 Income streams (implemented):** More → Income manages Salary, Business, Rental, and Other sources; month navigation shows source-level totals, and fixed monthly income stays planned until received and confirmed. Monthly budget allocations and expenses retain their source, visible in Transactions and CSV exports. Apply the Supabase migrations before syncing source data; device walkthrough pending.
- **11.12 Dark and bright mode (done):** Settings → Appearance (Device / Bright / Dark / Day & night). `themePreference.ts` (tested), `ThemeProvider`, `AppearanceSettings`; `dark:` variants app-wide, themed tab and status bars, icons coloured via classes.
- **11.13 Budget ↔ income funding (done):** `src/data/funding.ts` (`buildFundingBreakdown`, `projectSourceBalance`, `planAutoAssign`, tested), "Funded by income" card and per-line tags on Budget.
- **11.14 Add budget form (done):** `src/ui/BudgetLineForm.tsx` with income-source dropdown, live balance, over-allocation "Save anyway", Auto-assign; savings option with target amount/date, month-only or goal, income source applied to the first month (`addSavingsGoal` `incomeStreamId`).
- **11.15 Inbox redesign (done):** summary, filters, empty state, cards, two-tap discard, classify panel with line balances.
- **11.16 Home Add menu (done):** `AddMenu` bottom sheet (Transaction, Savings, Budget, Income); `?add=1` opens forms directly.
- **11.17 Currency (done):** `src/domain/currency.ts` (~95 currencies, region detection, tested), `CurrencyProvider`, Settings → Currency, per-device storage; display only, no conversion. `formatXAF` now formats with the active currency; hard-coded "XAF" strings use `getCurrencyCode()`.
- **11.18 Home overhaul (done):** mic beside +, smaller greeting, "Just say it" removed; `HomeCarousel` (Spending, Savings & goals with Week/Month/Year via `goalPeriod.ts` (tested), Income vs spending, Net worth); `financeInsights.ts` (nine insights, tested), `homeFacts.ts`, `InsightCards` with a working-shown detail sheet.
- **11.19 Transactions history and Add menu (done):** category filter chips collapse duplicate names such as Miscellaneous while retaining all matching historical line IDs; transaction rows now separate title, category/source, time and amount; the Add menu is scrollable and safe-area padded on short screens.
- **11.20 MoMo transaction capture (implemented; device walkthrough pending):** Android share target, paste/clipboard, sender-filtered inbox scan, auto-import switch, on-device MTN MoMo parser, durable duplicate/dismiss ledger, and shared pending/review flow. All imports remain pending until confirmation; raw SMS stays local. Configurable sender default is `MobileMoney` in `app.json` under `plugins` → `./plugins/withMomoSms.js`.
- **11.21 Smart notification preferences (implemented; device walkthrough pending):** Settings → Notifications has separate MoMo, morning and evening switches, native time pickers, permission rationale, per-type Android channels, offline quote cycling, and schedule cancellation when disabled.
- **11.22 Account deletion (implemented and deployed to the linked project; full verification pending):** Profile requires explicit confirmation and explains permanent deletion and re-registration. Pause sync, delete the authenticated account and its private households transactionally, then erase this device's database, avatar and scheduled notifications; retain recovery state until cleanup succeeds. Reject shared-household deletion rather than deleting another user's data. The deletion migration and `20261111010000_debt_income_stream.sql` are applied to the linked project. Run `supabase/scripts/verify_account_deletion.sql` on a disposable project and verify cancel, offline/error recovery, re-registration and account isolation on a device. Other devices' offline copies and external exports/backups must be removed separately. Device-wide MoMo pending captures, alert history and capture preferences remain because they are shared across accounts and cannot be attributed to one user.
- **11.23 Onboarding persistence and keyboard handling (implemented; device walkthrough pending):** Keep focused inputs visible, preserve the current household through remote mapping, recover eligible stranded local records, save unfinished debt/loan drafts when advancing, and open Home after setup. Sync drains queued batches before pulling. Verify the complete flow, keyboard visibility and cloud restore on a device; loans remain device-local.
- **11.24 Savings transaction progress (implemented; device walkthrough pending):** Count confirmed transactions on uniquely linked goal categories, support partial payments and monthly targets, and review possible duplicates with existing manual confirmations. Show monthly and annual progress and a Home slide per goal. Shared categories are not guessed; weekly values are labelled estimates. The savings-link migration is applied to the linked project. Verify goal/category linking, review, editing/deleting payments, and cloud restore on a device.
- **11.25 Savings goal and budget clarity (device walkthrough pending):** Offer one-month or rolling 12-month goals, prevent duplicate goal names, select existing goals from Budget, and keep linked monthly targets and allocations in sync. Existing goals retain their prior periods. User will refresh and test the app.
- **11.26 Savings screen simplification:** Remove the separate monthly goal cards between the monthly summary and Your goals. Keep duplicate-payment review on the affected goal card; use Transactions for payments and Budget for editing allocations.
- **11.27 Savings transactions and deletion lock (user device walkthrough pending):** Record savings with an explicit goal link, exclude it from spending while deducting available cash, show selected-period savings in Transactions Overview, and show each goal's monthly saved/budgeted amounts. Lock goal deletion until 30 calendar days after the most recent transaction, including deleted transactions. Both savings schema migrations are applied to the linked project; offline decisions depend on the transactions synced to the device.
- **Bug fixes this round:** a bulk currency replacement corrupted `formatXAF` calls in income, loan and lending-cap screens (restored); loan-form label type error; Savings Week view now prorates both saved and target consistently.
- **New open follow-ups:** device check of 11.12–11.18 (nothing seen on a device yet); debt interest-cost insight needs an interest-rate field; currency is display-only; carrier proxy blocks mobile data (use `adb reverse tcp:8081 tcp:8081`).
- **Open follow-ups:** apply the line icons to `can-i-spend`; diagnose the "sync error" (check `loan_repayments` vs `loan_payments` naming); store link in the invite message; demo account needs "Confirm email" turned off in Supabase; device verification of all Epic 11 screens.

---

## Phase 2 backlog — MoMo capture extensions (do not start until the owner asks)

- P2.1 (implemented): Android MTN MoMo parsing, paste/share/inbox capture, on-device SMS listener, permission flow, and transaction-ID dedupe. Physical-device permission/broadcast verification remains.
- P2.2 👤 Collect additional redacted MoMo samples for uncommon message variants and validate parser accuracy on-device.
- P2.3 Add Orange Money as a separate operator parser after the MTN flow is verified.
- P2.4 `payee_rules` table + "What was this for?" prompt on first-seen payee, automatic categorisation next time.
- P2.5 Reconcile SMS payments that bypassed the pre-payment spend check.
- P2.6 Decide Play Store route for SMS permission vs notification-listener alternative before any public release.

## Phase 3 backlog — Family and SaaS

- P3.1 Invite flow and roles on `household_members`; shared household sync.
- P3.2 Consider PowerSync for multi-device conflict handling.
- P3.3 Web dashboard (Next.js) reading the same Supabase schema.
- P3.4 Subscription billing, privacy policy, terms, Play Store listing.
- P3.5 Observability (privacy-safe), support tooling, data export/delete requests.

---

## Suggested session prompts for the agent

1. "Read PRD.md and TASKS.md. Execute Epic 1 tasks 1.1–1.3 only. Stop after the Done-when checks pass and summarise."
2. "Execute Epic 2 (2.1–2.7) with tests first. Do not touch UI."
3. "Execute 3.1–3.3, then run on the emulator and report what you verified."
4. Continue epic by epic; after each, ask the agent to list anything in the PRD it deviated from.
