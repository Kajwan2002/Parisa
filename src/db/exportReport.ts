import { fromCents } from '@/lib/money'
import { monthKeyOf, monthLabel, shiftMonth, type MonthKey } from '@/lib/dates'
import { db } from './db'
import { incomeForMonth } from './queries'
import { cashTotal } from './cash'
import { savingsTotal } from './savings'
import { getSettings } from './repo'
import type { Expense } from './types'

export type ExportFormat = 'csv' | 'text'

/**
 * Which spending to count. A shared expense is stored as your share of it, so
 * 'mine' drops those rows entirely and leaves what you paid for on your own.
 */
export type ExportScope = 'all' | 'mine'

/** The sections that can be switched on or off. */
export type ExportPart =
  | 'summary'
  | 'categories'
  | 'transactions'
  | 'income'
  | 'tab'
  | 'plans'
  | 'savings'
  | 'cash'

export interface ExportOptions {
  fromMonth: MonthKey
  toMonth: MonthKey
  format: ExportFormat
  scope: ExportScope
  summary: boolean
  categories: boolean
  transactions: boolean
  income: boolean
  tab: boolean
  plans: boolean
  savings: boolean
  cash: boolean
}

export type ExportParts = Record<ExportPart, boolean>

export const DEFAULT_EXPORT: ExportParts & { format: ExportFormat; scope: ExportScope } = {
  format: 'csv',
  scope: 'all',
  summary: true,
  categories: true,
  transactions: true,
  income: true,
  tab: false,
  plans: false,
  savings: false,
  cash: false,
}

/** Every month key from one to the other, inclusive. */
export function monthsInRange(from: MonthKey, to: MonthKey): MonthKey[] {
  const out: MonthKey[] = []
  let cursor = from
  for (let i = 0; i < 600 && cursor <= to; i++) {
    out.push(cursor)
    cursor = shiftMonth(cursor, 1)
  }
  return out
}

const inRange = (date: string, from: MonthKey, to: MonthKey) => {
  const k = monthKeyOf(date)
  return k >= from && k <= to
}

/* ------------------------------- building -------------------------------- */

interface Section {
  title: string
  /** column headings, omitted for plain label/value blocks */
  head?: string[]
  rows: string[][]
}

function expenseKind(e: Expense): string {
  const parts: string[] = []
  if (e.planPaymentId) parts.push('installment')
  else if (e.tabEntryId) parts.push('split')
  else if (e.recurringId) parts.push('recurring')
  if (e.paidWithCash) parts.push('cash')
  return parts.join(' + ')
}

export interface BuiltReport {
  filename: string
  mime: string
  content: string
  /** how many expense rows it covers, for the confirmation message */
  transactionCount: number
}

