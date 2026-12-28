import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  currentMonthKey,
  elapsedDaysInMonth,
  monthKeyOf,
  monthsBetween,
  monthsOfYear,
  shiftMonth,
  type DateStr,
  type MonthKey,
  type YearKey,
} from '@/lib/dates'
import { onSyncActivity, statusOf, type SyncStatus } from '@/sync/engine'
import { cashPaid, cashTotal } from './cash'
import { buildPlanView, planSplitPct, splitShareOf, type PlanView } from './plans'
import { savingsMovedIn, savingsTotal } from './savings'
import { THEME } from '@/theme/themes'
import { db } from './db'
import { getSettings } from './repo'
import type {
  CashEntry,
  Category,
  InboxEntry,
  MerchantRule,
  SavingsEntry,
  Expense,
  Income,
  Recurring,
  Settings,
  SyncState,
  TabEntry,
  TabSettlement,
} from './types'

/* ------------------------------ basic lists ----------------------------- */

export function useSettings(): Settings | undefined {
  return useLiveQuery(() => getSettings(), [])
}

/** the build's fixed theme (kept as a hook so call sites stay uniform) */
export function useActiveTheme() {
  return THEME
}

/** active categories, in display order */
export function useCategories(): Category[] | undefined {
  return useLiveQuery(
    () => db.categories.filter((c) => !c.isArchived).sortBy('sortOrder'),
    [],
  )
}

export function useCategoryMap(): Map<string, Category> | undefined {
  return useLiveQuery(async () => {
    const all = await db.categories.toArray()
    return new Map(all.map((c) => [c.id, c]))
  }, [])
}

export function useExpense(id: string | null): Expense | undefined {
  return useLiveQuery(() => (id ? db.expenses.get(id) : undefined), [id])
}

export function useRecurring(): Recurring[] | undefined {
  return useLiveQuery(async () => {
    const all = await db.recurring.toArray()
    return all.sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.note.localeCompare(b.note))
  }, [])
}

export function useTabEntry(id: string | null): TabEntry | undefined {
  return useLiveQuery(() => (id ? db.tabEntries.get(id) : undefined), [id])
}

/* -------------------------------- shared tab -------------------------------- */

/** signed contribution of an entry to the net tab (+ = partner owes you) */
export function tabEntrySigned(e: TabEntry): number {
  return e.paidBy === 'you' ? e.partnerShare : -e.yourShare
}
export function tabSettlementSigned(s: TabSettlement): number {
  return s.by === 'you' ? s.amount : -s.amount
}

/**
 * Did this actually move money? Debt written off clears the tab exactly like a
 * repayment, but nobody handed anything over — so it must stay out of the cash
 * view and the running balance, or forgiving a debt would look like being paid.
 */
export function settlementMovesMoney(s: TabSettlement): boolean {
  return s.kind !== 'forgive'
}

export interface TabEntryView extends TabEntry {
  clearedAmount: number
  outstanding: number // the debt this entry still represents
}

export interface TabSummary {
  net: number // + = partner owes you, − = you owe partner
  owedToYou: number
  owedByYou: number
  partnerName: string
  entries: TabEntryView[]
  settlements: TabSettlement[]
}

interface QueueItem {
  id: string
  remaining: number
  isEntry: boolean
}

