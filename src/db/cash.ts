import { newId } from '@/lib/id'
import type { DateStr } from '@/lib/dates'
import { db } from './db'
import type { CashEntry, Expense, TabEntry } from './types'

/**
 * Money that left the account as cash and is now in your pocket, net of what
 * you paid back in, plus any correction to the count.
 */
export function cashMoved(entries: CashEntry[]): number {
  return entries.reduce((n, e) => {
    if (e.kind === 'in') return n + e.amount
    if (e.kind === 'out') return n - e.amount
    return n + e.amount // a correction is already signed
  }, 0)
}

/**
 * What has actually been handed over in cash.
 *
 * A shared bill counts at its **total**, because the whole note left your hand
 * however the cost was split afterwards — so its linked "your share" expense is
 * skipped here to avoid counting the same bill twice. A bill your partner paid
 * never touches your pocket at all.
 */
export function cashPaid(expenses: Expense[], tabEntries: TabEntry[]): number {
  const own = expenses
    .filter((e) => e.paidWithCash && !e.tabEntryId)
    .reduce((n, e) => n + e.amount, 0)
  const shared = tabEntries
    .filter((t) => t.paidWithCash && t.paidBy === 'you')
    .reduce((n, t) => n + t.total, 0)
  return own + shared
}

/** What is in your pocket right now. */
export function cashTotal(
  entries: CashEntry[],
  expenses: Expense[],
  tabEntries: TabEntry[],
): number {
  return cashMoved(entries) - cashPaid(expenses, tabEntries)
}

export interface CashInput {
  amount: number
  date: DateStr
  note: string
}

/**
 * Move money between the account and your pocket. Your balance doesn't budge:
 * a withdrawal is the same money in a different place, and it is spending the
 * cash — an expense marked `paidWithCash` — that makes it go away.
 */
export async function addCashMovement(kind: 'in' | 'out', input: CashInput): Promise<string> {
  const id = newId()
  await db.cash.add({
    id,
    kind,
    amount: Math.max(0, Math.round(input.amount)),
    date: input.date,
    note: input.note.trim(),
    createdAt: Date.now(),
  })
  return id
}

/**
 * Set the cash figure to what your wallet actually holds, recording only the
 * difference. For a miscount or a note you'd forgotten about — nothing moved
 * between account and pocket, so no spending is invented and the balance is
 * left exactly where it is.
 */
export async function setCashTotal(
  target: number,
  input: { date: DateStr; note: string },
): Promise<string | null> {
  const [entries, expenses, tabEntries] = await Promise.all([
    db.cash.toArray(),
    db.expenses.toArray(),
    db.tabEntries.toArray(),
  ])
  const delta = Math.round(target) - cashTotal(entries, expenses, tabEntries)
  if (delta === 0) return null

  const id = newId()
  await db.cash.add({
    id,
    kind: 'adjust',
    amount: delta,
    date: input.date,
    note: input.note.trim(),
    createdAt: Date.now(),
  })
  return id
}

export async function deleteCashEntry(id: string): Promise<void> {
  await db.cash.delete(id)
}