export async function buildReport(options: ExportOptions): Promise<BuiltReport> {
  const { fromMonth, toMonth } = options
  const months = monthsInRange(fromMonth, toMonth)

  const [
    expenses,
    categories,
    incomeRows,
    tabEntries,
    settlements,
    plans,
    planPayments,
    savings,
    cashEntries,
    settings,
  ] = await Promise.all([
    db.expenses.toArray(),
    db.categories.toArray(),
    db.income.toArray(),
    db.tabEntries.toArray(),
    db.tabSettlements.toArray(),
    db.plans.toArray(),
    db.planPayments.toArray(),
    db.savings.toArray(),
    db.cash.toArray(),
    getSettings(),
  ])

  const catById = new Map(categories.map((c) => [c.id, c]))
  const catName = (id: string | null) =>
    id ? (catById.get(id)?.name ?? 'Deleted category') : 'Uncategorised'
  const partner = settings.partnerName.trim() || 'Partner'

  const onlyMine = options.scope === 'mine'
  const periodExpenses = expenses
    .filter((e) => inRange(e.spentOn, fromMonth, toMonth))
    .filter((e) => !onlyMine || !e.tabEntryId)
    .sort((a, b) => a.spentOn.localeCompare(b.spentOn) || a.createdAt - b.createdAt)

  const spent = periodExpenses.reduce((n, e) => n + e.amount, 0)
  // recurring income counts in every month it covers, so sum month by month
  const incomeTotal = months.reduce((n, m) => n + incomeForMonth(incomeRows, m), 0)

  const sections: Section[] = []
  const amount = (c: number) => fromCents(c).toFixed(2)

  /* --------------------------------- summary ------------------------------ */
  if (options.summary) {
    const rows: string[][] = [
      ['Months covered', String(months.length)],
      ['Income', amount(incomeTotal)],
      ['Spending', amount(spent)],
      ['Difference', amount(incomeTotal - spent)],
      ['Average spending a month', amount(Math.round(spent / Math.max(1, months.length)))],
      ['Expenses recorded', String(periodExpenses.length)],
    ]
    rows.splice(2, 0, [
      'Spending counted',
      onlyMine ? 'only what you paid for on your own' : 'everything, split expenses included',
    ])
    if (incomeRows.some((i) => i.recurringMonthly)) {
      rows.push(['Note', 'Income marked monthly is counted once for every month in range'])
    }
    sections.push({ title: 'Summary', rows })
  }

  /* ------------------------------- categories ----------------------------- */
  if (options.categories) {
    const byCat = new Map<string, number>()
    for (const e of periodExpenses) {
      const name = catName(e.categoryId)
      byCat.set(name, (byCat.get(name) ?? 0) + e.amount)
    }
    const rows = [...byCat.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([name, total]) => [
        name,
        amount(total),
        spent > 0 ? `${Math.round((total / spent) * 100)}%` : '0%',
        amount(Math.round(total / Math.max(1, months.length))),
      ])
    sections.push({
      title: 'By category',
      head: ['Category', 'Spent', 'Share', 'Per month'],
      rows,
    })
  }

  /* ------------------------------ transactions ---------------------------- */
  if (options.transactions) {
    sections.push({
      title: 'Transactions',
      head: ['Date', 'Category', 'Note', 'Amount', 'Kind'],
      rows: periodExpenses.map((e) => [
        e.spentOn,
        catName(e.categoryId),
        e.note,
        amount(e.amount),
        expenseKind(e),
      ]),
    })
  }

  /* --------------------------------- income ------------------------------- */
  if (options.income) {
    const perMonth = months.map((m) => [monthLabel(m), amount(incomeForMonth(incomeRows, m))])
    sections.push({ title: 'Income by month', head: ['Month', 'Income'], rows: perMonth })

    const entries = incomeRows
      .filter((i) => inRange(i.receivedOn, fromMonth, toMonth))
      .sort((a, b) => a.receivedOn.localeCompare(b.receivedOn))
    sections.push({
      title: 'Income entries',
      head: ['Date', 'Source', 'Amount', 'Repeats', 'Note'],
      rows: entries.map((i) => [
        i.receivedOn,
        i.source,
        amount(i.amount),
        i.recurringMonthly ? 'monthly' : '',
        i.note,
      ]),
    })
  }

  /* -------------------------------- shared tab ---------------------------- */
  if (options.tab) {
    const entries = tabEntries.filter((t) => inRange(t.date, fromMonth, toMonth))
    sections.push({
      title: 'Shared expenses',
      head: ['Date', 'Note', 'Total', 'Your share', `${partner}'s share`, 'Paid by'],
      rows: entries
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((t) => [
          t.date,
          t.note,
          amount(t.total),
          amount(t.yourShare),
          amount(t.partnerShare),
          t.paidBy === 'you' ? 'you' : partner,
        ]),
    })

    const settled = settlements.filter((s) => inRange(s.date, fromMonth, toMonth))
    sections.push({
      title: 'Settlements',
      head: ['Date', 'Whose debt', 'Amount', 'How', 'Note'],
      rows: settled
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((s) => [
          s.date,
          s.by === 'you' ? 'you' : partner,
          amount(s.amount),
          s.kind === 'forgive' ? 'written off' : 'paid',
          s.note,
        ]),
    })
  }

  /* ---------------------------------- plans ------------------------------- */
  if (options.plans) {
    sections.push({
      title: 'Installment plans',
      head: ['Plan', 'Card', 'Total', 'Paid', 'Left'],
      rows: plans.map((p) => {
        const paid = planPayments
          .filter((x) => x.planId === p.id)
          .reduce((n, x) => n + x.amount, 0)
        return [
          p.name,
          p.cardName ?? '',
          amount(p.total),
          amount(paid),
          amount(Math.max(0, p.total - paid)),
        ]
      }),
    })

    const pays = planPayments
      .filter((x) => inRange(x.paidOn, fromMonth, toMonth))
      .sort((a, b) => a.paidOn.localeCompare(b.paidOn))
    sections.push({
      title: 'Plan payments',
      head: ['Date', 'Plan', 'Amount', 'Split'],
      rows: pays.map((x) => [
        x.paidOn,
        plans.find((p) => p.id === x.planId)?.name ?? 'Deleted plan',
        amount(x.amount),
        x.tabEntryId ? 'yes' : '',
      ]),
    })
  }

  /* --------------------------------- savings ------------------------------ */
  if (options.savings) {
    const moves = savings
      .filter((e) => inRange(e.date, fromMonth, toMonth))
      .sort((a, b) => a.date.localeCompare(b.date))
    sections.push({
      title: 'Savings',
      head: ['Date', 'What', 'Amount', 'Note'],
      rows: [
        ...moves.map((e) => [
          e.date,
          e.kind === 'in' ? 'put aside' : e.kind === 'out' ? 'taken out' : 'interest or correction',
          amount(e.amount),
          e.note,
        ]),
        ['', 'Balance now', amount(savingsTotal(savings)), ''],
      ],
    })
  }

  /* ---------------------------------- cash -------------------------------- */
  if (options.cash) {
    const moves = cashEntries
      .filter((e) => inRange(e.date, fromMonth, toMonth))
      .sort((a, b) => a.date.localeCompare(b.date))
    // a split bill paid in cash left your pocket whole, so it is listed at its
    // total from the tab entry rather than at your share of it
    const ownInCash = periodExpenses.filter((e) => e.paidWithCash && !e.tabEntryId)
    const sharedInCash = tabEntries.filter(
      (t) => t.paidWithCash && t.paidBy === 'you' && inRange(t.date, fromMonth, toMonth),
    )
    const paidInCash = [
      ...ownInCash.map((e) => ({ date: e.spentOn, amount: e.amount, note: e.note })),
      ...sharedInCash.map((t) => ({
        date: t.date,
        amount: t.total,
        note: t.note ? `${t.note} (split)` : 'split expense',
      })),
    ].sort((x, y) => x.date.localeCompare(y.date))
    sections.push({
      title: 'Cash in hand',
      head: ['Date', 'What', 'Amount', 'Note'],
      rows: [
        ...moves.map((e) => [
          e.date,
          e.kind === 'in'
            ? 'taken out of the account'
            : e.kind === 'out'
              ? 'paid back into the account'
              : 'correction',
          amount(e.amount),
          e.note,
        ]),
        ...paidInCash.map((e) => [e.date, 'paid in cash', amount(-e.amount), e.note]),
        ['', 'In your pocket now', amount(cashTotal(cashEntries, expenses, tabEntries)), ''],
      ],
    })
  }

  const label =
    fromMonth === toMonth ? monthLabel(fromMonth) : `${monthLabel(fromMonth)} – ${monthLabel(toMonth)}`
  const slug = fromMonth === toMonth ? fromMonth : `${fromMonth}_${toMonth}`
  const content =
    options.format === 'csv'
      ? toCsv(sections, label, settings.currency)
      : toText(sections, label, settings.currency)

  return {
    filename: `parisa-${slug}.${options.format === 'csv' ? 'csv' : 'txt'}`,
    mime: options.format === 'csv' ? 'text/csv' : 'text/plain',
    content,
    transactionCount: periodExpenses.length,
  }
}

