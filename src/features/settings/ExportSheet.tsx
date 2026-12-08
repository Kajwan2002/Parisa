import { useState } from 'react'
import { Button } from '@/components/Button'
import { Segmented } from '@/components/Segmented'
import { Sheet } from '@/components/Sheet'
import { useToast } from '@/components/Toast'
import { cn } from '@/lib/cn'
import { currentMonthKey, monthLabel, shiftMonth } from '@/lib/dates'
import { shareOrDownload } from '@/lib/share'
import {
  DEFAULT_EXPORT,
  buildReport,
  monthsInRange,
  type ExportFormat,
  type ExportPart,
  type ExportScope,
} from '@/db/exportReport'
import { cheer } from '@/theme/apply'

type Preset = 'month' | 'last' | '3' | 'year' | 'custom'

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'month', label: 'This month' },
  { value: 'last', label: 'Last month' },
  { value: '3', label: 'Last 3' },
  { value: 'year', label: 'This year' },
]

function rangeFor(preset: Preset, from: string, to: string): [string, string] {
  const now = currentMonthKey()
  if (preset === 'month') return [now, now]
  if (preset === 'last') return [shiftMonth(now, -1), shiftMonth(now, -1)]
  if (preset === '3') return [shiftMonth(now, -2), now]
  if (preset === 'year') return [`${now.slice(0, 4)}-01`, now]
  return from <= to ? [from, to] : [to, from]
}

const PARTS: { key: ExportPart; label: string; hint: string }[] = [
  { key: 'summary', label: 'Summary', hint: 'Income, spending, the difference' },
  { key: 'categories', label: 'By category', hint: 'Totals and share per category' },
  { key: 'transactions', label: 'Every transaction', hint: 'Date, category, note, amount' },
  { key: 'income', label: 'Income', hint: 'Per month, and each entry' },
  { key: 'tab', label: 'Shared tab', hint: 'Split expenses and settlements' },
  { key: 'plans', label: 'Installments', hint: 'Plans and the payments made' },
  { key: 'savings', label: 'Savings', hint: 'What went in, out and earned' },
  { key: 'cash', label: 'Cash in hand', hint: 'Money in your pocket and what it paid' },
]

export function ExportSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast()
  const now = currentMonthKey()

  const [preset, setPreset] = useState<Preset>('month')
  const [from, setFrom] = useState(shiftMonth(now, -2))
  const [to, setTo] = useState(now)
  const [format, setFormat] = useState<ExportFormat>(DEFAULT_EXPORT.format)
  const [scope, setScope] = useState<ExportScope>(DEFAULT_EXPORT.scope)
  const [parts, setParts] = useState(() => ({ ...DEFAULT_EXPORT }))
  const [busy, setBusy] = useState(false)

  const [fromMonth, toMonth] = rangeFor(preset, from, to)
  const months = monthsInRange(fromMonth, toMonth).length
  const nothingPicked = !PARTS.some((p) => parts[p.key])

  const label =
    fromMonth === toMonth
      ? monthLabel(fromMonth)
      : `${monthLabel(fromMonth)} – ${monthLabel(toMonth)}`

  async function run() {
    setBusy(true)
    try {
      const report = await buildReport({ ...parts, fromMonth, toMonth, format, scope })
      const how = await shareOrDownload(
        report.filename,
        report.mime,
        report.content,
        `Parisa — ${label}`,
      )
      toast(
        cheer(how === 'shared' ? 'Export ready to save 📤' : `Exported ${report.filename} 📤`),
      )
      onClose()
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast('Could not export')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Export">
      <div className="flex flex-col gap-5 pb-2">
        <div>
          <p className="mb-2 px-1 text-xs font-bold text-ink-soft">Period</p>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => setPreset(p.value)}
                className={cn(
                  'rounded-full px-3.5 py-2 text-sm font-bold transition',
                  preset === p.value ? 'bg-rose text-white' : 'bg-blush/60 text-ink-soft',
                )}
              >
                {p.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPreset('custom')}
              className={cn(
                'rounded-full px-3.5 py-2 text-sm font-bold transition',
                preset === 'custom' ? 'bg-rose text-white' : 'bg-blush/60 text-ink-soft',
              )}
            >
              Pick months
            </button>
          </div>

          {preset === 'custom' && (
            <div className="mt-2 flex items-center gap-2">
              <input
                type="month"
                value={from}
                max={now}
                onChange={(e) => setFrom(e.target.value || now)}
                aria-label="From month"
                className="w-full rounded-2xl bg-surface px-3 py-2.5 text-sm font-semibold text-ink shadow-card outline-none focus:ring-2 focus:ring-rose-soft"
              />
              <span className="shrink-0 text-xs font-bold text-ink-faint">to</span>
              <input
                type="month"
                value={to}
                max={now}
                onChange={(e) => setTo(e.target.value || now)}
                aria-label="To month"
                className="w-full rounded-2xl bg-surface px-3 py-2.5 text-sm font-semibold text-ink shadow-card outline-none focus:ring-2 focus:ring-rose-soft"
              />
            </div>
          )}

          <p className="mt-2 px-1 text-xs font-semibold text-ink-faint">
            {label} · {months === 1 ? '1 month' : `${months} months`}
          </p>
        </div>

        <div>
          <p className="mb-2 px-1 text-xs font-bold text-ink-soft">What to include</p>
          <div className="overflow-hidden rounded-2xl bg-surface shadow-card">
            {PARTS.map((p, i) => (
              <label
                key={p.key}
                className="flex items-center justify-between gap-3 px-4 py-3"
                style={i > 0 ? { borderTop: '1px solid var(--color-surface-2)' } : undefined}
              >
                <span className="min-w-0">
                  <span className="block font-bold text-ink">{p.label}</span>
                  <span className="block text-xs font-semibold text-ink-faint">{p.hint}</span>
                </span>
                <input
                  type="checkbox"
                  checked={!!parts[p.key]}
                  onChange={(e) => setParts((s) => ({ ...s, [p.key]: e.target.checked }))}
                  className="h-6 w-6 shrink-0 accent-[var(--color-rose)]"
                />
              </label>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 px-1 text-xs font-bold text-ink-soft">Which spending</p>
          <Segmented
            options={[
              { value: 'all', label: 'Everything' },
              { value: 'mine', label: 'Only my own' },
            ]}
            value={scope}
            onChange={(v) => setScope(v as ExportScope)}
          />
          <p className="mt-2 px-1 text-xs font-semibold text-ink-faint">
            {scope === 'all'
              ? 'Split expenses included, at your share of them.'
              : 'Leaves out anything split, so only what you paid for on your own is counted.'}
          </p>
        </div>

        <div>
          <p className="mb-2 px-1 text-xs font-bold text-ink-soft">Format</p>
          <Segmented
            options={[
              { value: 'csv', label: 'Spreadsheet' },
              { value: 'text', label: 'Readable' },
            ]}
            value={format}
            onChange={(v) => setFormat(v as ExportFormat)}
          />
          <p className="mt-2 px-1 text-xs font-semibold text-ink-faint">
            {format === 'csv'
              ? 'A .csv that opens in Numbers or Excel, one block per section.'
              : 'A plain .txt laid out to read as it is.'}
          </p>
        </div>

        <Button full disabled={busy || nothingPicked} onClick={run}>
          {busy ? 'Preparing…' : nothingPicked ? 'Pick something to include' : 'Export'}
        </Button>

        <p className="px-1 text-xs font-semibold text-ink-faint">
          This is a copy to read or keep. To move everything to another phone, use the backup
          file above instead.
        </p>
      </div>
    </Sheet>
  )
}
