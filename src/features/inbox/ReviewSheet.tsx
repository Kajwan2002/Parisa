import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import { CategoryBadge } from '@/components/CategoryBadge'
import { Segmented } from '@/components/Segmented'
import { Sheet } from '@/components/Sheet'
import { SplitSlider } from '@/components/SplitSlider'
import { cn } from '@/lib/cn'
import { formatMoney } from '@/lib/money'
import { shortDate } from '@/lib/dates'
import { prettyLabel, shareFromPct, type Decision } from '@/db/inbox'
import type { Category, InboxEntry, MerchantRule } from '@/db/types'

interface ReviewSheetProps {
  entry: InboxEntry | null
  rule: MerchantRule | undefined
  categories: Category[]
  currency: string
  partnerName: string
  onClose: () => void
  onAccept: (decision: Decision) => void
  onIgnore: () => void
}

/**
 * One imported line, waiting to be told what it was. The amount and the date
 * come from the file and the shop is known — all that is missing is the part
 * only you know: which category, and whether it is shared.
 */
export function ReviewSheet({
  entry,
  rule,
  categories,
  currency,
  partnerName,
  onClose,
  onAccept,
  onIgnore,
}: ReviewSheetProps) {
  const [kind, setKind] = useState<'expense' | 'cash'>('expense')
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [date, setDate] = useState('')
  const [split, setSplit] = useState(false)
  const [yourShare, setYourShare] = useState(0)
  const [remember, setRemember] = useState(true)
  const hydratedFor = useRef<string | null>(null)

  useEffect(() => {
    if (!entry) {
      hydratedFor.current = null
      return
    }
    if (hydratedFor.current === entry.id) return
    hydratedFor.current = entry.id

    const pct = rule?.splitYourPct ?? null
    setKind(rule?.kind ?? 'expense')
    setCategoryId(rule?.kind === 'cash' ? null : (rule?.categoryId ?? null))
    setNote(prettyLabel(entry.description))
    setDate(entry.date)
    setSplit(rule?.kind !== 'cash' && pct != null)
    setYourShare(pct != null ? shareFromPct(entry.amount, pct) : entry.amount)
    setRemember(true)
  }, [entry, rule])

  if (!entry) return null

  const amount = entry.amount
  const clampedShare = Math.min(amount, Math.max(0, yourShare))
  const partnerShare = Math.max(0, amount - clampedShare)

  return (
    <Sheet open={!!entry} onClose={onClose} title="What was this?">
      <div className="flex flex-col gap-5">
        <div className="rounded-3xl bg-blush/50 px-4 py-4 text-center">
          <p className="text-[2.1rem] leading-tight font-extrabold text-ink tabular-nums">
            {formatMoney(amount, currency, { compact: true })}
          </p>
          <p className="mt-0.5 truncate text-sm font-bold text-ink">{entry.description}</p>
          <p className="text-xs font-semibold text-ink-faint">
            {shortDate(entry.date)} · from your {entry.source === 'wallet' ? 'phone' : 'bank file'}
          </p>
        </div>

        <Segmented
          options={[
            { value: 'expense', label: 'Expense' },
            { value: 'cash', label: 'Cash withdrawal' },
          ]}
          value={kind}
          onChange={(v) => setKind(v as 'expense' | 'cash')}
        />

        {kind === 'cash' ? (
          <p className="px-1 text-xs font-semibold text-ink-faint">
            Money moved from your account into your pocket — not spending. It goes to Cash in hand
            and your balance stays where it is.
          </p>
        ) : (
          <>
            <div>
              <p className="mb-2 px-1 text-xs font-bold text-ink-soft">Category</p>
              <div className="grid grid-cols-4 gap-2">
                {categories.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategoryId(c.id)}
                    className={cn(
                      'flex flex-col items-center gap-1 rounded-2xl p-2 transition',
                      categoryId === c.id ? 'bg-blush ring-2 ring-rose' : 'active:bg-blush/50',
                    )}
                  >
                    <CategoryBadge category={c} size={40} />
                    <span className="line-clamp-1 text-[0.65rem] font-semibold text-ink">
                      {c.name}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="flex items-center justify-between rounded-2xl bg-surface px-4 py-3 shadow-card">
                <span className="font-bold text-ink">
                  Split with {partnerName}
                  <span className="block text-xs font-semibold text-ink-faint">
                    You paid, so they owe you their share
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={split}
                  onChange={(e) => {
                    setSplit(e.target.checked)
                    if (e.target.checked && clampedShare === amount) {
                      setYourShare(Math.round(amount / 2))
                    }
                  }}
                  className="h-6 w-6 accent-[var(--color-rose)]"
                />
              </label>

              {split && (
                <div className="mt-3 flex flex-col gap-2">
                  <SplitSlider
                    total={amount}
                    yourShare={clampedShare}
                    onChange={setYourShare}
                    currency={currency}
                    partnerName={partnerName}
                  />
                  <p className="px-1 text-xs font-semibold text-ink-faint">
                    {partnerShare > 0
                      ? `${partnerName} will owe you ${formatMoney(partnerShare, currency, { compact: true })}`
                      : 'Nothing goes on the tab'}
                  </p>
                </div>
              )}
            </div>
          </>
        )}

        <label>
          <span className="mb-2 block px-1 text-xs font-bold text-ink-soft">Note</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full rounded-2xl bg-surface px-4 py-3 font-semibold text-ink shadow-card outline-none placeholder:text-ink-faint"
          />
        </label>

        <label>
          <span className="mb-2 block px-1 text-xs font-bold text-ink-soft">Date</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value || entry.date)}
            className="w-full rounded-2xl bg-surface px-4 py-3 font-semibold text-ink shadow-card outline-none"
          />
        </label>

        <label className="flex items-center justify-between rounded-2xl bg-surface px-4 py-3 shadow-card">
          <span className="font-bold text-ink">
            Remember this
            <span className="block text-xs font-semibold text-ink-faint">
              Next time this shop comes in, it arrives sorted like this
            </span>
          </span>
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="h-6 w-6 accent-[var(--color-rose)]"
          />
        </label>

        <Button
          full
          onClick={() =>
            onAccept({
              kind,
              categoryId: kind === 'cash' ? null : categoryId,
              note,
              date,
              amount,
              split: kind === 'expense' && split,
              yourShare: clampedShare,
              remember,
            })
          }
        >
          {kind === 'cash' ? 'Add to cash in hand' : 'Add this expense'}
        </Button>
        <button
          type="button"
          onClick={onIgnore}
          className="-mt-1 py-2 text-center text-sm font-bold text-ink-soft active:opacity-70"
        >
          Not something to track
        </button>
      </div>
    </Sheet>
  )
}
