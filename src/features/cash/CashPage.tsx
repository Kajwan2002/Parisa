import { useState } from 'react'
import { Button } from '@/components/Button'
import { Card, SectionTitle } from '@/components/Card'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { EmptyState } from '@/components/EmptyState'
import { MoneyKeypad } from '@/components/MoneyKeypad'
import { Screen } from '@/components/Screen'
import { Sheet } from '@/components/Sheet'
import { useToast } from '@/components/Toast'
import { cn } from '@/lib/cn'
import { shortDate, todayStr } from '@/lib/dates'
import { formatMoney } from '@/lib/money'
import { addCashMovement, deleteCashEntry, setCashTotal } from '@/db/cash'
import { useActiveTheme, useCashSummary, useSettings, useWalletRows } from '@/db/queries'
import { cheer } from '@/theme/apply'
import { useExpenseEditor } from '@/features/expenses/ExpenseEditorProvider'
import type { WalletRow } from '@/db/queries'

type Mode = 'in' | 'out' | 'set'

export function CashPage() {
  const toast = useToast()
  const summary = useCashSummary()
  const rows = useWalletRows()
  const settings = useSettings()
  const { openEdit, openEditTab } = useExpenseEditor()
  const t = useActiveTheme()
  const currency = settings?.currency ?? 'EUR'

  const [mode, setMode] = useState<Mode | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const money = (c: number) => formatMoney(c, currency, { compact: true })

  const total = summary?.total ?? 0
  const short = total < 0

  return (
    <Screen title="Cash" back="/settings">
      <Card className="flex flex-col items-center gap-4 py-7">
        <div className="text-center">
          <p className="text-xs font-bold text-ink-soft">in your pocket</p>
          <p
            className={cn(
              'text-[2.6rem] leading-tight font-extrabold tabular-nums',
              short ? 'text-over' : 'text-ink',
            )}
          >
            {money(total)}
          </p>
          {!!summary?.spentThisMonth && (
            <p className="text-xs font-semibold text-ink-faint">
              {money(summary.spentThisMonth)} of it spent this month
            </p>
          )}
          {short && (
            <p className="text-xs font-semibold text-over">
              more spent in cash than you took out — correct the amount below
            </p>
          )}
        </div>

        <div className="flex w-full gap-2">
          <Button full onClick={() => setMode('in')}>
            Took out
          </Button>
          <Button variant="soft" full onClick={() => setMode('out')}>
            Paid back in
          </Button>
        </div>
        <Button variant="ghost" full onClick={() => setMode('set')}>
          Correct the amount
        </Button>
        <p className="px-2 text-center text-xs font-semibold text-ink-faint">
          Taking cash out doesn’t spend anything — it’s the same money in another pocket. Mark an
          expense “paid in cash” and it comes off here instead of the account.
        </p>
      </Card>

      <section>
        <SectionTitle>History</SectionTitle>
        {(rows ?? []).length > 0 ? (
          <div className="mt-1 flex flex-col gap-2">
            {(rows ?? []).map((row) => (
              <WalletRowButton
                key={`${row.kind}-${row.id}`}
                row={row}
                currency={currency}
                onSelect={() => {
                  if (row.kind === 'spent') {
                    if (row.tabEntryId) openEditTab(row.tabEntryId)
                    else if (row.expenseId) openEdit(row.expenseId)
                  } else {
                    setRemoving(row.id)
                  }
                }}
              />
            ))}
          </div>
        ) : (
          <Card className="mt-1">
            <EmptyState
              emoji={t.emptyIcon.income}
              title="No cash tracked yet"
              hint="Took money out of the machine? Add it here and your expenses can come out of it."
            />
          </Card>
        )}
      </section>

      <MoveSheet
        mode={mode}
        total={total}
        currency={currency}
        onClose={() => setMode(null)}
        onSubmit={async (m, amount, date, note) => {
          if (m === 'set') {
            const changed = await setCashTotal(amount, { date, note })
            toast(changed ? cheer('Cash updated 💕') : 'Already that amount')
          } else {
            await addCashMovement(m, { amount, date, note })
            toast(cheer(m === 'in' ? 'Cash in your pocket 💕' : 'Back in the account 💕'))
          }
          setMode(null)
        }}
      />

      <ConfirmDialog
        open={removing !== null}
        title="Remove this entry?"
        message="The cash figure goes back to what it was without it. Your balance never moved, so nothing else changes."
        confirmLabel="Remove"
        danger
        onConfirm={async () => {
          if (removing) await deleteCashEntry(removing)
          setRemoving(null)
          toast('Entry removed')
        }}
        onCancel={() => setRemoving(null)}
      />
    </Screen>
  )
}

