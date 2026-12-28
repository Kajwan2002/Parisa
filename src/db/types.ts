import type { DateStr } from '@/lib/dates'

export interface Category {
  id: string
  name: string
  emoji: string
  color: string
  /** optional monthly budget for this category, in cents */
  monthlyBudget: number | null
  sortOrder: number
  isArchived: boolean
  /** seeded on first run — only affects nothing, purely informational */
  isDefault: boolean
  createdAt: number
}

export interface Expense {
  id: string
  amount: number // cents, always positive
  categoryId: string | null
  note: string
  spentOn: DateStr
  /** set when this expense was auto-created by a recurring payment rule */
  recurringId?: string | null
  /** set when this expense is the "your share" of a shared (split) expense */
  tabEntryId?: string | null
  /** set when this expense was logged by paying an installment */
  planPaymentId?: string | null
  /**
   * Paid out of the cash in your pocket rather than the account. The money is
   * spent either way — this only says which pocket it came from, so the cash
   * pot can be drawn down. Missing on older rows, which means "from the account".
   */
  paidWithCash?: boolean
  createdAt: number
  updatedAt: number
}

/** Relative to *this* device — "you" is whoever holds the phone. */
export type TabParty = 'you' | 'partner'

/**
 * Absolute identity, fixed per build variant (Blossom = 'her', Midnight =
 * 'him'). `TabParty` is relative and must never go over the wire; `Side` is what
 * the two phones agree on. See `src/sync/side.ts`.
 */
export type Side = 'her' | 'him'

/** One shared purchase that created a debt between the two of you. */
export interface TabEntry {
  id: string
  total: number // cents — the whole bill
  yourShare: number // cents — what you consumed
  partnerShare: number // cents — what the partner consumed
  paidBy: TabParty
  categoryId: string | null
  note: string
  date: DateStr
  /** the linked consumption Expense for `yourShare` (null when yourShare is 0) */
  expenseId: string | null
  /**
   * You fronted the whole bill out of your pocket money. Local to this phone —
   * which pocket *you* paid from is nobody else's business, so it never goes
   * over the wire and a row arriving from the other phone never clears it.
   * Only meaningful while `paidBy` is 'you'.
   */
  paidWithCash?: boolean
  /** which phone typed this in; undefined on rows written before sync existed */
  authorSide?: Side
  createdAt: number
  updatedAt: number
}

/**
 * Something that reduces the net tab without touching any particular entry.
 *
 *   'payment' — money actually handed over, so it moves a balance too
 *   'forgive' — written off as a gift: the debt goes, but no money moved, so
 *               it must never reach the cash view or the running balance
 *
 * Missing on rows written before forgiving existed, which means 'payment'.
 */
export type SettlementKind = 'payment' | 'forgive'

export interface TabSettlement {
  id: string
  amount: number // cents
  by: TabParty // whose debt it clears: who paid, or whose debt was forgiven
  kind?: SettlementKind
  date: DateStr
  note: string
  authorSide?: Side
  createdAt: number
  updatedAt: number
}

/**
 * Remembers that a tab row was deleted here, so the other phone re-publishing
 * its copy can't resurrect it. Pruned once both sides have certainly converged.
 */
export interface TabTombstone {
  /** `${kind}:${recordId}` — entries and settlements can't collide */
  id: string
  kind: 'entry' | 'settle'
  recordId: string
  deletedAt: number
}

/** Shared-tab sync pairing + cursor. Single row; absent means "not paired". */
export interface SyncState {
  id: 'sync'
  /** the secret gist holding both sides' encrypted ledger files */
  gistId: string
  /** GitHub PAT, `gist` scope only — never leaves the device except to GitHub */
  token: string
  /** base64url AES-GCM key; the server only ever sees ciphertext */
  key: string
  /** ETag of the last read, so polling costs no rate limit (304s are free) */
  etag: string | null
  /** hash of the slice we last uploaded, to skip no-op pushes */
  pushedHash: string | null
  lastPulledAt: number | null
  lastPushedAt: number | null
  lastError: string | null
  pairedAt: number
}