/* ------------------------------- rendering ------------------------------- */

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

function toCsv(sections: Section[], label: string, currency: string): string {
  const lines: string[] = [`Parisa export,${csvCell(label)}`, `Currency,${currency}`, '']
  for (const s of sections) {
    lines.push(csvCell(s.title.toUpperCase()))
    if (s.head) lines.push(s.head.map(csvCell).join(','))
    if (s.rows.length === 0) lines.push('(nothing in this period)')
    for (const row of s.rows) lines.push(row.map(csvCell).join(','))
    lines.push('')
  }
  return lines.join('\n')
}

function toText(sections: Section[], label: string, currency: string): string {
  const lines: string[] = [`PARISA — ${label}`, `Amounts in ${currency}`, '']

  for (const s of sections) {
    lines.push(s.title.toUpperCase())
    lines.push('─'.repeat(Math.max(12, s.title.length)))
    if (s.rows.length === 0) {
      lines.push('(nothing in this period)', '')
      continue
    }

    const table = s.head ? [s.head, ...s.rows] : s.rows
    const widths = table[0].map((_, i) =>
      Math.max(...table.map((r) => (r[i] ?? '').length)),
    )
    const render = (row: string[]) =>
      row
        .map((cell, i) => (i === row.length - 1 ? cell : (cell ?? '').padEnd(widths[i])))
        .join('  ')
        .trimEnd()

    if (s.head) {
      lines.push(render(s.head))
      lines.push(widths.map((w) => '─'.repeat(w)).join('  '))
    }
    for (const row of s.rows) lines.push(render(row))
    lines.push('')
  }

  return lines.join('\n')
}
