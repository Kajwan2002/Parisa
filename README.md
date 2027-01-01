# Parisa 🌸

A cute, simple expense tracker built as an installable web app (PWA). Track
spending by category, set gentle budgets, log income, and see where the money
goes with soft circular charts.

- **All data stays on the device** — no login, no cloud, fully private.
- Works **offline** once installed.
- **Backup / restore** from Settings (save the file to iCloud Drive for safety).
- Optionally, **the shared tab alone** can sync with one other phone — see below.

## Tech

React + TypeScript + Vite · Tailwind CSS v4 · Dexie (IndexedDB) · `vite-plugin-pwa`
· React Router. No backend.

## Develop

```bash
npm install
npm run dev
```

Other scripts:

| script | what it does |
| --- | --- |
| `npm run build` | type-check, generate icons, build to `dist/`, add `404.html` |
| `npm run dev:treasury` | dev server in the **Treasury** variant (dark) |
| `npm run build:treasury` | build the Treasury variant to `dist/mine/` (run `npm run build` first) |
| `npm run preview` | serve the production build locally |
| `npm run lint` | oxlint |
| `npm run icons` | regenerate PWA icons from `scripts/generate-icons.mjs` |

## Two builds, one codebase

One repo produces two installable apps that never drift apart:

| | app | theme | link | db |
| --- | --- | --- | --- | --- |
| hers | **Parisa** | Blossom (pink) | `…github.io/Parisa/` | `parisa` |
| his | **The Treasury** | Midnight (dark) | `…github.io/Parisa/mine/` | `parisa-treasury` |

The variant is chosen by `VITE_VARIANT=treasury` at build time (see `vite.config.ts`
`VARIANTS`); it sets the name, icon, colours, install scope, and IndexedDB name.
There is no in-app theme switcher — each build is locked to its look. The deploy
workflow builds both and publishes them together on one `git push`.

## Installment plans

A bill spread over time, or something bought on terms — a debt that shrinks,
which is a different shape from a subscription that just recurs. Plans come in
two kinds:

- **Set installments** — a total and how often a payment falls due. The amounts
  come either from splitting the total evenly into a number of parts, or from a
  set amount charged each time with however many installments that works out to.
  The second is how instalment sellers usually work: €119.83 at €19.99 a month
  is 5 × €19.99 and then €19.88, not 6 × €19.97. Either way the last part
  absorbs the remainder, so the parts always add back up to the total exactly.
- **Pay anytime** — a total owed with no schedule at all. Nothing can be due, so
  nothing is ever late and it never appears in the dashboard nudge; it still
  counts toward what is left to pay overall.

Plans can be grouped under a **card**: tick "On the credit card" on two of them and
the Plans screen shows one row adding them up, with a screen behind it for the
card's balance, its combined next bill and the purchases making it up. They stay
separate plans — each with its own schedule, payments and split. Merging them
into a single balance would dissolve exactly the per-purchase detail a split
needs, since one monthly card payment covers several purchases at once.

A card is paid as one figure — **Pay the card** takes a lump sum and spreads it
across the purchases, oldest installment first, with shortcuts for this month's
bill or the whole balance. Each purchase it reaches gets its own payment at its
own split, so €150 across three purchases can put three different amounts on the
tab at three different ratios. The sheet previews where the money lands before
it is recorded, and anything above the balance is clamped to it.

A plan can be **split with your partner**. You pay each installment in full, so
the whole amount counts as leaving your account, and their share goes onto the
shared tab as money owed back to you — €19.99 paid becomes €10.00 of your own
spending plus €9.99 on the tab. The plan itself still counts the full €19.99,
because the debt being paid off is the whole one. Who actually handed over the money is a per-payment choice,
so either of you can cover an installment. The tab entry syncs to their phone
like any other.

Payments are recorded by hand rather than auto-logged — the point is to not
forget to pay, which only works if marking it paid is a deliberate act. Each one
also logs a normal expense dated the day it was paid, so the money shows on the
dashboard and in History like any other spending.