function WalletRowButton({
  row,
  currency,
  onSelect,
}: {
  row: WalletRow
  currency: string
  onSelect: () => void
}) {
  const money = (c: number) => formatMoney(Math.abs(c), currency, { compact: true })
  const positive = row.amount > 0
  const spent = row.kind === 'spent'
  const adjust = row.kind === 'adjust'

  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex items-center gap-3 rounded-3xl bg-surface px-4 py-3 text-left shadow-card active:opacity-80"
    >
      <span
        className={cn(
          'grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-base',
          spent ? 'bg-blush/60' : adjust ? 'bg-butter/50' : positive ? 'bg-mint/30' : 'bg-blush/60',
        )}
      >
        {spent ? '💸' : adjust ? '✨' : positive ? '↓' : '↑'}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-bold text-ink">{row.label}</p>
        <p className="truncate text-xs font-semibold text-ink-faint">
          {shortDate(row.date)}
          {row.note ? ` · ${row.note}` : ''}
          {spent ? ' · paid in cash' : adjust ? ' · balance untouched' : ''}
        </p>
      </div>
      <span
        className={cn(
          'shrink-0 font-extrabold tabular-nums',
          positive ? 'text-good' : 'text-ink',
        )}
      >
        {positive ? '+' : '−'}
        {money(row.amount)}
      </span>
    </button>
  )
}

function MoveSheet({
  mode,
  total,
  currency,
  onClose,
  onSubmit,
}: {
  mode: Mode | null
  total: number
  currency: string
  onClose: () => void
  onSubmit: (mode: Mode, amount: number, date: string, note: string) => void
}) {
  const [amount, setAmount] = useState(0)
  const [date, setDate] = useState(todayStr())
  const [note, setNote] = useState('')
  const [seeded, setSeeded] = useState(false)

  const open = mode !== null
  if (open && !seeded) {
    setSeeded(true)
    // the keypad appends digits, so prefilling the current figure would mean
    // clearing it one tap at a time before the new one could be typed
    setAmount(0)
    setDate(todayStr())
    setNote('')
  }
  if (!open && seeded) setSeeded(false)

  const title =
    mode === 'in'
      ? 'Took cash out'
      : mode === 'out'
        ? 'Paid cash back in'
        : 'Correct the amount'

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (!mode) return
          if (amount <= 0) return
          onSubmit(mode, amount, date, note)
        }}
      >
        <MoneyKeypad cents={amount} onChange={setAmount} currency={currency} />

        {mode === 'set' && (
          <p className="-mt-2 text-center text-xs font-semibold text-ink-faint">
            currently {formatMoney(total, currency, { compact: true })}
          </p>
        )}

        <label>
          <span className="mb-2 block px-1 text-xs font-bold text-ink-soft">
            {mode === 'set' ? 'As of' : 'On'}
          </span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full rounded-2xl bg-surface px-4 py-3 font-semibold text-ink shadow-card outline-none focus:ring-2 focus:ring-rose-soft"
          />
        </label>

        <label>
          <span className="mb-2 block px-1 text-xs font-bold text-ink-soft">Note (optional)</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={mode === 'set' ? 'e.g. recounted my wallet' : 'e.g. cash machine'}
            className="w-full rounded-2xl bg-surface px-4 py-3 font-semibold text-ink shadow-card outline-none placeholder:text-ink-faint focus:ring-2 focus:ring-rose-soft"
          />
        </label>

        <p className="px-1 text-xs font-semibold text-ink-faint">
          {mode === 'set'
            ? 'Type what your wallet actually holds. Only the difference is recorded, and your balance stays exactly where it is — a miscount isn’t spending.'
            : mode === 'in'
              ? 'Your balance stays the same: the money is yours either way, just in your pocket now.'
              : 'Your balance stays the same — the cash is simply back in the account.'}
        </p>

        <Button type="submit" full disabled={amount <= 0}>
          {mode === 'set' ? `Set to ${formatMoney(amount, currency, { compact: true })}` : title}
        </Button>
      </form>
    </Sheet>
  )
}