export type RecurUnit = 'week' | 'month'

export interface Recurring {
  id: string
  amount: number // cents
  categoryId: string | null
  note: string
  /** repeats every `everyCount` `everyUnit`s (e.g. 6 months) */
  everyCount: number
  everyUnit: RecurUnit
  /** date of the first payment; also the anchor for the repeat day */
  anchorDate: DateStr
  /** optional last date; null = forever */
  endDate: DateStr | null
  isActive: boolean
  /** high-water mark: the latest occurrence already turned into an expense */
  lastChargedOn: DateStr | null
  createdAt: number
  updatedAt: number
}

/* ----------------------------- installments ----------------------------- */

/**
 * How a plan is paid off:
 *   'fixed' — a set number of installments on set dates (a purchase on terms)
 *   'open'  — a total owed with no schedule at all, paid whenever suits
 */
export type PlanKind = 'fixed' | 'open'

/**
 * A fixed amount being paid off over time — a bill spread into installments, or
 * something bought on terms. Unlike `Recurring` this has an end: it is a debt
 * that shrinks, so what matters is how much is left, not what it costs a month.
 */
export interface Plan {
  id: string
  /** what it's for, e.g. "Heating bill 2025" */
  name: string
  total: number // cents — the whole amount owed
  categoryId: string | null
  /** missing on rows written before open plans existed, so treat as 'fixed' */
  kind?: PlanKind
  /** how many installments the total is split into ('fixed', even split) */
  count: number
  /**
   * Set when the lender charges a round figure each time rather than an even
   * split — €19.99 a month until a €119.83 balance runs out. The number of
   * installments follows from it, and the last one is whatever is left over.
   * null means split `total` evenly into `count`.
   */
  installmentAmount?: number | null
  /** default every payment on this plan to being split with your partner */
  splitWithPartner?: boolean
  /**
   * Your percentage of a split, 0–100, remembered so a plan you pay every month
   * doesn't reset to half each time. null means payments aren't split.
   * `splitWithPartner` is the older on/off form and reads as 50 when set.
   */
  splitYourPct?: number | null
  /**
   * Groups this plan under a card, e.g. "Credit card". Purchases on a card stay
   * separate plans — each with its own schedule, payments and split — and the
   * card is only a view that adds them up. Merging them into one balance would
   * dissolve exactly the per-purchase detail a split needs.
   */
  cardName?: string | null
  /** one installment every `everyCount` `everyUnit`s ('fixed' only) */
  everyCount: number
  everyUnit: RecurUnit
  /** when the first installment is due; for 'open' plans, when it started */
  startDate: DateStr
  note: string
  createdAt: number
  updatedAt: number
}

/** Money actually handed over against a plan. */
export interface PlanPayment {
  id: string
  planId: string
  amount: number // cents
  paidOn: DateStr
  /** the expense this logged, so the money shows in the rest of the app */
  expenseId: string | null
  /** set when the payment was split — the tab entry carrying their share */
  tabEntryId?: string | null
  note: string
  createdAt: number
}

/* -------------------------------- savings -------------------------------- */

/**
 * One movement of the savings pot.
 *
 *   'in'     — moved out of your account into savings: your balance drops
 *   'out'    — taken back out into your account: your balance rises
 *   'adjust' — the pot changed on its own (interest) or you corrected it by
 *              hand. Savings only; your balance is deliberately untouched,
 *              because no money moved between the two.
 */
export type SavingsKind = 'in' | 'out' | 'adjust'

export interface SavingsEntry {
  id: string
  kind: SavingsKind
  /** cents; for 'adjust' this is the signed difference, so it can be negative */
  amount: number
  date: DateStr
  note: string
  createdAt: number
}

/* ------------------------------ cash in hand ----------------------------- */

