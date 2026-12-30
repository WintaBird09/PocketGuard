# PRD — Pocket Guard (working title): Offline-first Personal Budget Enforcer

**Owner:** Hope Chenui · **Status:** Draft v1 · **Last updated:** 2026-12-30
**Audience:** AI coding agents (Claude Code, Cursor) and the owner. Read this fully before writing code. Build order lives in `TASKS.md`.

## Implementation conventions (locked in)

- This project lives in the app folder at `/Users/hopedev/Documents/CodeWorld/Nkabeh-ExpenceBudgetGoals-Tracker/app`.
- The approved design references live in `designs/Pocket Guard Hi-Fi Design.html`, the exported PNGs in `designs/Pocket Guard Hi-Fi Design-png/`, and the mobile UI mockups in `designs/mockup/`.
- Use the mockups in `designs/mockup/` as the working implementation reference for screen layout, component hierarchy, and flows in Epic 3 and any future UI work; when a requirement is ambiguous, match the mockup before inventing new UI patterns.
- Epic 3 mockup map: `1 First launch`, `2 Home dashboard`, `3 Add transaction`, `4 Blocked + override`, `5 Voice entry`, `6 Can I spend`, `7 Inbox`, `8 Transactions`, `9 Budget plan`, `10 Savings`, `11 Debts`, `12 More and settings`.
- Use NativeWind/Tailwind classes for screen layout and components wherever possible; only fall back to `StyleSheet` for edge cases that require dynamic values or native-only styling.
- Prefer reusable UI components and a shared `PageLayout` wrapper for all main screens.
- Screens follow a mobile-first layout with a single-column card system, rounded surfaces, and the green/amber/red state palette from the PRD.

---

## 1. Problem

The owner budgets well but fails at **recording and execution**. Spending is mostly via MTN Mobile Money (MoMo), funded by bank-to-MoMo withdrawals. Entries are forgotten because logging is effortful, so budget lines silently overrun (example: Fuel budgeted 80,000 XAF, actually spent 100,000–120,000 XAF). The current Excel workbook cannot fix this: its "Actual" columns are formulas that copy the planned numbers, and it needs a laptop to update.

## 2. Product vision

A **phone-first, offline-first Android app** that makes the budget _enforceable in the moment_:

1. Logging a spend takes seconds (tap or voice).
2. Before paying, the owner can ask "can I spend X on Fuel?" and get a clear yes/no.
3. Every spend is tied to a budget line, with live remaining balance and pace.
4. Savings goals are followed up until the owner confirms the money was actually saved.

MTN MoMo SMS capture and smart local notifications are implemented for Android. Later: additional money operators, family/shared households and SaaS (Phase 3).

## 3. Goals and non-goals

### Goals (MVP = Phase 1)

- G1. Record any expense in under 10 seconds (manual) or one voice sentence.
- G2. Every expense belongs to a budget line; live status per line (planned / spent / remaining / % / days left / projected finish).
- G3. Hard stop + warnings on overspending (see §7.4 for exactly what "hard stop" means).
- G4. Daily 8:00 pm summary and threshold alerts, working offline.
- G5. Savings follow-up with an "I have saved" confirmation.
- G6. Debt tracking (Mom, Petra) with payment schedule and deadlines.
- G7. Works fully offline; syncs and backs up to the cloud when online.
- G8. Data model is multi-household from day one so SaaS later needs no rewrite.

### Non-goals for MVP

- No reading or processing of personal SMS. On Android, the owner may explicitly enable MTN MoMo sender-only capture (default sender `MobileMoney`); all SMS parsing is on-device, other senders are ignored, and raw SMS is never synced. WhatsApp reading is not planned; the Loans reminder (FR-L2) only opens a pre-filled WhatsApp link.
- Web: an installable Expo PWA is now supported as a companion to Android; it reuses the app and
  Supabase. No separate Next.js app, admin backend, or billing (Phase 3). Android SMS capture and
  native notifications remain Android-only; browser speech and installation depend on browser support.
- No iOS build (code stays cross-platform, but only Android is tested).
- No bank/MoMo API integration; the app cannot move money or block a MoMo payment.
- No multi-currency. XAF only.

## 4. Users

- **Primary (now):** Hope Chenui, Android phone, English speaker, IT professional, Cameroon, MTN MoMo user.
- **Future:** family members sharing a household (Phase 3), then other individuals/households as SaaS customers.

## 5. Platform and stack (approved)

