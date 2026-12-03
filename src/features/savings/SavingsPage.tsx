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
import { addSavingsMovement, deleteSavingsEntry, setSavingsTotal } from '@/db/savings'
import { useActiveTheme, useSavings, useSavingsTotal, useSettings } from '@/db/queries'
import { cheer } from '@/theme/apply'
import type { SavingsEntry } from '@/db/types'

type Mode = 'in' | 'out' | 'set'

export function SavingsPage() {
  const toast = useToast()
  const entries = useSavings()
  const total = useSavingsTotal() ?? 0
  const settings = useSettings()
  const t = useActiveTheme()
  const currency = settings?.currency ?? 'EUR'

  const [mode, setMode] = useState<Mode | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const money = (c: number) => formatMoney(c, currency, { compact: true })

  const putIn = (entries ?? [])
    .filter((e) => e.kind === 'in')
    .reduce((n, e) => n + e.amount, 0)
  const grown = (entries ?? [])
    .filter((e) => e.kind === 'adjust')
    .reduce((n, e) => n + e.amount, 0)

  return (
    <Screen title="Savings" back="/settings">
      <Card className="flex flex-col items-center gap-4 py-7">
        <div className="text-center">
          <p className="text-xs font-bold text-ink-soft">put aside</p>
          <p className="text-[2.6rem] leading-tight font-extrabold text-ink tabular-nums">
            {money(total)}
          </p>
          {grown !== 0 && (
            <p className="text-xs font-semibold text-ink-faint">
              {grown > 0 ? '+' : '−'}
              {money(Math.abs(grown))} {grown > 0 ? 'earned' : 'adjusted'} on top of{' '}
              {money(putIn)} saved
            </p>
          )}
        </div>

        <div className="flex w-full gap-2">
          <Button full onClick={() => setMode('in')}>
            Add money
          </Button>
          <Button variant="soft" full onClick={() => setMode('out')}>
            Take out
          </Button>
        </div>
        <Button variant="ghost" full onClick={() => setMode('set')}>
          Correct the amount
        </Button>
      </Card>

      <section>
        <SectionTitle>History</SectionTitle>
        {(entries ?? []).length > 0 ? (
          <div className="mt-1 flex flex-col gap-2">
            {(entries ?? []).map((e) => (
              <EntryRow
                key={e.id}
                entry={e}
                currency={currency}
                onRemove={() => setRemoving(e.id)}
              />
            ))}
          </div>
        ) : (
          <Card className="mt-1">
            <EmptyState
              emoji={t.emptyIcon.income}
              title="Nothing saved yet"
              hint="Move some money across and it'll come off your balance but stay yours."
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
            const changed = await setSavingsTotal(amount, { date, note })
            toast(changed ? cheer('Savings updated 💕') : 'Already that amount')
          } else {
            await addSavingsMovement(m, { amount, date, note })
            toast(cheer(m === 'in' ? 'Money put aside 💕' : 'Taken out 💕'))
          }
          setMode(null)
        }}
      />

      <ConfirmDialog
        open={removing !== null}
        title="Remove this entry?"
        message="The savings total goes back to what it was without it. Anything it did to your balance is undone too."
        confirmLabel="Remove"
        danger
        onConfirm={async () => {
          if (removing) await deleteSavingsEntry(removing)
          setRemoving(null)
          toast('Entry removed')
        }}
        onCancel={() => setRemoving(null)}
      />
    </Screen>
  )
}

function EntryRow({
  entry,
  currency,
  onRemove,
}: {
  entry: SavingsEntry
  currency: string
  onRemove: () => void
}) {
  const money = (c: number) => formatMoney(Math.abs(c), currency, { compact: true })
  const isIn = entry.kind === 'in'
  const isAdjust = entry.kind === 'adjust'
  const positive = isIn || (isAdjust && entry.amount > 0)

  const label = isIn
    ? 'Put aside'
    : isAdjust
      ? entry.amount >= 0
        ? 'Interest or correction'
        : 'Correction'
      : 'Taken out'

  return (
    <button
      type="button"
      onClick={onRemove}
      className="flex items-center gap-3 rounded-3xl bg-surface px-4 py-3 text-left shadow-card active:opacity-80"
    >
      <span
        className={cn(
          'grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-base',
          isAdjust ? 'bg-butter/50' : isIn ? 'bg-mint/30' : 'bg-blush/60',
        )}
      >
        {isAdjust ? '✨' : isIn ? '↓' : '↑'}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-bold text-ink">{label}</p>
        <p className="truncate text-xs font-semibold text-ink-faint">
          {shortDate(entry.date)}
          {entry.note ? ` · ${entry.note}` : ''}
          {isAdjust ? ' · balance untouched' : ''}
        </p>
      </div>
      <span
        className={cn(
          'shrink-0 font-extrabold tabular-nums',
          positive ? 'text-good' : 'text-ink',
        )}
      >
        {positive ? '+' : '−'}
        {money(entry.amount)}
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
    // the keypad appends digits, so prefilling the current total would mean
    // clearing it one tap at a time before the new figure could be typed
    setAmount(0)
    setDate(todayStr())
    setNote('')
  }
  if (!open && seeded) setSeeded(false)

  const title =
    mode === 'in' ? 'Add to savings' : mode === 'out' ? 'Take out of savings' : 'Correct the amount'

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
            placeholder={mode === 'set' ? 'e.g. yearly interest' : 'e.g. leftover'}
            className="w-full rounded-2xl bg-surface px-4 py-3 font-semibold text-ink shadow-card outline-none placeholder:text-ink-faint focus:ring-2 focus:ring-rose-soft"
          />
        </label>

        <p className="px-1 text-xs font-semibold text-ink-faint">
          {mode === 'set'
            ? `Type what the account actually says now. Only the difference is recorded, and your balance stays exactly where it is — interest didn't come out of your current account. To empty it, use Take out instead.`
            : mode === 'in'
              ? 'Comes off your balance, because the money leaves your current account.'
              : 'Goes back onto your balance.'}
        </p>

        <Button type="submit" full disabled={amount <= 0}>
          {mode === 'set' ? `Set to ${formatMoney(amount, currency, { compact: true })}` : title}
        </Button>
      </form>
    </Sheet>
  )
}
