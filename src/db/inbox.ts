import type { DateStr } from '@/lib/dates'
import type { FeedParse, FeedRow } from '@/lib/parseFeed'
import { addCashMovement } from './cash'
import { db } from './db'
import {
  addExpense,
  addSharedExpense,
  deleteExpense,
  deleteSharedExpense,
} from './repo'
import type { InboxEntry, MerchantRule } from './types'

// ------------------------------------------------------------------------- //
// The import inbox: payments read out of a file, waiting to be told what they
// were, plus the memory of what you chose last time for each shop.
// ------------------------------------------------------------------------- //

/* ------------------------------ the shop key ----------------------------- */

const NOISE = [
  'kartenzahlung',
  'kartenzahl',
  'girocard',
  'debitkarte',
  'kreditkarte',
  'maestro',
  'applepay',
  'apple pay',
  'googlepay',
  'google pay',
  'contactless',
  'kontaktlos',
  'lastschrift',
  'folgelastschrift',
  'basislastschrift',
  'einzugsermachtigung',
  'dauerauftrag',
  'uberweisung',
  'gutschrift',
  'sepa elv',
  'sepa',
  'elv',
  'nr',
  'tan',
  'ref',
  'referenz',
  'mandat',
  'glaubiger id',
  'end to end',
  'verwendungszweck',
  'buchungstext',
  'umsatz',
  'terminal',
  'uhr',
]

/**
 * Boil a statement line down to the shop, so the same shop lands on the same
 * key every time: "REWE SAGT DANKE. 123456//BERLIN/DE 08.12.2026 um 14:33
 * Kartenzahlung" and the shortcut's plain "REWE" both start with `rewe`.
 *
 * It only has to be *stable*, not pretty — it is never shown.
 */
export function merchantKey(description: string): string {
  let s = (description ?? '').toLowerCase()
  s = s
    .replace(/[äàáâ]/g, 'a')
    .replace(/[öòóô]/g, 'o')
    .replace(/[üùúû]/g, 'u')
    .replace(/[éèêë]/g, 'e')
    .replace(/ß/g, 'ss')
  s = s.split('//')[0]
  // dates, times and card masks carry no identity
  s = s
    .replace(/\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/g, ' ')
    .replace(/\d{4}-\d{2}-\d{2}/g, ' ')
    .replace(/\d{1,2}:\d{2}(:\d{2})?/g, ' ')
    .replace(/x{2,}\d*/g, ' ')
  s = s.replace(/[^a-z0-9]+/g, ' ')
  for (const word of NOISE) {
    s = s.replace(new RegExp(`\\b${word.replace(/ /g, '\\s+')}\\b`, 'g'), ' ')
  }
  s = s.replace(/\s+/g, ' ').trim()

  // Receipt, terminal and reference codes change with every payment, so a key
  // built from them would never match twice: "SPOTIFY P39FK2" this month and
  // "SPOTIFY K81QX4" next. Drop anything that looks like a code — a long run of
  // digits, or a word mixing letters and digits — and keep the words.
  const words = s
    .split(' ')
    .filter(Boolean)
    .filter((w) => {
      if (/^\d+$/.test(w)) return w.length < 3
      return !/\d/.test(w)
    })
    .slice(0, 3)
  const key = words.join(' ').slice(0, 40).trim()
  if (key) return key
  // nothing recognisable left — fall back to the raw text so two different
  // lines can never collapse onto the same empty key
  return (description ?? '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 40) || 'payment'
}

/** The description, tidied for reading — the default note on the expense. */
export function prettyLabel(description: string): string {
  let s = (description ?? '').split('//')[0]
  s = s
    .replace(/\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/g, ' ')
    .replace(/\d{1,2}:\d{2}(:\d{2})?/g, ' ')
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:·\-\s]+$/, '')
  return (s || (description ?? '').trim() || 'Payment').slice(0, 60)
}

/* ------------------------------ fingerprints ----------------------------- */

/** Everything but which repeat it is. */
function baseKey(row: Pick<FeedRow, 'date' | 'amount'>, key: string): string {
  return `${row.date}|${row.amount}|${key}`
}

export function entryId(base: string, nth: number): string {
  return `${base}|${nth}`
}

/* -------------------------------- staging -------------------------------- */

export interface StageResult {
  added: number
  alreadyKnown: number
  skippedIncoming: number
  skippedUnreadable: number
}

/**
 * Put a parsed file into the inbox, adding only what isn't there already.
 *
 * Lines are counted per fingerprint rather than matched one by one: if the file
 * has two identical payments on the same day and the inbox knows about one,
 * exactly one is added. Re-importing the same file therefore adds nothing,
 * while a file that has grown brings in only the new lines — which is what
 * makes "export the whole month again" the normal way to use this.
 */
export async function stageFeed(
  parse: FeedParse,
  source: 'wallet' | 'bank',
): Promise<StageResult> {
  const now = Date.now()
  let added = 0

  await db.transaction('rw', db.inbox, async () => {
    const existing = await db.inbox.toArray()
    const have = new Map<string, number>()
    for (const e of existing) {
      const at = e.id.lastIndexOf('|')
      const base = at > 0 ? e.id.slice(0, at) : e.id
      have.set(base, (have.get(base) ?? 0) + 1)
    }

    const incoming = new Map<string, { row: FeedRow; key: string }[]>()
    for (const row of parse.rows) {
      const key = merchantKey(row.description)
      const base = baseKey(row, key)
      const list = incoming.get(base)
      if (list) list.push({ row, key })
      else incoming.set(base, [{ row, key }])
    }

    const fresh: InboxEntry[] = []
    for (const [base, list] of incoming) {
      const already = have.get(base) ?? 0
      for (let n = already; n < list.length; n++) {
        const { row, key } = list[n]
        fresh.push({
          id: entryId(base, n),
          date: row.date,
          amount: row.amount,
          description: row.description,
          merchantKey: key,
          source,
          status: 'pending',
          expenseId: null,
          tabEntryId: null,
          cashEntryId: null,
          importedAt: now,
          decidedAt: null,
        })
      }
    }

    if (fresh.length > 0) await db.inbox.bulkAdd(fresh)
    added = fresh.length
  })

  return {
    added,
    alreadyKnown: parse.rows.length - added,
    skippedIncoming: parse.skippedIncoming,
    skippedUnreadable: parse.skippedUnreadable,
  }
}