async function computeTabSummary(): Promise<TabSummary> {
  const [entries, settlements, settings] = await Promise.all([
    db.tabEntries.toArray(),
    db.tabSettlements.toArray(),
    getSettings(),
  ])

  const net =
    entries.reduce((s, e) => s + tabEntrySigned(e), 0) +
    settlements.reduce((s, x) => s + tabSettlementSigned(x), 0)

  // one chronological pass: opposite items cancel each other (entries net
  // against opposite entries, settlements absorb their side). Display only.
  type Item =
    | { kind: 'entry'; id: string; date: string; createdAt: number; dir: 1 | -1; amt: number }
    | { kind: 'settle'; id: string; date: string; createdAt: number; dir: 1 | -1; amt: number }

  const items: Item[] = [
    ...entries.map((e) => ({
      kind: 'entry' as const,
      id: e.id,
      date: e.date,
      createdAt: e.createdAt,
      dir: (e.paidBy === 'you' ? 1 : -1) as 1 | -1,
      amt: e.paidBy === 'you' ? e.partnerShare : e.yourShare,
    })),
    ...settlements.map((x) => ({
      kind: 'settle' as const,
      id: x.id,
      date: x.date,
      createdAt: x.createdAt,
      dir: (x.by === 'you' ? 1 : -1) as 1 | -1,
      amt: x.amount,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)

  const posQ: QueueItem[] = []
  const negQ: QueueItem[] = []
  const clearedById = new Map<string, number>()
  const bump = (id: string, n: number) => clearedById.set(id, (clearedById.get(id) ?? 0) + n)

  for (const it of items) {
    let x = it.amt
    const sameQ = it.dir > 0 ? posQ : negQ
    const oppQ = it.dir > 0 ? negQ : posQ
    while (x > 0 && oppQ.length > 0) {
      const head = oppQ[0]
      const used = Math.min(x, head.remaining)
      head.remaining -= used
      x -= used
      if (head.isEntry) bump(head.id, used)
      if (it.kind === 'entry') bump(it.id, used)
      if (head.remaining === 0) oppQ.shift()
    }
    if (x > 0) sameQ.push({ id: it.id, remaining: x, isEntry: it.kind === 'entry' })
  }

  const entryViews: TabEntryView[] = entries
    .map((e) => {
      const debt = e.paidBy === 'you' ? e.partnerShare : e.yourShare
      const cleared = Math.min(debt, clearedById.get(e.id) ?? 0)
      return { ...e, clearedAmount: cleared, outstanding: debt - cleared }
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)

  return {
    net,
    owedToYou: Math.max(0, net),
    owedByYou: Math.max(0, -net),
    partnerName: settings.partnerName,
    entries: entryViews,
    settlements: [...settlements].sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt,
    ),
  }
}

export function useTabSummary(): TabSummary | undefined {
  return useLiveQuery(() => computeTabSummary(), [])
}

/* ------------------------------- cash view ------------------------------- */

/**
 * One line of what actually moved through your account, as opposed to what you
 * consumed. A shared bill you paid appears once at its full amount instead of
 * as your half; one they paid does not appear at all, because no money of yours
 * left; and settlements show up, because handing over cash is a real movement
 * even though nothing was bought.
 */
export interface CashRow {
  id: string
  date: DateStr
  label: string
  categoryId: string | null
  /** + money out of your account, − money in */
  amount: number
  kind: 'expense' | 'shared' | 'settlement'
  /** on a shared row, how much of it was actually yours to bear */
  yourShare?: number
  /** on a shared row, the tab entry to open when tapped */
  tabEntryId?: string
}

export function useMonthCash(monthKey: MonthKey): CashRow[] | undefined {
  return useLiveQuery(async () => {
    const [expenses, tabEntries, settlements, settings] = await Promise.all([
      db.expenses.where('spentOn').startsWith(monthKey).toArray(),
      db.tabEntries.where('date').startsWith(monthKey).toArray(),
      db.tabSettlements.where('date').startsWith(monthKey).toArray(),
      getSettings(),
    ])
    const partner = settings.partnerName.trim() || 'Partner'

    const rows: CashRow[] = [
      // everything you paid for on your own
      ...expenses
        .filter((e) => !e.tabEntryId)
        .map((e) => ({
          id: e.id,
          date: e.spentOn,
          label: e.note || 'Expense',
          categoryId: e.categoryId,
          amount: e.amount,
          kind: 'expense' as const,
        })),
      // shared bills, at the amount that actually left your account
      ...tabEntries
        .filter((t) => t.paidBy === 'you')
        .map((t) => ({
          id: t.id,
          date: t.date,
          label: t.note || 'Shared expense',
          categoryId: t.categoryId,
          amount: t.total,
          kind: 'shared' as const,
          yourShare: t.yourShare,
          tabEntryId: t.id,
        })),
      // money handed over or received to square the tab (writing a debt off
      // moves none, so it belongs nowhere in this list)
      ...settlements.filter(settlementMovesMoney).map((x) => ({
        id: x.id,
        date: x.date,
        label: x.by === 'you' ? `Paid ${partner}` : `${partner} paid you`,
        categoryId: null,
        amount: x.by === 'you' ? x.amount : -x.amount,
        kind: 'settlement' as const,
      })),
    ]

    return rows.sort((a, b) => b.date.localeCompare(a.date) || a.label.localeCompare(b.label))
  }, [monthKey])
}

/* -------------------------------- savings -------------------------------- */

export function useSavings(): SavingsEntry[] | undefined {
  return useLiveQuery(async () => {
    const all = await db.savings.toArray()
    return all.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
  }, [])
}

export function useSavingsTotal(): number | undefined {
  return useLiveQuery(async () => savingsTotal(await db.savings.toArray()), [])
}

/* ------------------------------ cash in hand ----------------------------- */

export interface CashSummary {
  /** what is in your pocket right now */
  total: number
  /** net taken out of the account as cash */
  moved: number
  /** signed total of corrections to the count */
  corrections: number
  /** paid in cash, all time */
  spent: number
  /** paid in cash this month */
  spentThisMonth: number
  /** whether the pocket has been used at all, so the app can stay out of the way */
  active: boolean
}

export function useCashSummary(): CashSummary | undefined {
  return useLiveQuery(async () => {
    const [entries, expenses, tabEntries] = await Promise.all([
      db.cash.toArray(),
      db.expenses.toArray(),
      db.tabEntries.toArray(),
    ])
    const month = currentMonthKey()
    const thisMonth = cashPaid(
      expenses.filter((e) => monthKeyOf(e.spentOn) === month),
      tabEntries.filter((t) => monthKeyOf(t.date) === month),
    )
    return {
      total: cashTotal(entries, expenses, tabEntries),
      moved: entries.reduce(
        (n, e) => (e.kind === 'in' ? n + e.amount : e.kind === 'out' ? n - e.amount : n),
        0,
      ),
      corrections: entries
        .filter((e) => e.kind === 'adjust')
        .reduce((n, e) => n + e.amount, 0),
      spent: cashPaid(expenses, tabEntries),
      spentThisMonth: thisMonth,
      active: entries.length > 0,
    }
  }, [])
}

/** Has the cash pocket ever been used? Gates the toggle on the expense sheet. */
export function useCashActive(): boolean | undefined {
  return useLiveQuery(async () => (await db.cash.count()) > 0, [])
}

/**
 * One line of the cash page: movements between account and pocket, and the
 * payments made with the cash, in one list — which is the only place the two
 * halves of the pocket can be read together.
 */
export interface WalletRow {
  id: string
  date: DateStr
  kind: CashEntry['kind'] | 'spent'
  /** + into your pocket, − out of it */
  amount: number
  label: string
  note: string
  /** a spent row opens the expense it came from */
  expenseId?: string
  tabEntryId?: string
}

export function useWalletRows(): WalletRow[] | undefined {
  return useLiveQuery(async () => {
    const [entries, expenses, tabEntries, settings] = await Promise.all([
      db.cash.toArray(),
      db.expenses.toArray(),
      db.tabEntries.toArray(),
      getSettings(),
    ])
    const partner = settings.partnerName.trim() || 'Partner'

    const rows: WalletRow[] = [
      ...entries.map((e) => ({
        id: e.id,
        date: e.date,
        kind: e.kind,
        amount: e.kind === 'out' ? -e.amount : e.amount,
        label:
          e.kind === 'in'
            ? 'Taken out of the account'
            : e.kind === 'out'
              ? 'Paid back into the account'
              : e.amount >= 0
                ? 'Correction — found'
                : 'Correction — missing',
        note: e.note,
      })),
      ...expenses
        .filter((e) => e.paidWithCash && !e.tabEntryId)
        .map((e) => ({
          id: e.id,
          date: e.spentOn,
          kind: 'spent' as const,
          amount: -e.amount,
          label: e.note || 'Paid in cash',
          note: '',
          expenseId: e.id,
        })),
      ...tabEntries
        .filter((t) => t.paidWithCash && t.paidBy === 'you')
        .map((t) => ({
          id: t.id,
          date: t.date,
          kind: 'spent' as const,
          amount: -t.total,
          label: t.note || 'Paid in cash',
          note: `split with ${partner}`,
          tabEntryId: t.id,
        })),
    ]

    return rows.sort((a, b) => b.date.localeCompare(a.date) || a.label.localeCompare(b.label))
  }, [])
}

/* ------------------------------ import inbox ----------------------------- */

export interface InboxView {
  /** waiting to be told what they were, newest first */
  pending: InboxEntry[]
  /** lately decided, for undoing a mistake */
  recent: InboxEntry[]
  /** what was learned, by merchant key */
  rules: Map<string, MerchantRule>
  /** how many waiting lines a learned rule already covers */
  suggested: number
}

export function useInbox(): InboxView | undefined {
  return useLiveQuery(async () => {
    const [entries, rules] = await Promise.all([
      db.inbox.toArray(),
      db.merchantRules.toArray(),
    ])
    const byKey = new Map(rules.map((r) => [r.id, r]))
    const pending = entries
      .filter((e) => e.status === 'pending')
      .sort((a, b) => b.date.localeCompare(a.date) || a.description.localeCompare(b.description))
    const recent = entries
      .filter((e) => e.status !== 'pending')
      .sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))
      .slice(0, 12)
    return {
      pending,
      recent,
      rules: byKey,
      suggested: pending.filter((e) => byKey.has(e.merchantKey)).length,
    }
  }, [])
}

/** Just the count, for the nudge on the dashboard. */
export function useInboxPending(): number | undefined {
  return useLiveQuery(() => db.inbox.where('status').equals('pending').count(), [])
}

export function useMerchantRules(): MerchantRule[] | undefined {
  return useLiveQuery(async () => {
    const all = await db.merchantRules.toArray()
    return all.sort((a, b) => b.uses - a.uses || a.label.localeCompare(b.label))
  }, [])
}

/* ----------------------------- installments ----------------------------- */

async function planViews(): Promise<PlanView[]> {
  const [plans, payments] = await Promise.all([
    db.plans.toArray(),
    db.planPayments.toArray(),
  ])
  return plans
    .map((p) => buildPlanView(p, payments))
    .sort((a, b) => {
      // unfinished first, then whichever is due soonest
      if (a.isComplete !== b.isComplete) return a.isComplete ? 1 : -1
      const ad = a.nextDue?.dueOn ?? '9999-99-99'
      const bd = b.nextDue?.dueOn ?? '9999-99-99'
      return ad.localeCompare(bd) || a.plan.createdAt - b.plan.createdAt
    })
}

export function usePlans(): PlanView[] | undefined {
  return useLiveQuery(() => planViews(), [])
}

export function usePlan(id: string | null): PlanView | undefined | null {
  return useLiveQuery(async () => {
    if (!id) return null
    const plan = await db.plans.get(id)
    if (!plan) return null
    return buildPlanView(plan, await db.planPayments.where('planId').equals(id).toArray())
  }, [id])
}

export interface PlansSummary {
  /** plans still being paid off */
  count: number
  /** whether any plan exists at all, finished ones included */
  anyPlans: boolean
  /** what is still owed across the unfinished plans */
  remaining: number
  /**
   * Paid / total / progress span **every** plan, finished ones included. Over
   * only the unfinished ones the ring would fall backwards the moment you
   * cleared one: paying a plan's last installment drops it out of the set and
   * leaves the untouched plans behind. Counting finished plans keeps the ring
   * moving one way — forward, as you pay.
   */
  paid: number
  total: number
  progress: number
  overdueCount: number
  overdueAmount: number
  /** the soonest unpaid installment across every plan */
  next: { planId: string; name: string; dueOn: string; amount: number } | null
}

/** Totals for the dashboard nudge. */
export function usePlansSummary(): PlansSummary | undefined {
  return useLiveQuery(async () => {
    const all = await planViews()
    const views = all.filter((v) => !v.isComplete)
    // open plans have nothing due, so they never drive the nudge — they still
    // count toward what is left to pay overall
    const soonest = views
      .filter((v) => v.kind === 'fixed' && v.nextDue)
      .sort((a, b) => a.nextDue!.dueOn.localeCompare(b.nextDue!.dueOn))[0]
    const paid = all.reduce((n, v) => n + Math.min(v.paid, v.plan.total), 0)
    const total = all.reduce((n, v) => n + v.plan.total, 0)
    return {
      count: views.length,
      anyPlans: all.length > 0,
      paid,
      total,
      progress: total > 0 ? Math.min(1, paid / total) : 0,
      remaining: views.reduce((n, v) => n + v.remaining, 0),
      overdueCount: views.reduce((n, v) => n + v.overdueCount, 0),
      overdueAmount: views.reduce((n, v) => n + v.overdueAmount, 0),
      next: soonest
        ? {
            planId: soonest.plan.id,
            name: soonest.plan.name,
            dueOn: soonest.nextDue!.dueOn,
            amount: soonest.nextDue!.amount - soonest.nextDue!.paid,
          }
        : null,
    }
  }, [])
}

/**
 * Debt that hasn't happened yet: their share of everything still unpaid on the
 * plans you split with them. It only lands on the tab as each installment is
 * actually paid, so this is the "and then they'll owe" figure, kept apart from
 * what is really owed today.
 *
 * It assumes you keep paying those installments, which is the normal case for
 * your own plans — a payment they make instead flips that one when it's
 * recorded.
 */
export interface PlannedTab {
  /** their share of what is left to pay on split plans */
  amount: number
  /** how many plans contribute to it */
  planCount: number
}

export function usePlannedTab(): PlannedTab | undefined {
  return useLiveQuery(async () => {
    const [plans, payments] = await Promise.all([
      db.plans.toArray(),
      db.planPayments.toArray(),
    ])
    let amount = 0
    let planCount = 0
    for (const plan of plans) {
      const pct = planSplitPct(plan)
      if (pct == null) continue
      const { remaining } = buildPlanView(plan, payments)
      if (remaining <= 0) continue
      const theirs = splitShareOf(remaining, 100 - pct) ?? 0
      if (theirs <= 0) continue
      amount += theirs
      planCount++
    }
    return { amount, planCount }
  }, [])
}

/* ---------------------------- shared-tab sync ---------------------------- */

export function useSyncState(): SyncState | undefined {
  return useLiveQuery(() => db.syncState.get('sync'), [])
}

export function useSyncStatus(): SyncStatus {
  const state = useSyncState()
  const [syncing, setSyncing] = useState(false)
  useEffect(() => onSyncActivity(setSyncing), [])
  return statusOf(state, syncing)
}

/** whether the shared-tab feature has been used / set up at all */
export function useTabActive(): boolean | undefined {
  return useLiveQuery(async () => {
    const s = await getSettings()
    if (s.partnerName.trim()) return true
    const [entries, settlements] = await Promise.all([
      db.tabEntries.count(),
      db.tabSettlements.count(),
    ])
    return entries > 0 || settlements > 0
  }, [])
}

/* ---------------------------- month aggregates -------------------------- */

export interface CategorySpend {
  category: Category | null
  categoryId: string | null
  spent: number
  budget: number | null
  share: number // 0..1 of month total
}

export interface MonthSummary {
  monthKey: MonthKey
  spent: number
  income: number
  overallBudget: number | null
  /** budget - spent (or income - spent when no budget); can be negative */
  leftToSpend: number | null
  byCategory: CategorySpend[]
  expenseCount: number
  perDay: number
}

export function incomeForMonth(all: Income[], monthKey: MonthKey): number {
  return all.reduce((sum, i) => {
    const k = monthKeyOf(i.receivedOn)
    if (i.recurringMonthly ? k <= monthKey : k === monthKey) return sum + i.amount
    return sum
  }, 0)
}

async function computeMonthSummary(monthKey: MonthKey): Promise<MonthSummary> {
  const [expenses, categories, incomeRows, settings] = await Promise.all([
    db.expenses.where('spentOn').startsWith(monthKey).toArray(),
    db.categories.toArray(),
    db.income.toArray(),
    getSettings(),
  ])
  const catById = new Map(categories.map((c) => [c.id, c]))

  const spent = sum(expenses.map((e) => e.amount))
  const income = incomeForMonth(incomeRows, monthKey)

  const spendByCat = new Map<string | null, number>()
  for (const e of expenses) {
    spendByCat.set(e.categoryId, (spendByCat.get(e.categoryId) ?? 0) + e.amount)
  }

  const byCategory: CategorySpend[] = [...spendByCat.entries()]
    .map(([categoryId, amt]) => {
      const category = categoryId ? (catById.get(categoryId) ?? null) : null
      return {
        category,
        categoryId,
        spent: amt,
        budget: category?.monthlyBudget ?? null,
        share: spent > 0 ? amt / spent : 0,
      }
    })
    .sort((a, b) => b.spent - a.spent)

  const overallBudget = settings.overallMonthlyBudget
  const leftToSpend =
    overallBudget != null ? overallBudget - spent : income > 0 ? income - spent : null

  return {
    monthKey,
    spent,
    income,
    overallBudget,
    leftToSpend,
    byCategory,
    expenseCount: expenses.length,
    perDay: spent / Math.max(1, elapsedDaysInMonth(monthKey)),
  }
}

export function useMonthSummary(monthKey: MonthKey): MonthSummary | undefined {
  return useLiveQuery(() => computeMonthSummary(monthKey), [monthKey])
}

export interface DashboardSummary extends MonthSummary {
  /** net tab money moved this month: + = you paid out, − = partner paid you */
  settlementNet: number
  /** net moved into savings this month: + = put aside, − = taken back out */
  savedNet: number
  /** balance carried in from every earlier month (+ left over, − overdrawn) */
  carryIn: number
  /** carryIn + this month's income — the money actually available this month */
  available: number
  /**
   * Whether `carryIn` was accumulated from earlier recorded months, as opposed
   * to being purely the starting balance set for this month.
   */
  carriedFromMonths: boolean
  /**
   * The running balance: what's left after this month's spending. Unlike
   * `leftToSpend` on a plain month this never resets in January — or on the 1st.
   */
  balance: number | null
}

/**
 * Cash in/out for a set of rows, in the dashboard's "mirrors the bank" sense:
 * a shared bill costs you the whole amount when you pay it, nothing when they
 * do, and settlements move real money either way. Shared by the month figures
 * and the carried balance so the two can never drift apart.
 */
function cashOut(expenses: Expense[], tab: TabEntry[], settled: TabSettlement[]): number {
  return (
    sum(expenses.map((e) => e.amount)) +
    sum(tab.filter((t) => t.paidBy === 'you').map((t) => t.partnerShare)) -
    sum(tab.filter((t) => t.paidBy === 'partner').map((t) => t.yourShare)) +
    sum(settled.filter((s) => settlementMovesMoney(s) && s.by === 'you').map((s) => s.amount)) -
    sum(settled.filter((s) => settlementMovesMoney(s) && s.by === 'partner').map((s) => s.amount))
  )
}

/**
 * Income counted across a span of months, inclusive. A one-off counts in its own
 * month; a monthly one counts once for every month it has been running.
 */
export function incomeBetween(all: Income[], fromKey: MonthKey, toKey: MonthKey): number {
  if (fromKey > toKey) return 0
  return all.reduce((total, i) => {
    const start = monthKeyOf(i.receivedOn)
    if (!i.recurringMonthly) return start >= fromKey && start <= toKey ? total + i.amount : total
    const first = start > fromKey ? start : fromKey
    if (first > toKey) return total
    return total + i.amount * (monthsBetween(first, toKey) + 1)
  }, 0)
}

/**
 * The dashboard's **cash view** of a month: like `computeMonthSummary` but every
 * figure reflects money actually in/out of your account, so it mirrors the bank.
 * Shared expenses count at the full amount you paid; the fronted / owed portion
 * lives on the tab instead. History/Insights/Budgets keep using the consumption
 * view above.
 */
async function computeDashboard(monthKey: MonthKey): Promise<DashboardSummary> {
  const [allExpenses, allTab, allSettled, categories, incomeRows, settings, savingsRows] =
    await Promise.all([
      db.expenses.toArray(),
      db.tabEntries.toArray(),
      db.tabSettlements.toArray(),
      db.categories.toArray(),
      db.income.toArray(),
      getSettings(),
      db.savings.toArray(),
    ])
  const catById = new Map(categories.map((c) => [c.id, c]))

  const inMonth = <T>(rows: T[], date: (r: T) => string, key: MonthKey) =>
    rows.filter((r) => monthKeyOf(date(r)) === key)
  const upTo = <T>(rows: T[], date: (r: T) => string, from: MonthKey, to: MonthKey) =>
    rows.filter((r) => {
      const k = monthKeyOf(date(r))
      return k >= from && k <= to
    })

  const expenses = inMonth(allExpenses, (e) => e.spentOn, monthKey)
  const tabEntries = inMonth(allTab, (t) => t.date, monthKey)
  const settlements = inMonth(allSettled, (s) => s.date, monthKey)

  const moved = settlements.filter(settlementMovesMoney)
  const settledOut = sum(moved.filter((s) => s.by === 'you').map((s) => s.amount))
  const settledIn = sum(moved.filter((s) => s.by === 'partner').map((s) => s.amount))
  // money put aside has left the current account just as surely as money spent,
  // so it belongs in the cash view; interest and hand corrections do not, and
  // savingsMovedIn leaves them out
  const savedThisMonth = savingsMovedIn(savingsRows, monthKey)
  const cashSpent = cashOut(expenses, tabEntries, settlements) + savedThisMonth

  const catCash = new Map<string | null, number>()
  const add = (k: string | null, v: number) => catCash.set(k, (catCash.get(k) ?? 0) + v)
  for (const e of expenses) add(e.categoryId, e.amount)
  for (const t of tabEntries) {
    if (t.paidBy === 'you') add(t.categoryId, t.partnerShare)
    else add(t.categoryId, -t.yourShare)
  }

  const byCategory: CategorySpend[] = [...catCash.entries()]
    .map(([categoryId, amt]) => {
      const category = categoryId ? (catById.get(categoryId) ?? null) : null
      return {
        category,
        categoryId,
        spent: Math.max(0, amt),
        budget: category?.monthlyBudget ?? null,
        share: 0,
      }
    })
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent)
  const catTotal = sum(byCategory.map((c) => c.spent))
  for (const c of byCategory) c.share = catTotal > 0 ? c.spent / catTotal : 0

  const income = incomeForMonth(incomeRows, monthKey)
  const overallBudget = settings.overallMonthlyBudget

  // ---- the running balance ------------------------------------------------
  // Months are not islands: whatever was left over — or overdrawn — at the end
  // of one month is the opening figure of the next. Count from the anchor (the
  // month the starting balance describes), defaulting to the earliest month
  // that has any data at all.
  const earliest = [
    ...allExpenses.map((e) => monthKeyOf(e.spentOn)),
    ...incomeRows.map((i) => monthKeyOf(i.receivedOn)),
    ...allTab.map((t) => monthKeyOf(t.date)),
  ].reduce<MonthKey | null>((min, k) => (min === null || k < min ? k : min), null)

  const anchor = settings.balanceAnchor ?? earliest ?? monthKey
  const prev = shiftMonth(monthKey, -1)

  const carriedFromMonths = anchor <= prev
  let carryIn = settings.startingBalance
  if (carriedFromMonths) {
    carryIn +=
      incomeBetween(incomeRows, anchor, prev) -
      cashOut(
        upTo(allExpenses, (e) => e.spentOn, anchor, prev),
        upTo(allTab, (t) => t.date, anchor, prev),
        upTo(allSettled, (s) => s.date, anchor, prev),
      ) -
      upTo(savingsRows, (r) => r.date, anchor, prev).reduce(
        (n, r) => (r.kind === 'in' ? n + r.amount : r.kind === 'out' ? n - r.amount : n),
        0,
      )
  }

  const available = carryIn + income
  // With nothing coming in there is no balance to speak of — fall back to the
  // plain monthly budget so the card still says something useful.
  const hasMoneyIn = settings.startingBalance !== 0 || incomeRows.length > 0
  const balance = hasMoneyIn
    ? available - cashSpent
    : overallBudget != null
      ? overallBudget - cashSpent
      : null

  return {
    monthKey,
    spent: cashSpent,
    income,
    overallBudget,
    leftToSpend: balance,
    carryIn,
    available,
    carriedFromMonths,
    balance,
    byCategory,
    expenseCount: expenses.length,
    perDay: Math.max(0, cashSpent) / Math.max(1, elapsedDaysInMonth(monthKey)),
    settlementNet: settledOut - settledIn,
    savedNet: savedThisMonth,
  }
}