| Concern       | Decision                                                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| App           | Expo (React Native) + TypeScript (strict), Expo Router, **development build** (not Expo Go)                                         |
| Local DB      | SQLite via `expo-sqlite` + Drizzle ORM; **source of truth on device**                                                               |
| State         | Zustand for UI state; SQLite queries for data (no duplicate caches)                                                                 |
| Cloud         | Supabase: Postgres, Auth, Row Level Security, one Edge Function                                                                     |
| Sync          | Simple outbox push + `updated_at` pull, last-write-wins, soft deletes                                                               |
| Voice         | On-device speech-to-text (`expo-speech-recognition`) → Edge Function `parse-expense` → Claude API → structured JSON → user confirms |
| Notifications | `expo-notifications`, **local scheduled** notifications (no server)                                                                 |
| Validation    | Zod, shared between app and Edge Function                                                                                           |
| Tests         | Vitest for pure logic (budget engine, parser, sync); Maestro or manual script for key flows                                         |
| Not used      | Next.js, custom Node backend, Firebase                                                                                              |

Notes for agents: use the latest stable Expo SDK at scaffold time and follow current Expo docs for config plugins and dev builds. Do not pin guesses from memory; check docs when an API is uncertain.

## 6. Core concepts

- **Household:** owner of all data. MVP has exactly one household and one member, but every row carries `household_id`.
- **Month:** calendar month by default. Setting `month_start_day` (default 1) allows salary-aligned months later.
- **Budget line:** a named bucket with a planned amount per month. Kinds: `running` (rent, fuel…), `fixed` (Mom meeting), `debt`, `savings`, `misc`.
- **Allocation:** planned amount for a line in a given month (needed because debt lines change month to month).
- **Transaction:** a recorded income, expense, or transfer. Expenses must reference a budget line.
- **Spend check:** a pure function answering "if I spend X on line L now, what happens?".
- **Savings commitment:** a planned amount per month toward a goal, compared with confirmed savings transactions and any separately confirmed savings.
- **XAF integers only:** store money as integer XAF (no decimals, no floats). Display as `120,000 XAF`.

## 7. Functional requirements (MVP)

### 7.1 Onboarding and seed data