Payments fill the schedule oldest-first, so a lump sum settles several
installments at once and a part payment leaves the rest of that one
outstanding. The plan screen shows what is paid, what is left, when each
installment fell due and when it was actually paid. The dashboard carries a card
whenever something is due or overdue.

Deleting stays consistent in every direction: undoing a payment removes the
expense it logged, deleting that expense from the expense list withdraws the
payment, and deleting a plan drops its payments while leaving already-logged
expenses in the history.

## Two views of a month

History's month view has a **My share / I paid** switch. They answer different
questions and both are true:

- **My share** (the default) is consumption — what you actually used up. A €60
  dinner split evenly is €30 to you whoever paid. This is what the category
  breakdown, budgets and insights are built on.
- **I paid** is cash — what moved through your account. The same dinner is €60
  if you paid it and nothing at all if they did, settlements appear as money out
  or back in, and an installment shows the full amount charged rather than your
  half of it.

The cash figures come from `useDashboard`, the same computation the dashboard
ring uses, so the two can't disagree; `useMonthCash` builds the matching list.

## Exporting

Two different things, kept apart:

- **Backup** is the JSON dump of every table, for restoring onto another phone.
  Not meant to be read.
- **Export** (Settings → Export) is a readable copy of whichever months you
  pick. Presets for this month, last month, the last three and this year, or
  two month pickers for anything else; tick which of summary, categories,
  transactions, income, shared tab, installments, savings and cash to include; and
  choose a `.csv` that opens in a spreadsheet or a laid-out `.txt`. Spending can be
  everything or only what you paid for on your own, dropping the split rows.

Income marked monthly is counted once for every month in the range, which the
summary says so the total is never a surprise. CSV fields are quoted and
escaped, so a note with a comma in it does not break the columns.

## Savings

A pot you move money into and out of. Putting money aside comes off your
balance, because it has left the current account; taking it back puts it on
again.

Correcting the amount is the exception, and the reason the pot is entries rather
than a number: **it changes savings and nothing else**. €100 that has grown to
€105 means €5 appeared in savings, not €5 that left your current account, so
only the €5 difference is recorded and the balance stays put. The same applies
to fixing a figure you mistyped.

- `savings` — `in` and `out` move money and the balance; `adjust` carries a
  signed difference and never touches it.

## Cash in hand

The money in your pocket, kept apart from the account without being kept apart
from your spending.

Taking cash out of the machine is **not** spending: it is the same money in
another pocket, so the balance doesn't move — only where it sits changes.
Paying back in is the same in reverse. What spends it is an ordinary expense
with *Paid in cash* ticked: it counts in history, categories and budgets exactly
like any other, and comes off the pocket instead of leaving the account twice.

Splits work unchanged. Tick both toggles and the whole bill leaves your pocket —
the note you handed over — while only your share is your cost and their share
goes on the tab, at whatever percentage you set.

Correcting the amount is the one thing that touches nothing else: a recount is
not spending, so only the difference is recorded and the balance stays put.

- `cash` — `in` and `out` move the money between pockets; `adjust` carries a
  signed difference. None of the three change the balance.
- `Expense.paidWithCash` / `TabEntry.paidWithCash` — which pocket paid. Local to
  the phone: it never goes over the wire, and an edit arriving from the other
  phone cannot clear it.

The pocket stays invisible until it is used — the toggle on the expense sheet
only appears once there is cash to spend.

## Imported payments

Apple doesn't let any app read your Apple Pay transactions, and there is no API
for it — so the phone writes them down instead. A Shortcuts automation on the
**Wallet** trigger (Apple lists it under that name; the payment is what it hands
over) appends `date,amount,merchant` to a file on every tap;
Settings → **Imported payments** reads that file. A bank's CSV export works in
the same screen, and catches everything rather than only card taps.