export function useDashboard(monthKey: MonthKey): DashboardSummary | undefined {
  return useLiveQuery(() => computeDashboard(monthKey), [monthKey])
}

export function useMonthExpenses(monthKey: MonthKey): Expense[] | undefined {
  return useLiveQuery(async () => {
    const rows = await db.expenses.where('spentOn').startsWith(monthKey).toArray()
    return rows.sort(
      (a, b) => b.spentOn.localeCompare(a.spentOn) || b.createdAt - a.createdAt,
    )
  }, [monthKey])
}

export function useMonthIncome(monthKey: MonthKey): Income[] | undefined {
  return useLiveQuery(async () => {
    const all = await db.income.toArray()
    return all
      .filter((i) =>
        i.recurringMonthly
          ? monthKeyOf(i.receivedOn) <= monthKey
          : monthKeyOf(i.receivedOn) === monthKey,
      )
      .sort((a, b) => b.receivedOn.localeCompare(a.receivedOn))
  }, [monthKey])
}

/* ----------------------------- year aggregates ------------------------- */

export interface YearSummary {
  yearKey: YearKey
  total: number
  income: number
  monthly: { monthKey: MonthKey; spent: number }[]
  byCategory: { category: Category | null; spent: number; share: number }[]
  activeMonths: number
  average: number
}