/* ------------------------------- decisions ------------------------------- */

export interface Decision {
  /** spending, or cash taken out of the account into your pocket */
  kind: 'expense' | 'cash'
  categoryId: string | null
  note: string
  date: DateStr
  amount: number
  /** split with your partner (you paid) */
  split: boolean
  /** your share in cents when split */
  yourShare: number
  /** remember this choice for the next payment from the same shop */
  remember: boolean
}

export function shareFromPct(amount: number, pct: number): number {
  return Math.max(0, Math.min(amount, Math.round((amount * pct) / 100)))
}

export function pctFromShare(amount: number, yourShare: number): number {
  if (amount <= 0) return 50
  return Math.max(0, Math.min(100, Math.round((yourShare / amount) * 100)))
}

/** Build the decision a learned rule implies, for one-tap accepting. */
export function decisionFromRule(entry: InboxEntry, rule: MerchantRule): Decision {
  const split = rule.kind === 'expense' && rule.splitYourPct != null
  return {
    kind: rule.kind,
    categoryId: rule.kind === 'cash' ? null : rule.categoryId,
    note: prettyLabel(entry.description),
    date: entry.date,
    amount: entry.amount,
    split,
    yourShare: split ? shareFromPct(entry.amount, rule.splitYourPct ?? 50) : entry.amount,
    remember: true,
  }
}

async function rememberRule(entry: InboxEntry, d: Decision): Promise<void> {
  const existing = await db.merchantRules.get(entry.merchantKey)
  await db.merchantRules.put({
    id: entry.merchantKey,
    label: prettyLabel(entry.description),
    categoryId: d.kind === 'cash' ? null : d.categoryId,
    splitYourPct: d.kind === 'expense' && d.split ? pctFromShare(d.amount, d.yourShare) : null,
    kind: d.kind,
    uses: (existing?.uses ?? 0) + 1,
    updatedAt: Date.now(),
  })
}

/**
 * Turn one inbox line into the real thing. Already-decided lines are left
 * alone, so accepting twice — a double tap, or an "accept all" overlapping a
 * single accept — cannot add the same payment twice.
 */
export async function acceptEntry(id: string, d: Decision): Promise<void> {
  const entry = await db.inbox.get(id)
  if (!entry || entry.status !== 'pending') return

  const amount = Math.max(0, Math.round(d.amount))
  if (amount <= 0) return
  const note = d.note.trim() || prettyLabel(entry.description)

  let expenseId: string | null = null
  let tabEntryId: string | null = null
  let cashEntryId: string | null = null

  if (d.kind === 'cash') {
    cashEntryId = await addCashMovement('in', { amount, date: d.date, note })
  } else if (d.split) {
    const yourShare = Math.max(0, Math.min(amount, Math.round(d.yourShare)))
    tabEntryId = await addSharedExpense({
      total: amount,
      yourShare,
      partnerShare: amount - yourShare,
      paidBy: 'you',
      categoryId: d.categoryId,
      note,
      date: d.date,
    })
  } else {
    expenseId = await addExpense({
      amount,
      categoryId: d.categoryId,
      note,
      spentOn: d.date,
    })
  }

  await db.inbox.update(id, {
    status: 'added',
    expenseId,
    tabEntryId,
    cashEntryId,
    decidedAt: Date.now(),
  })
  if (d.remember) await rememberRule(entry, d)
}

/** Not a payment to track, or one you'd rather not keep. The line is remembered
 * as seen, so it won't come back on the next import. */
export async function ignoreEntry(id: string): Promise<void> {
  await db.inbox.update(id, { status: 'ignored', decidedAt: Date.now() })
}

/** Put a decided line back on the pile, removing whatever it created. */
export async function undoEntry(id: string): Promise<void> {
  const entry = await db.inbox.get(id)
  if (!entry || entry.status === 'pending') return

  if (entry.tabEntryId) await deleteSharedExpense(entry.tabEntryId)
  else if (entry.expenseId) await deleteExpense(entry.expenseId)
  if (entry.cashEntryId) await db.cash.delete(entry.cashEntryId)

  await db.inbox.update(id, {
    status: 'pending',
    expenseId: null,
    tabEntryId: null,
    cashEntryId: null,
    decidedAt: null,
  })
}

/** Accept every waiting line that a learned rule already covers. */
export async function acceptAllSuggested(): Promise<number> {
  const pending = await db.inbox.where('status').equals('pending').toArray()
  const rules = await db.merchantRules.toArray()
  const byKey = new Map(rules.map((r) => [r.id, r]))
  let done = 0
  // one at a time on purpose: each accept writes several tables, and a partial
  // failure should stop rather than half-apply the rest
  for (const entry of pending.sort((a, b) => a.date.localeCompare(b.date))) {
    const rule = byKey.get(entry.merchantKey)
    if (!rule) continue
    await acceptEntry(entry.id, decisionFromRule(entry, rule))
    done++
  }
  return done
}

/** Forget what was learned for a shop (the next line asks again). */
export async function forgetRule(key: string): Promise<void> {
  await db.merchantRules.delete(key)
}