- FR-1. First launch: sign in or sign up (email+password or magic link via Supabase) — required before any use — then new-account onboarding guides the owner through personal details (the "About" step, which includes choosing the display currency — pre-filled from the phone's region but freely changeable, see FR-19d), income streams, savings goals, budget allocations, debts and loans. Require at least one income stream and one savings goal; assign each budget line to an income stream. Recurring income details are optional, and savings goals begin with zero saved until contributions are recorded. Debt repayment amounts may be left unset and planned later; when entered during setup, the monthly amount becomes a current-month debt budget allocation funded by an income stream. Existing loans can be recorded with borrower, amount lent, lending date and repayment plan; phone and note are optional. Offer **"Load my Sep–Dec 2026 plan"** (seed in §10) during budget setup without skipping remaining onboarding stages.
- FR-2. All seed values are editable in the app afterwards. Returning users who already have an account with data can **skip the guided financial setup** from any step after personal details ("Skip setup" link); the household keeps only the default Miscellaneous line until their synced plan arrives.
- FR-3. Sign-in is required before using the app; once signed in the app works offline, and sync runs when network is available. Each account's local data is isolated in its own database; no account can read another's data locally or on the server (RLS). Onboarding applies only to accounts that need setup; existing/default account data is preserved. Profile editing and sign-out are under More → Profile (see §7.11).
- FR-3b. **Password reset:** the sign-in screen has a "Forgot password?" link to a form that requests a Supabase recovery email. The response is identical whether or not the address has an account (no account enumeration). The emailed link is single-use and short-lived; opening it on the device starts a recovery session on a dedicated reset screen where the user must set a new password (minimum 8 characters, confirmed twice) before continuing. The reset deep link `pocketguard://auth/reset-password` must be in Supabase's redirect allow-list.

### 7.2 Budget lines and monthly plan

- FR-4. CRUD budget lines (name, kind, hard cap on/off, sort order, archive).
- FR-5. Planned amount per line per month (allocation), copy-forward from previous month.
- FR-6. A month view shows income, each line's planned vs spent, "unallocated / flexible" remainder, and total planned savings.
- FR-6b. **Budget plan presentation:** "Add line" lives in the header; months are a scrolling strip of cards; lines are grouped into collapsible **Categories** (Running costs, Fixed bills, Debt, Savings, Miscellaneous) with planned, spent and a progress bar per category; each line shows its icon, a colour-coded progress bar and "X left" / "Over budget by X"; the hard cap is a labelled pill (Hard cap / Flexible).
- FR-7. A **Miscellaneous** line exists by default (the owner's most common overrun) with its own cap.

### 7.3 Recording transactions

- FR-8. **Quick add:** amount (numeric keypad), budget line chosen from a dropdown picker (each line has its own distinct icon; lines can be created inline), optional note, date defaults to now. Save in ≤3 taps after entering the amount.
- FR-8b. **Voice fill on Add transaction:** a mic card at the top of Add transaction listens, then fills the amount and selects the budget line (and note when available). Nothing is saved until the owner taps Save, and the spend check still runs.
- FR-9. **Voice add:** one-tap mic strip on the home screen (opens the Voice screen and starts listening). Microphone and speech-recognition permissions are requested on first use. Examples:
  - "Spent 20,000 on fuel in Douala"
  - "Paid 5,000 car wash and 3,000 for airtime" (multiple items → multiple confirm cards)
  - "Can I spend 30,000 on fuel?" (intent = check; nothing is saved)
  - "I saved 92,000 to the kids account" (intent = savings confirmation)
- FR-10. The app **always shows a confirm card** (amount, line, note, date) before saving a voice entry. Low-confidence line match is highlighted for correction.
- FR-11. **Offline voice:** if the parse service is unreachable, an on-device parser (amount such as `20000`, `20,000`, `15k`, `1.5 million`, plus a budget-line match by shared words; "can I…" becomes a spend check) still produces a confirm card, flagged as read on the phone. If no amount can be found, store the raw transcript as a _pending draft_, show it in an Inbox, and parse automatically when online. The owner can also classify it manually.
- FR-12. Edit and delete (soft delete) any transaction. Editing re-runs budget calculations.
- FR-12b. **Transactions screen:** view by **Day, Week (Mon–Sun), Month or a Custom From–To range** with previous/next navigation and a Spent / Income / Entries summary for the range. History is grouped by day, and each expense shows the balance left on its budget line after that transaction ("X left on <line> · N% used"), coloured green below 40% used, orange from 40% to 80%, red above 80% ("over" when over budget). Range filtering uses the local day, not the UTC timestamp.
- FR-13. Income streams can be created as Salary, Business, Rental, or Other (with a custom name such as "Income from Salary") and income can be recorded against a stream. The Income screen supports previous/next month navigation and shows month-specific income totals and sources. A fixed monthly income can be scheduled with an expected payday; it remains planned until the user confirms receipt, which records at most one recurring income transaction per source per month. Monthly budget allocations and expenses can reference an income stream so spending can be traced to its funding source. Transfers (bank → MoMo) are recorded as `transfer` and **do not count as spending**; they exist so the owner can reconcile cash on hand.
- FR-14. Inbox screen lists pending voice drafts and unassigned items.
- FR-14a. **Add transaction methods:** the Transactions Add action offers Manual, Voice and From MTN Mobile Money. MoMo supports paste/clipboard, Android text sharing, sender-filtered inbox scan and optional automatic capture. Each parsed message remains pending until the owner reviews and confirms it in the shared editable form. IDs are deduplicated across import methods and dismissals; unknown transaction-shaped messages remain reviewable. SMS permission is only requested for inbox/automatic capture; manual, voice, paste and share do not require it.
- FR-14b. **Transactions history:** duplicate category names across historical budget-line records appear once as a filter, and selecting a category includes all matching line IDs. Each history item distinguishes description, amount, category/source and time; the Add menu remains scrollable and safe-area padded on short screens.

### 7.4 Spend check and hard stop (important semantics)

The app cannot block a MoMo payment. "Hard stop" is implemented as:

- FR-15. **Pre-payment check** (button "Can I spend?" and voice intent): input amount + line → result is one of
  - `OK` (shows remaining after),
  - `WARN` (would cross the warning threshold, default 80%, or exceed the projected pace),
  - `BLOCKED` (would exceed the line's remaining planned amount).
- FR-16. **Blocked entries:** if a line has `hard_cap = true` and a transaction would exceed its remaining planned amount, saving requires an explicit **override**: type a reason and pass biometric/PIN. Overrides are stored (`override_reason`) and shown in a "Overrides" report. The app does not silently allow overspend.
- FR-17. Lines with `hard_cap = false` only warn. Default: all `running` and `misc` lines are hard-capped; `fixed`, `debt`, `savings` are not.
- FR-18. Month view shows a red state for any line over budget, with the overspend amount.

Spend check algorithm (pure function, unit-tested):

```
remaining = planned(line, month) - spent(line, month)
after = remaining - amount
if after < 0            -> BLOCKED (if hard_cap) or WARN (if not)
pct_after = (spent + amount) / planned
if pct_after >= warn_threshold -> WARN
projected = spent / days_elapsed * days_in_month   (min 3 days of data)
if projected > planned  -> WARN (pace warning)
else OK
```

### 7.5 Dashboard

- FR-19. Home has a compact header (small greeting, a **mic** that starts voice entry directly, a **+** that opens the Add menu, and the profile picture) and a **swipeable card carousel** with paging dots: Spending (indigo: spent vs planned, days left, month-pace marker, income and cash flow), a green slide for each savings goal with a **Week | Month | Year** switch defaulting to the current month, Income vs spending, and Net worth (savings + money owed to you − debts). The week is clearly labelled as a monthly estimate prorated to seven days, not actual weekly transactions. Below are **Where to focus** insight cards and a Needs attention list (lines over plan or ≥80% used; a green note when all are on plan). The former "Just say it" strip was removed.
- FR-19b. **Finance insights** (pure logic in `src/domain/financeInsights.ts`, facts gathered by `src/data/homeFacts.ts`): savings rate with the 50/30/20 check, month-end spending forecast, top categories and change vs last month, income-source dependency and funding gaps, emergency-fund runway, debt payoff progress, daily safe-to-spend, unusual or duplicate spending, and goal progress (on track or behind). Cards are compact, ordered by urgency, and each opens a detail sheet showing the working and a "Take action" link. Debt interest cost is not computed because no interest rate is stored. Earlier line-level analytics remain in `src/domain/spendingInsights.ts`.
- FR-19c. The **+** button opens an Add menu (`src/ui/AddMenu.tsx`): Transaction, Savings, Budget line, Income; Budget and Income open their add form directly (`?add=1`).
- FR-19d. **Currency** (display only): the shared picker (`src/ui/CurrencyPicker.tsx`) lists about 95 world currencies (`src/domain/currency.ts`) and appears both in new-user onboarding ("About" step) and in Settings → Currency. The default is detected from the phone's region (XAF fallback); the user's explicit choice is stored per device. Amounts are not converted.
- FR-19e. **Appearance:** Settings → Appearance offers Device, Bright, Dark, or a Day & night schedule (`src/ui/themePreference.ts`, `ThemeProvider`); all screens have dark variants.
- FR-20. Each line shows "**X% used, N days left, at this pace you finish at Y**".
- FR-21. Status banner mirrors the workbook logic: ON TRACK / BEHIND for the savings goal, using _actual confirmed_ savings versus the plan.

### 7.5b Income and funding

- FR-19f. **Income screen** (More → Income): sources (Salary, Business, Rental, Other) with full add / edit / delete; a month strip with **swipe** between months showing that month's total and per-source amounts; one unified "Add income" form that creates a source when none exists; optional **fixed monthly income** that is planned each month until it is **confirmed as received**; received entries can be edited.
- FR-19g. **Budget ↔ income:** each budget line can be funded by an income source (`allocations.income_stream_id`), and expenses keep their source. The Budget plan shows a "Funded by income" card (received + expected, budgeted, spent, left per source) and a "Funded by X" tag per line (`src/data/funding.ts`).
- FR-19h. **Add budget form** (`src/ui/BudgetLineForm.tsx`): month, amount and an income-source dropdown with a live "balance left" projection; an amber **Save anyway** confirmation when a source would be over-allocated; **Auto-assign** spreads unassigned lines across sources. Choosing **Savings** allows an existing goal to be selected or a one-month or 12-month goal to be created. Warn about duplicate goal names and use the existing goal rather than creating another. The budgeted amount updates the linked goal's monthly target; the chosen income source applies to the first month only for a new 12-month plan.
- FR-19i. **Inbox** (`app/inbox.tsx`) has a summary card, filters, an empty state and item cards; discard needs a second tap; classifying lists lines with what is left on each.

### 7.6 Alerts (all local notifications, work offline)

- FR-22. **Daily summary at 20:00** local time: spent today, biggest line movements, lines ≥80%, tomorrow's due items. Time is configurable.
- FR-23. **Threshold alerts** when a line crosses 50%, 80%, 100% (fires at save time and on app start).
- FR-24. **Pace alert**: "Fuel 85% used, 10 days left" when usage % exceeds elapsed-month % by a configurable margin (default 20 points).
- FR-25. **Savings reminder** on configured days until the monthly target is met.
- FR-26. **Debt reminder** 7 and 2 days before a deadline.
- FR-27. Notifications are scheduled/rescheduled on every data change, using Android exact-alarm rules per current Expo docs; degrade gracefully if exact alarms are denied.
- FR-27a. **Smart local notifications:** Settings has independent opt-in switches and time controls for MoMo transaction alerts, morning greeting (default 07:00), and evening reminder (default 20:00). Notification permission is explained before requesting it; denial leaves the selected feature off. Each type has its own Android channel. Scheduled tasks are replaced/canceled when settings change, use device-local time, and are restored by Expo Notifications after Android reboot. MoMo alerts additionally require SMS permission and the MoMo SMS toggle.
- FR-27b. **Morning greeting and evening reminder:** morning greetings use a local offline pool of at least 50 finance tips and 50 motivational lines, cycle without repeating until the pool is exhausted, and do not repeat the prior day’s quote. The evening reminder uses positive wording (“If you’ve already logged everything, nice work”) instead of checking transaction state at delivery time.
- FR-27c. **MoMo transaction alert:** a new transaction-shaped SMS from the configured MoMo sender produces one notification, deduplicated by Financial Transaction ID. Tapping opens the matching pending item in the review form; it is not saved until confirmed. The notification may include parsed amount and counterparty, but never includes the raw SMS.

### 7.7 Savings follow-up

- FR-28. The owner can create a **one-month goal** or a **12-month goal** starting in a chosen month. A 12-month goal plans the chosen amount each month for 12 consecutive months, including across calendar years. Creating a goal creates a linked savings budget line and monthly commitments/allocations; changing an allocation changes the corresponding goal target. Older goals retain their existing plans. A goal with no transactions can be deleted immediately. Otherwise it can be deleted starting 30 calendar days after the latest transaction date, including deleted transactions; commitments are soft-deleted and existing allocations stay. Offline deletion decisions use transactions currently synced to the device.
- FR-29. Each month has savings commitments (kids account transfer, flexible extra save). Each shows `planned` and `saved`.
- FR-30. Confirmed expense transactions assigned to a goal's unambiguously linked savings category count toward that goal in the transaction's month; multiple partial payments accumulate. Button **"I have saved"** also records a separate manual confirmation. When both exist in the same goal and month, keep the manual amount in totals and ask the owner whether to count the transactions instead or count both; review again if the payments change. Never guess which goal owns a shared or unlinked category. An unmet monthly target after the due date shows as overdue and triggers the reminder.
- FR-31. The Savings screen shows the gap analysis: projected total if the plan is followed vs. goal, and the shortfall.
- FR-31b. **Savings screen layout:** a goal creation action and an explanation distinguishing budgeted from actually saved, followed by a **Monthly | Annual** switch. Monthly view shows the combined saved vs budgeted amount. Annual view shows calendar-year totals and a monthly breakdown; goal cards separately show each one-month or rolling 12-month goal period and its progress. Review existing manual/transaction overlaps on the affected goal card. Record savings payments through Transactions and edit savings budgets through Budget.
- FR-31c. Transaction entry distinguishes Spending and Savings. Savings requires a goal with a unique active savings category and is stored with its goal reference; it reduces available cash without being counted as spending. Transactions Overview shows savings for the selected period, and each goal card shows saved versus budgeted for the selected month. Older expense records on savings categories remain readable as savings without rewriting their records. For MoMo savings, fees are recorded separately as spending.

### 7.8 Debt tracker

- FR-32. Debts with creditor, original amount, deadline, schedule per month. Payments are transactions tagged to the debt; balance is derived (never typed in).
- FR-33. Status: OPEN / PAID / OVERDUE derived from balance and deadline.
- FR-33b. **Debts screen:** "Add debt" is at the top with a calendar deadline picker; a debt can be deleted by swiping it left (confirm, soft delete). Planned schedule rows can be **removed** or **rescheduled** to another month with a calendar (the month's allocation moves; recorded payments are untouched). The screen uses an amber "You owe" hero card.
- FR-33c. A debt may optionally store the income stream planned for repayment. Record payment preselects that stream, allows the owner to choose another stream, and records the selected stream with the payment. Payments remain a single transaction linked to the debt, so Transactions history and the Debt screen share one record and the derived balance reaches PAID at zero. Existing debts without a stream remain valid. Transactions → Repay debt opens the Debt screen’s Record payment form with amount/date/note prefilled and the debt selected there before confirmation.

### 7.8b Loans (money lent to friends and family) — Epic 10

Loans are money owed **to the owner**; Debts (§7.8) are money the owner owes. Lending is not spending: a loan is never an expense against a budget line and never counts as savings or toward the 2,000,000 goal, unless the optional Lending line below is enabled.

- FR-L1. A loan records: date, person (picked from phone contacts, with a manual name/phone fallback), amount, payment plan, expected deadline, and note. Dates (date lent, first installment, deadline) are chosen from a calendar picker. Android needs the `READ_CONTACTS` permission, requested when the picker opens. Plans: **one payment**, **installments** (default 4 monthly, editable), or **flexible** (deadline only). Contacts permission is requested only when the picker is opened; only name and phone number are stored.
- FR-L2. Repayments are recorded against the loan; the outstanding balance is derived (never typed in). Status is derived, not typed: **Pending** (nothing paid, not late), **Partial payment** (some paid), **Complete** (fully paid), **Overdue** (past deadline or past an unpaid installment, balance > 0; Overdue wins over Partial but partial progress still shows), and **Written off** (set by the owner, stops overdue alerts). A "Send reminder" button opens WhatsApp with a polite pre-written message to the borrower (link only, no integration).
- FR-L3. Local reminders (offline): 7 days before, 2 days before, on the due date, and weekly while overdue.
- FR-L4. Per-person summary: total lent, outstanding, and history for each borrower.
- FR-L4b. **Lending cap:** a monthly cap on how much can be lent, set on its own screen (not in the loan form). The top of the Loans screen shows the percentage of the cap lent this month; new loans above the cap are blocked. The Loans screen has a green hero (owed, repaid progress, lent / repaid / overdue), a people strip, filter pills with counts and status-coloured loan cards.
- FR-L5. Optional "Lending" budget line with a hard cap, **off by default**. When on, a new loan is checked with the same spend check and hard stop as other spending.
- Not included: interest or fees, borrower reliability scores.
- Deferred to later epics: sync of loan tables (after Epic 6), "Owed to you" Home tile and loan rows in Activity (touch finished screens), voice entry "Lent 20k to Desmond until month end" (Epic 7), loans in CSV export (Epic 8).

### 7.8c Profile and invites

- FR-P1. More → Profile (also opened from the avatar on Home): add, change or remove a profile picture (kept on the device only, not synced); edit name, phone, date of birth and profession; see member-since date.
- FR-P2. **Email change with verification:** the new address is pending until the verification link is confirmed (redirect `pocketguard://auth/callback` must be allowed in Supabase); a pending banner is shown meanwhile.
- FR-P3. **Invite and share:** the app can share an invitation message through the system share sheet.
- FR-P4. Password change and sign-out remain on this screen.
- FR-P5. **Delete account:** the user can permanently delete their account from the Profile screen. Deleting the account removes the user and their account records from the live system (this device's SQLite data and photo, server-side rows belonging to their private household, and the Supabase auth user). Before deletion the user must explicitly confirm a warning that (a) this action is permanent and cannot be undone, (b) their account records will be deleted, and (c) using the app again requires re-registration and entering information and records from scratch. Deletion requires connectivity; interrupted cleanup must be recoverable without claiming success prematurely. Shared households must not be deleted while another user is a member. Offline copies on other devices and external exports or backups must be removed separately. Device-wide MoMo captures, alert history and capture preferences remain because they are shared across accounts; the warning must disclose this. After deletion the user is signed out and returned to the sign-up/login screen.

### 7.9 Sync and backup

- FR-34. Offline-first: all reads/writes hit SQLite. A background sync runs on app start, on connectivity regain, and after writes (debounced).
- FR-35. Push: send outbox rows (upsert by client-generated UUID). Pull: fetch rows where `updated_at > last_pull_at` per table. Conflict rule: last write wins by `updated_at` (server timestamp on push).
- FR-36. Deletes are soft (`deleted_at`) and sync like any update.
- FR-37. A visible sync indicator (synced / pending N / offline / error).
- FR-38. Export all data to CSV (transactions, lines, allocations) from Settings.

### 7.10 Security and privacy

- FR-39. Optional app lock (biometric/PIN), required for overrides.
- FR-40. Row Level Security on every table: a user only accesses rows whose `household_id` belongs to them.
- FR-41. The Anthropic API key exists **only** as a Supabase secret, never in the app bundle.
- FR-42. The Edge Function receives only the transcript, the list of line names/ids, today's date and timezone. No account numbers, phone numbers, or balances.
- FR-43. Never log amounts or transcripts to third-party analytics. No analytics in MVP.

## 8. Voice parsing contract

**Edge Function:** `POST /functions/v1/parse-expense` (JWT required)

Request:

```json
{
  "transcript": "spent twenty thousand on fuel yesterday",
  "lines": [
    { "id": "uuid", "name": "Fuel" },
    { "id": "uuid", "name": "Household Feeding" }
  ],
  "today": "2026-10-18",
  "timezone": "Africa/Douala"
}
```

Response (validated with Zod on both sides):

```json
{
  "items": [
    {
      "intent": "log_expense | check_spend | log_income | confirm_saving | unknown",
      "amount_xaf": 20000,
      "line_id": "budget-line id | null",
      "line_guess_name": "Fuel",
      "note": "fuel",
      "date": "2026-10-17",
      "confidence": 0.0
    }
  ]
}
```

Rules: amounts are integers in XAF ("20k", "twenty thousand", "20,000" all → 20000); unknown or ambiguous line → `line_id: null` (never invent a line); relative dates resolved against `today`; temperature 0; max 60 calls/user/day; request timeout 10 s then client falls back to offline draft. The model name is an environment variable (`ANTHROPIC_MODEL`), not hard-coded.
The daily limit is enforced by a private remote `voice_parse_usage` table and an authenticated
`consume_voice_parse_quota()` RPC keyed to the UTC day. It is not part of local SQLite and is never
directly accessible to app clients.

## 9. Data model (SQLite mirrors Postgres)

All tables: `id uuid pk (client-generated)`, `household_id uuid`, `created_at`, `updated_at`, `deleted_at null`, `device_id`. Amounts are `integer` whole units of the chosen display currency (default XAF). Dates are ISO strings in UTC, month keys are `YYYY-MM`.

- `households(id, name, month_start_day default 1, currency default 'XAF')`
- `household_members(id, household_id, user_id, role)` — one row in MVP
- `budget_lines(id, name, kind, hard_cap, sort_order, archived)`
- `income_streams(id, name, kind 'salary|business|rental|other')`
- `allocations(id, line_id, month, planned_amount, income_stream_id null)` — unique (line_id, month)
- `transactions(id, occurred_at, amount, direction 'expense|income|transfer|savings', line_id null, savings_goal_id null, debt_id null, income_stream_id null, note, source 'manual|voice|sms|MOMO_PASTE|MOMO_SHARE|MOMO_INBOX|MOMO_AUTO', raw_text null, status 'confirmed|draft', override_reason null)`
- `debts(id, creditor, original_amount, deadline null, income_stream_id null, note)`
- `savings_goals(id, name, target_amount, due_date, line_id null, period_type null, start_month null, include_kids_savings bool)`
- `savings_commitments(id, goal_id, line_id, month, planned_amount, saved_amount null, saved_at null, review_resolution null)`
- `settings(id, key, value)` — summary time, thresholds, pace margin
- `sync_state(table_name pk, last_pull_at)` (local only)
- `outbox(id, table_name, row_id, op, created_at)` (local only)
- `voice_parse_usage(user_id, usage_day, request_count)` — remote-only Edge Function quota; RLS enabled, no direct client access
- `loans(id, person_name, person_phone null, contact_id null, lent_on, amount, plan 'single|installments|flexible', deadline null, note, written_off_at null)` — Epic 10
- `loan_installments(id, loan_id, due_on, amount)` — Epic 10
- `loan_payments(id, loan_id, paid_at, amount, note)` — Epic 10; loan balance and status are derived from these
- `momo_imports(...)` — local-only MoMo pending/confirmed/dismissed ledger; raw SMS and dedupe IDs are not synced.
- Phase 2 (create later, not now): `payee_rules(id, payee_key, line_id)`, `sms_messages(...)`

Derived values are computed from queries (spent per line per month, debt balance, goal progress); **never store derived totals**.

## 10. Seed data (from the owner's workbook, Sep–Dec 2026)

Income: net salary **1,092,000 XAF/month**.

| Line                         | Kind    | Sep     | Oct     | Nov     | Dec     | Hard cap               |
| ---------------------------- | ------- | ------- | ------- | ------- | ------- | ---------------------- |
| Rent                         | running | 107,500 | 107,500 | 107,500 | 107,500 | no (fixed in practice) |
| Kids Feeding (Kayden & Liam) | running | 40,000  | 40,000  | 40,000  | 40,000  | yes                    |
| Health                       | running | 40,000  | 40,000  | 40,000  | 40,000  | yes                    |
| Internet                     | running | 30,000  | 30,000  | 30,000  | 30,000  | no                     |
| Electricity                  | running | 15,000  | 15,000  | 15,000  | 15,000  | yes                    |
| Fuel                         | running | 120,000 | 120,000 | 120,000 | 120,000 | yes                    |
| Household Feeding            | running | 80,000  | 80,000  | 80,000  | 80,000  | yes                    |
| Supplies                     | running | 20,000  | 20,000  | 20,000  | 20,000  | yes                    |
| Cleaner                      | running | 25,000  | 25,000  | 25,000  | 25,000  | no                     |
| Car Wash                     | running | 5,000   | 5,000   | 5,000   | 5,000   | yes                    |
| Miscellaneous (new)          | misc    | 30,000  | 30,000  | 30,000  | 30,000  | yes                    |
| Mom Meeting (Njangi)         | fixed   | 100,000 | 100,000 | 100,000 | 100,000 | no                     |
| Kids Account Savings         | savings | 92,000  | 92,000  | 92,000  | 92,000  | no                     |
| Debt – Mom                   | debt    | 150,000 | 150,000 | 0       | 0       | no                     |
| Debt – Petra                 | debt    | 0       | 0       | 115,000 | 115,000 | no                     |

Debts: Mom 300,000 (deadline 2026-11-30), Petra 230,000 (flexible).
Goal: 2,000,000 XAF by 2026-12-31; kids savings counts toward the goal; starting balance 0.

Open data items for the owner to confirm (do not block the build; seed and let the owner edit):

1. **Rent:** the Budget sheet says 107,500 but the Expenses sheet says 105,000. Seed uses 107,500.
2. **Miscellaneous 30,000/month** is a placeholder; it comes out of the flexible savings.
3. **Goal gap:** with the workbook's own numbers (no Misc line), planned savings are 359,500 (Sep), 359,500 (Oct), 394,500 (Nov), 394,500 (Dec) = **1,508,000**, which is **492,000 short** of 2,000,000. Adding Misc widens the gap by 120,000. The app must show this honestly on the Savings screen; it is not a bug.
4. **Mom Meeting / Njangi** is a rotating savings group: if the payout comes back to the owner, it may legitimately count toward savings. Out of scope for MVP; treat as an expense/commitment.
5. Transactions already recorded in the workbook (Sep–Oct) can be imported once as a one-time script (optional task).

## 11. Screens (MVP)

1. **Home / Dashboard** — compact header (mic, +, avatar), swipeable carousel (Spending, Savings & goals, Income vs spending, Net worth), Where to focus insight cards, Needs attention, `Can I spend?` and `Add manually`.
   1b. **Income** (More tab) — sources, swipe month strip, fixed income, confirm received.
2. **Add transaction** — voice fill, amount, budget-line dropdown, note, date, save; override flow when blocked.
3. **Voice entry** — mic with listening animation, live transcript, example phrases, confirm card(s).
4. **Inbox** — pending voice drafts and unclassified items.
5. **Transactions** — Day / Week / Month / Custom range, summary strip, history with line balance left, unique category filters, edit/delete, and an Add menu for Manual / Voice / MTN Mobile Money (paste/share/inbox/pending review).
6. **Budget** — month strip, income summary, collapsible categories, allocations per line, copy forward, add line in header.
7. **Savings** — add new savings, monthly and annual views, goal cards, "I have saved", gap analysis.
8. **Debts** — balances, add at top, optional repay-from income stream, swipe to delete, reschedulable schedule, shared Record payment form with debt/source/date/note selection, payment history, status.
9. **Loans** (Epic 10) — visual list with cap progress, add/edit loan, lending cap, detail with repayments and write-off, per-person summary.
   10a. **Profile** — photo, personal details, email change, invite, password, sign-out, delete account (with confirmation warning that all data is permanently deleted and re-registering starts from scratch).
10. **Settings** — account/profile, Appearance (bright / dark / schedule), Currency, sign-in/sync status, separate MoMo/morning/evening notification switches and times, existing thresholds, app lock, CSV export, seed reload.

UX principles: one-handed use; large numbers; amounts always `120,000 CODE` (the chosen currency code); light and dark themes; no tables on phone; the most-used action (add) is always reachable in one tap.

## 12. Non-functional requirements

- NFR-1. Cold start to usable home screen < 2 s on a mid-range Android phone with 1,000 transactions.
- NFR-2. All core flows work in airplane mode.
- NFR-3. No data loss on app kill: every write is a committed SQLite transaction before UI confirms.
- NFR-4. Sync is idempotent (re-sending the same outbox row is safe).
- NFR-5. Accessibility: tap targets ≥48 dp, contrast AA, supports system font scaling.
- NFR-6. All monetary logic lives in a pure, unit-tested module (`src/domain/`), no UI imports.
- NFR-7. Timezone: store UTC, compute months in the user's timezone (default `Africa/Douala`).

## 13. Success metrics (personal use, first 60 days)

- ≥90% of days with at least one recorded transaction.
- ≥80% of MoMo spending recorded within 24 h.
- No budget line exceeds its cap without a logged override.
- Savings commitments confirmed on time each month.
- Time to add an expense (median) < 10 s manual, < 15 s voice.

## 14. Roadmap

- **Phase 1 (MVP):** everything in §7.
- **Phase 2 — SMS capture:** MTN MoMo paste/share/inbox/auto capture, on-device parsing, pending review, transaction-ID dedupe, sender filtering, and local notification are implemented. Remaining Phase 2 work: verify SMS permissions and real incoming-message delivery on an Android device; gather additional redacted message variants; add `payee_rules` and first-seen payee categorisation; reconcile SMS payments with the pre-payment check; assess Play Store policy and possible notification-listener alternative before public release. SMS content remains on-device.
- **Phase 3 — Family and SaaS:** invites and shared households (RLS already supports), roles, web dashboard (Next.js then, not now), subscription billing, Play Store release, privacy policy.

## 15. Risks and mitigations

| Risk                                             | Mitigation                                                                                                                                                 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner stops logging                              | Voice + daily 8 pm nudge + Inbox; Phase 2 SMS capture                                                                                                      |
| Play Store restricts SMS permissions             | Personal sideloaded build is fine; for the public release use the notification-listener approach or apply for the permission exception, decided in Phase 2 |
| Android battery optimisation kills notifications | Onboarding step to exempt the app; fall back to checks on app open                                                                                         |
| Voice misparse                                   | Mandatory confirm card; confidence highlight; correction flow                                                                                              |
| Sync conflicts with a second device              | Last-write-wins is acceptable single-user; revisit with PowerSync in Phase 3                                                                               |
| Cost of LLM calls                                | One short call per voice entry, daily cap per user                                                                                                         |

## 16. Acceptance (MVP done when)

1. Fresh install on an Android phone, airplane mode on: seed the plan, add 10 expenses (manual and voice-draft), see correct bars and a daily summary notification at the set time.
2. Go online: voice drafts parse into confirm cards; data appears in Supabase; reinstall + sign in restores everything.
3. Fuel at 100% with `hard_cap` on: saving another expense is refused until an override with reason + biometric is entered; the override appears in the report.
4. "Can I spend 30,000 on fuel?" returns OK / WARN / BLOCKED correctly against the numbers.
5. "I have saved" updates goal progress and stops the reminder.
6. Debt balances derive from payments; Mom shows OVERDUE after 2026-11-30 if unpaid.
7. All pure-logic unit tests pass; `tsc --noEmit` and lint are clean.
8. Smart notification unit tests pass; each switch persists/cancels its own task; morning quotes cycle offline without adjacent repeats; evening reminders use positive wording.
9. A newly received sender-matched MoMo transaction sends one alert per transaction ID, opens its pending review, and creates no transaction until confirmation.
10. Debt repayment from Transactions opens the Debt payment form; one linked transaction stores the selected debt and income stream, updates payment history, and derives PAID at zero.