async function computeYearSummary(yearKey: YearKey): Promise<YearSummary> {
  const [expenses, categories, incomeRows] = await Promise.all([
    db.expenses.where('spentOn').startsWith(yearKey).toArray(),
    db.categories.toArray(),
    db.income.toArray(),
  ])
  const catById = new Map(categories.map((c) => [c.id, c]))
  const months = monthsOfYear(yearKey)

  const monthly = months.map((monthKey) => ({
    monthKey,
    spent: sum(expenses.filter((e) => monthKeyOf(e.spentOn) === monthKey).map((e) => e.amount)),
  }))
  const total = sum(monthly.map((m) => m.spent))
  const income = sum(months.map((m) => incomeForMonth(incomeRows, m)))

  const byCatMap = new Map<string | null, number>()
  for (const e of expenses) byCatMap.set(e.categoryId, (byCatMap.get(e.categoryId) ?? 0) + e.amount)
  const byCategory = [...byCatMap.entries()]
    .map(([id, amt]) => ({
      category: id ? (catById.get(id) ?? null) : null,
      spent: amt,
      share: total > 0 ? amt / total : 0,
    }))
    .sort((a, b) => b.spent - a.spent)

  const nowMonth = currentMonthKey()
  const activeMonths = monthly.filter(
    (m) => m.spent > 0 || (m.monthKey <= nowMonth && m.monthKey.startsWith(yearKey)),
  ).length

  return {
    yearKey,
    total,
    income,
    monthly,
    byCategory,
    activeMonths: Math.max(1, activeMonths),
    average: total / Math.max(1, activeMonths),
  }
}

