import { newId } from '@/lib/id'
import type { DateStr, MonthKey } from '@/lib/dates'
import { monthKeyOf } from '@/lib/dates'
import { db } from './db'
import type { SavingsEntry } from './types'

/** What the pot holds: everything put in, less what came out, plus corrections. */
export function savingsTotal(entries: SavingsEntry[]): number {
  return entries.reduce((n, e) => {
    if (e.kind === 'in') return n + e.amount
    if (e.kind === 'out') return n - e.amount
    return n + e.amount // an adjustment is already signed
  }, 0)
}

/**
 * Money that moved between your account and savings in a month, as cash out:
 * positive when you put more in than you took back.
 *
 * Adjustments are left out on purpose. Interest doesn't come from your current
 * account, and correcting the number by hand isn't a movement at all — counting
 * either would quietly change your balance.
 */
export function savingsMovedIn(entries: SavingsEntry[], monthKey: MonthKey): number {
  return entries.reduce((n, e) => {
    if (monthKeyOf(e.date) !== monthKey) return n
    if (e.kind === 'in') return n + e.amount
    if (e.kind === 'out') return n - e.amount
    return n
  }, 0)
}

export interface SavingsInput {
  amount: number
  date: DateStr
  note: string
}

/** Put money in, or take it back out. Either way your balance moves with it. */
export async function addSavingsMovement(
  kind: 'in' | 'out',
  input: SavingsInput,
): Promise<string> {
  const id = newId()
  await db.savings.add({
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
 * Set the pot to what it actually says, recording only the difference. Used for
 * interest, or any correction — your balance is untouched, which is the whole
 * point: €100 that grew to €105 means €5 appeared in savings, not €5 that left
 * your current account.
 */
export async function setSavingsTotal(
  target: number,
  input: { date: DateStr; note: string },
): Promise<string | null> {
  const entries = await db.savings.toArray()
  const delta = Math.round(target) - savingsTotal(entries)
  if (delta === 0) return null

  const id = newId()
  await db.savings.add({
    id,
    kind: 'adjust',
    amount: delta,
    date: input.date,
    note: input.note.trim(),
    createdAt: Date.now(),
  })
  return id
}

export async function deleteSavingsEntry(id: string): Promise<void> {
  await db.savings.delete(id)
}