Nothing is ever added behind your back: every line lands in a list and waits to
be told what it was.

**Knowing what it has already seen.** Each line gets a fingerprint —
`date | amount | merchant | which repeat it is`. Every line ever seen is kept,
decided or not, because the row *is* the memory of having seen it. Lines are
counted per fingerprint rather than matched one by one, so two identical
coffees on the same day are two rows, while re-importing a file that has grown
brings in only what's new. Re-importing the very same file adds nothing. That is
what makes "export the whole month again" the normal way to use it.

**Learning the category.** Accepting a line saves what you chose against a
*merchant key* — the description boiled down to the shop, with receipt numbers,
terminal codes, dates and card noise stripped out, so `REWE SAGT DANKE.
4711//BERLIN/DE` and `REWE SAGT DANKE. 8822//BERLIN/DE` land on the same key.
Next import, that shop arrives already sorted and needs one tap, or none at all
via *Accept all already sorted*. Unknown shops always wait for you.

A line can also be marked a **cash withdrawal**, which sends it to Cash in hand
instead of logging it as spending — an ATM is not an expense.

- `inbox` — one row per line ever seen, with what it became, so **Undo** removes
  the expense, the tab entry or the cash movement it created and puts the line
  back on the pile.
- `merchantRules` — what you chose last time, per merchant key.

Parsing is deliberately defensive: delimiter, header and columns are all
guessed, `1.234,56` and `1,234.56` both read correctly, dates are checked
against the calendar, incoming money is left alone, and anything that doesn't
parse is counted and dropped rather than becoming a wrong expense.

## The running balance

Months are not islands. Whatever is left at the end of one — or overdrawn —
is the opening figure of the next, so nothing resets on the 1st:

```
balance(month) = carried in + income(month) − cash spent(month)
```

The carry is counted from `balanceAnchor` (the month `startingBalance`
describes), defaulting to the earliest month that has any data, which makes the
whole history carry with no setup. Settings → Balance → *Correct the balance*
asks what's actually in the account **right now** and back-solves the figure for
the start of this month, so the dashboard immediately shows the number typed.

Only the dashboard carries. History and Budgets stay deliberately per-month —
"what did I spend in September" is still a monthly question. Spending uses the
same cash view as the rest of the dashboard (`cashOut` in `src/db/queries.ts`),
so fronting a shared bill lowers the balance by the whole amount and a repayment
puts it back.

The shared tab separates what is owed **now** from what is **coming**. Their
share of a split plan only lands on the tab as each installment is actually
paid, so the ring shows today's debt with the rest underneath in lower contrast
— €64 owed, +€256 to come, €320 once the plans are paid off. It assumes you keep
paying those installments, which is the normal case for your own plans; one they
pay instead flips that installment when it's recorded.

## Clearing the tab

Two ways, and the difference matters:

- **Money moved** — a repayment. It clears the tab *and* shows up in the cash
  view and the running balance, because money really changed hands.
- **Write it off** — a gift. The debt goes, but nobody paid anything, so it must
  reach neither the cash view nor the balance. Forgiving €20 should not look
  like being handed €20.

Both are `tabSettlements` rows separated by `kind` (`'payment' | 'forgive'`,
missing meaning payment on rows written before this existed). `tabEntrySigned`
and `tabSettlementSigned` treat them identically — a cleared debt is a cleared
debt — while `settlementMovesMoney` gates the two places where cash is counted:
`cashOut` (the balance, and therefore the carry between months) and the month's
cash rows.

Forgiving syncs, because both phones have to agree the debt is gone: the wire
record carries `forgiven: true`, and the direction maps through `Side` like
everything else, so writing off €20 of hers shows on her phone as being let off
€20 of his. A phone running an older build reads the record as an ordinary
repayment — the tab still comes out the same, which is the degradation worth
having.

## Shared-tab sync (optional)

The two apps can keep **only the shared tab** in step — who owes whom, and the
settlements. Expenses, categories, income and budgets never leave the phone.

