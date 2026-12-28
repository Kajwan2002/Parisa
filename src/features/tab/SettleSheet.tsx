import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import { MoneyKeypad } from '@/components/MoneyKeypad'
import { Segmented } from '@/components/Segmented'
import { Sheet } from '@/components/Sheet'
import { useToast } from '@/components/Toast'
import { todayStr } from '@/lib/dates'
import { formatMoney } from '@/lib/money'
import { addSettlement } from '@/db/repo'
import { cheer } from '@/theme/apply'
import type { SettlementKind, TabParty } from '@/db/types'

interface SettleSheetProps {
  open: boolean
  onClose: () => void
  net: number // + = partner owes you
  partnerName: string
  currency: string
}

export function SettleSheet({ open, onClose, net, partnerName, currency }: SettleSheetProps) {
  const toast = useToast()
  const [kind, setKind] = useState<SettlementKind>('payment')
  const [by, setBy] = useState<TabParty>(net < 0 ? 'you' : 'partner')
  const [cents, setCents] = useState(Math.abs(net))
  const [date, setDate] = useState(todayStr())
  const [note, setNote] = useState('')
  const hydrated = useRef(false)

  useEffect(() => {
    if (!open) {
      hydrated.current = false
      return
    }
    if (!hydrated.current) {
      setKind('payment')
      setBy(net < 0 ? 'you' : 'partner')
      setCents(Math.abs(net))
      setDate(todayStr())
      setNote('')
      hydrated.current = true
    }
  }, [open, net])

  const direction =
    net > 0
      ? `${partnerName} owes you ${formatMoney(net, currency, { compact: true })}`
      : net < 0
        ? `You owe ${partnerName} ${formatMoney(-net, currency, { compact: true })}`
        : 'The tab is settled'

  const forgiving = kind === 'forgive'
  // what the tab says is owed in the direction being cleared, so "all of it"
  // can be offered without having to work it out
  const owed = by === 'partner' ? Math.max(0, net) : Math.max(0, -net)

  async function save() {
    if (cents <= 0) return
    await addSettlement({ amount: cents, by, kind, date, note })
    toast(cheer(forgiving ? 'Written off 💛' : 'Settled up 🤝'))
    onClose()
  }

  return (
    <Sheet open={open} onClose={onClose} title={forgiving ? 'Write it off' : 'Settle up'}>
      <div className="flex flex-col gap-5">
        <p className="text-center text-sm font-bold text-ink-soft">{direction}</p>

        <Segmented
          options={[
            { value: 'payment', label: 'Money moved' },
            { value: 'forgive', label: 'Write it off' },
          ]}
          value={kind}
          onChange={(v) => setKind(v as SettlementKind)}
        />

        <Segmented
          options={
            forgiving
              ? [
                  { value: 'partner', label: `Forgive ${partnerName}` },
                  { value: 'you', label: `${partnerName} forgives you` },
                ]
              : [
                  { value: 'partner', label: `${partnerName} paid you` },
                  { value: 'you', label: `You paid ${partnerName}` },
                ]
          }
          value={by}
          onChange={(v) => setBy(v as TabParty)}
        />

        <MoneyKeypad cents={cents} onChange={setCents} currency={currency} />

        {owed > 0 && cents !== owed && (
          <button
            type="button"
            onClick={() => setCents(owed)}
            className="-mt-2 self-center rounded-full bg-blush px-4 py-1.5 text-xs font-bold text-rose-deep active:opacity-80"
          >
            All of it · {formatMoney(owed, currency, { compact: true })}
          </button>
        )}

        <label>
          <span className="mb-2 block px-1 text-xs font-bold text-ink-soft">Date</span>
          <input
            type="date"
            value={date}
            max={todayStr()}
            onChange={(e) => setDate(e.target.value || todayStr())}
            className="w-full rounded-2xl bg-surface px-4 py-3 font-semibold text-ink shadow-card outline-none"
          />
        </label>

        <label>
          <span className="mb-2 block px-1 text-xs font-bold text-ink-soft">Note</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="optional"
            className="w-full rounded-2xl bg-surface px-4 py-3 font-semibold text-ink shadow-card outline-none placeholder:text-ink-faint"
          />
        </label>

        <p className="px-1 text-xs font-semibold text-ink-faint">
          {forgiving
            ? by === 'partner'
              ? `A gift: the tab drops by this much and ${partnerName} owes you that much less. No money changes hands, so your balance doesn't move.`
              : `${partnerName} lets you off this much. The tab drops, but no money moves, so your balance stays where it is.`
            : 'Money actually handed over — it clears the tab and shows in your balance.'}
        </p>

        <Button full disabled={cents <= 0} onClick={save}>
          {forgiving
            ? `Write off ${formatMoney(cents, currency, { compact: true })}`
            : 'Log settlement'}
        </Button>
      </div>
    </Sheet>
  )
}