/**
 * One movement between your account and the cash in your pocket.
 *
 *   'in'     — taken out of the account as cash: the note is in your hand now
 *   'out'    — paid back into the account: the cash is gone from your pocket
 *   'adjust' — the count was simply wrong (found a note, miscounted). Fixes the
 *              cash figure only; nothing moved between account and pocket, so
 *              your balance is deliberately left alone.
 *
 * Neither 'in' nor 'out' changes how much money you have — it only changes
 * which pocket it sits in — so unlike savings these never touch the balance
 * either. What spends your money is paying with the cash, and that is an
 * ordinary expense flagged `paidWithCash`.
 */
export type CashKind = 'in' | 'out' | 'adjust'

export interface CashEntry {
  id: string
  kind: CashKind
  /** cents; for 'adjust' this is the signed difference, so it can be negative */
  amount: number
  date: DateStr
  note: string
  createdAt: number
}

/* ----------------------------- imported feed ----------------------------- */

/**
 * One line read out of an imported file — a payment that happened, waiting to
 * be told what it was.
 *
 * Every line ever seen is kept, decided or not: the row *is* the memory of
 * having seen it, which is what lets the same file be imported again next month
 * with only the new lines coming through.
 */
export interface InboxEntry {
  /** `date|amount|merchant|nth` — stable, so a re-import lands on the same row */
  id: string
  date: DateStr
  /** cents, always positive — money that left you */
  amount: number
  /** what the file said it was */
  description: string
  /** the description boiled down to the shop, used to look up what you chose before */
  merchantKey: string
  source: 'wallet' | 'bank'
  status: 'pending' | 'added' | 'ignored'
  /** what it turned into, so it can be undone cleanly */
  expenseId: string | null
  tabEntryId: string | null
  cashEntryId: string | null
  importedAt: number
  decidedAt: number | null
}

/**
 * What you chose last time for this shop. Saved on every accept, so the second
 * REWE line arrives already in Groceries and only needs a tap.
 */
export interface MerchantRule {
  /** the merchant key it applies to */
  id: string
  /** the description that taught it, for showing what it learned from */
  label: string
  categoryId: string | null
  /** your percentage when this is normally split; null = not split */
  splitYourPct: number | null
  /** whether lines like this are spending or cash taken out of the account */
  kind: 'expense' | 'cash'
  uses: number
  updatedAt: number
}

export type IncomeSource = string // "Salary" | "Parents" | "Gift" | custom

export interface Income {
  id: string
  amount: number // cents
  source: IncomeSource
  receivedOn: DateStr
  /** if true, this amount is assumed to arrive every month */
  recurringMonthly: boolean
  note: string
  createdAt: number
  updatedAt: number
}

export interface Settings {
  id: 'app' // single row
  currency: string
  monthStartDay: number
  overallMonthlyBudget: number | null // cents
  /** accent hex within the build's theme; '' → the theme's first accent */
  themeAccent: string
  /** name of the person you share a tab with; '' → shown as "Partner" */
  partnerName: string
  /**
   * When a shared expense arrives from the other phone, also log your own share
   * as an expense here (so History/Budgets see it and the dashboard's cash view
   * stays correct). Off = the entry only moves the tab.
   */
  tabAutoLogShare: boolean
  /**
   * What was actually in the account at the start of `balanceAnchor`, in cents
   * (may be negative). The running balance on the dashboard counts forward from
   * there, so money left over — or overdrawn — carries from month to month
   * instead of every month starting from zero.
   */
  startingBalance: number
  /**
   * "YYYY-MM" the starting balance applies to. null = count from the first month
   * that has any data, which is the right default before it's ever been set.
   */
  balanceAnchor: string | null
  seeded: boolean
  lastBackupAt: number | null
  createdAt: number
}

export const DEFAULT_SETTINGS: Omit<Settings, 'createdAt'> = {
  id: 'app',
  currency: 'EUR',
  monthStartDay: 1,
  overallMonthlyBudget: null,
  themeAccent: '',
  partnerName: '',
  tabAutoLogShare: true,
  startingBalance: 0,
  balanceAnchor: null,
  seeded: false,
  lastBackupAt: null,
}