How it works:

- One box in **Firebase** (Firestore) holds two documents, `tab-her.json` and
  `tab-him.json`. Each phone writes only its own, so there is nothing to conflict over.
- Contents are **AES-GCM encrypted** on the phone with a key that exists only
  inside the pairing code, so Google stores blobs it can't read.
- Rows merge **last-write-wins** on `updatedAt`; deletes leave a tombstone so the
  other phone can't resurrect them.
- There is no account or key to make. Each device signs in anonymously by itself.
- The box lives in the journal app's Firebase project, under
  `journals/c<32 hex>/tab`, which that project's rules open to any signed-in
  device that knows the id. The id is a one-way hash of the key. Changing those
  rules, or deleting that project, stops this sync.

The direction problem, and why it can't bite: locally a row says `paidBy: 'you'`,
which is meaningless to the other phone. On the wire everything is absolute
(`payer: 'her'`, `shares: { her, him }`), keyed to the `side` baked into each
build — Blossom is `her`, Midnight is `him`. Pairing refuses two devices that
claim the same side, and each row records who added it.

Setting it up (once): in one app, Shared tab → Set up sync → send the pairing
code to the other phone → paste it there. Anyone with the code can open the tab.

When a shared expense arrives from the other phone, your own share is also
logged as an expense here (toggle: *Log my share*). That is what keeps the
dashboard's cash view honest — see `computeDashboard` in `src/db/queries.ts`.

In dev, `window.__tabSync` (`src/sync/selftest.ts`) exercises all of this against
an in-memory box, without the internet.

## Deploy (GitHub Pages)

1. Create a repo on GitHub and push this project to the `main` branch.
2. Repo **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. The workflow in `.github/workflows/deploy.yml` builds and publishes on every
   push to `main`. It sets `VITE_BASE=/<repo-name>/` automatically.
4. Open the published URL on the iPhone → **Share → Add to Home Screen**.

If you later attach a custom domain, change `VITE_BASE` in the workflow to `/`.

## Data model

Everything lives in one IndexedDB database via Dexie:

- `categories` — name, emoji, colour, optional monthly budget
- `expenses` — amount (integer cents), category, note, date, optional links
- `income` — amount, source, date, `recurringMonthly`
- `recurring` — subscription rules that auto-log as expenses
- `plans` / `planPayments` — installment plans and what has been paid off
- `tabEntries` / `tabSettlements` — the shared "running tab"
- `tabTombstones` — tab rows deleted here, so sync can't bring them back
- `syncState` — the tab-sync pairing (never included in a backup: it holds the key)
- `settings` — currency, overall budget, accent, partner name, starting
  balance + its anchor month, last backup time

A backup file is a JSON dump of every table (`src/db/backup.ts`).

## Project layout

```
src/
  app/            App shell, routing, bottom tab bar
  components/     Ring, DonutChart, BarChart, Sheet, MoneyKeypad, …
  db/             Dexie schema, seed data, queries/aggregates, backup
  features/
    dashboard/    monthly overview + hero chart
    expenses/     add/edit sheet, transaction list
    categories/   CRUD + inline "new category" form
    budgets/      overall + per-category budgets
    income/       salary / parents / gifts, recurring
    plans/        installments: schedule, progress, payments
    history/      monthly & yearly views
    insights/     friendly stat cards
    recurring/    subscriptions that auto-log
    tab/          shared "running tab" + settle-up
    settings/     backup, currency, accent, partner name, reset
  lib/            money, dates, colour helpers
  sync/           shared-tab sync: wire format, crypto, Firebase transport, engine
  theme/          Blossom / Midnight palettes + copy voice
```

## Deploy note (two apps)

`.github/workflows/deploy.yml` builds Parisa → `dist/`, then The Treasury →
`dist/mine/`, and publishes the combined folder. The root `404.html` routes an
unknown path to whichever app it belongs to.