export function useYearSummary(yearKey: YearKey): YearSummary | undefined {
  return useLiveQuery(() => computeYearSummary(yearKey), [yearKey])
}

/* ------------------------------- insights ------------------------------ */

export interface Insights {
  monthKey: MonthKey
  spent: number
  prevSpent: number
  deltaPct: number | null
  income: number
  incomeUsedPct: number | null
  topCategories: { category: Category | null; spent: number }[]
  biggest: Expense | null
  perDay: number
  savedSoFar: number | null
}

async function computeInsights(monthKey: MonthKey): Promise<Insights> {
  const prevKey = shiftMonth(monthKey, -1)
  const [cur, prev] = await Promise.all([
    computeMonthSummary(monthKey),
    computeMonthSummary(prevKey),
  ])
  const expenses = await db.expenses.where('spentOn').startsWith(monthKey).toArray()
  const biggest = expenses.sort((a, b) => b.amount - a.amount)[0] ?? null

  const deltaPct = prev.spent > 0 ? ((cur.spent - prev.spent) / prev.spent) * 100 : null

  return {
    monthKey,
    spent: cur.spent,
    prevSpent: prev.spent,
    deltaPct,
    income: cur.income,
    incomeUsedPct: cur.income > 0 ? (cur.spent / cur.income) * 100 : null,
    topCategories: cur.byCategory.slice(0, 3).map((c) => ({ category: c.category, spent: c.spent })),
    biggest,
    perDay: cur.perDay,
    savedSoFar: cur.income > 0 ? cur.income - cur.spent : null,
  }
}

export function useInsights(monthKey: MonthKey): Insights | undefined {
  return useLiveQuery(() => computeInsights(monthKey), [monthKey])
}

/* -------------------------------- utils -------------------------------- */

function sum(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0)
}
