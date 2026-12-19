import { useRef, useState, type ChangeEvent } from 'react'
import { Button } from '@/components/Button'
import { Card, SectionTitle } from '@/components/Card'
import { EmptyState } from '@/components/EmptyState'
import { Screen } from '@/components/Screen'
import { useToast } from '@/components/Toast'
import { cn } from '@/lib/cn'
import { shortDate } from '@/lib/dates'
import { formatMoney } from '@/lib/money'
import { parseFeed } from '@/lib/parseFeed'
import {
  acceptAllSuggested,
  acceptEntry,
  decisionFromRule,
  forgetRule,
  ignoreEntry,
  prettyLabel,
  stageFeed,
  undoEntry,
} from '@/db/inbox'
import {
  useActiveTheme,
  useCategories,
  useInbox,
  useMerchantRules,
  useSettings,
} from '@/db/queries'
import { cheer } from '@/theme/apply'
import type { InboxEntry } from '@/db/types'
import { ReviewSheet } from './ReviewSheet'

export function InboxPage() {
  const toast = useToast()
  const inbox = useInbox()
  const categories = useCategories()
  const rules = useMerchantRules()
  const settings = useSettings()
  const t = useActiveTheme()
  const currency = settings?.currency ?? 'EUR'
  const partnerName = settings?.partnerName?.trim() || 'Partner'

  const fileRef = useRef<HTMLInputElement>(null)
  const [reviewing, setReviewing] = useState<InboxEntry | null>(null)
  const [busy, setBusy] = useState(false)

  const pending = inbox?.pending ?? []
  const recent = inbox?.recent ?? []
  const suggested = inbox?.suggested ?? 0

  async function onFilePicked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = '' // so picking the same file again still fires
    if (!file) return
    setBusy(true)
    try {
      const parsed = parseFeed(await file.text())
      if (parsed.error) {
        toast(parsed.error)
        return
      }
      const result = await stageFeed(parsed, parsed.format)
      const bits = [
        result.added > 0 ? `${result.added} new` : 'nothing new',
        result.alreadyKnown > 0 ? `${result.alreadyKnown} already known` : '',
        result.skippedIncoming > 0 ? `${result.skippedIncoming} incoming skipped` : '',
      ].filter(Boolean)
      toast(result.added > 0 ? cheer(`${bits.join(' · ')} 💕`) : bits.join(' · '))
    } catch {
      toast('Could not read that file')
    } finally {
      setBusy(false)
    }
  }

  async function quickAccept(entry: InboxEntry) {
    const rule = inbox?.rules.get(entry.merchantKey)
    if (!rule) {
      setReviewing(entry)
      return
    }
    await acceptEntry(entry.id, decisionFromRule(entry, rule))
    toast(cheer('Added 💕'))
  }

  return (
    <Screen title="Imported payments" back="/settings">
      <Card className="flex flex-col gap-3">
        <p className="text-sm text-ink-soft">
          Bring in a file of payments — the one your iPhone shortcut writes on every Apple Pay tap,
          or an export from your bank. Nothing is added until you say what it was.
        </p>
        <Button full disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? 'Reading…' : 'Import a file'}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          hidden
          onChange={onFilePicked}
        />
        <p className="px-1 text-xs font-semibold text-ink-faint">
          Import the same file as often as you like — every line is remembered, so only new ones
          come through.
        </p>
      </Card>

      {suggested > 0 && (
        <Button
          variant="soft"
          full
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const n = await acceptAllSuggested()
              toast(n > 0 ? cheer(`${n} added 💕`) : 'Nothing to add')
            } finally {
              setBusy(false)
            }
          }}
        >
          Accept {suggested} already sorted
        </Button>
      )}

      <section>
        <SectionTitle>Waiting{pending.length > 0 ? ` · ${pending.length}` : ''}</SectionTitle>
        {pending.length > 0 ? (
          <div className="mt-1 flex flex-col gap-2">
            {pending.map((entry) => {
              const rule = inbox?.rules.get(entry.merchantKey)
              const category = rule?.categoryId
                ? categories?.find((c) => c.id === rule.categoryId)
                : undefined
              const known = !!rule
              return (
                <div
                  key={entry.id}
                  className="flex items-center gap-2 rounded-3xl bg-surface px-4 py-3 shadow-card"
                >
                  <button
                    type="button"
                    onClick={() => setReviewing(entry)}
                    className="min-w-0 flex-1 text-left active:opacity-70"
                  >
                    <p className="truncate font-bold text-ink">{prettyLabel(entry.description)}</p>
                    <p className="truncate text-xs font-semibold text-ink-faint">
                      {shortDate(entry.date)}
                      {known
                        ? rule.kind === 'cash'
                          ? ' · cash withdrawal'
                          : ` · ${category ? `${category.emoji} ${category.name}` : 'sorted'}${
                              rule.splitYourPct != null ? ` · split with ${partnerName}` : ''
                            }`
                        : ' · needs a category'}
                    </p>
                  </button>
                  <span className="shrink-0 font-extrabold text-ink tabular-nums">
                    {formatMoney(entry.amount, currency, { compact: true })}
                  </span>
                  <button
                    type="button"
                    onClick={() => quickAccept(entry)}
                    aria-label={known ? 'Add it' : 'Sort it'}
                    className={cn(
                      'grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-extrabold active:scale-95',
                      known ? 'bg-good/25 text-ink' : 'bg-blush text-rose-deep',
                    )}
                  >
                    {known ? '✓' : '›'}
                  </button>
                </div>
              )
            })}
          </div>
        ) : (
          <Card className="mt-1">
            <EmptyState
              emoji={t.emptyIcon.expenses}
              title="Nothing waiting"
              hint="Import a file and your payments turn up here, ready to sort."
            />
          </Card>
        )}
      </section>

      {recent.length > 0 && (
        <section>
          <SectionTitle>Recently sorted</SectionTitle>
          <div className="mt-1 flex flex-col gap-2">
            {recent.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center gap-3 rounded-3xl bg-surface/70 px-4 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-ink">
                    {prettyLabel(entry.description)}
                  </p>
                  <p className="truncate text-xs font-semibold text-ink-faint">
                    {shortDate(entry.date)} ·{' '}
                    {entry.status === 'ignored'
                      ? 'not tracked'
                      : entry.cashEntryId
                        ? 'cash in hand'
                        : entry.tabEntryId
                          ? 'added & split'
                          : 'added'}
                  </p>
                </div>
                <span className="shrink-0 text-sm font-bold text-ink-faint tabular-nums">
                  {formatMoney(entry.amount, currency, { compact: true })}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await undoEntry(entry.id)
                    toast('Put back')
                  }}
                  className="shrink-0 rounded-full bg-blush px-3 py-1.5 text-xs font-bold text-rose-deep active:opacity-80"
                >
                  Undo
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {(rules?.length ?? 0) > 0 && (
        <section>
          <SectionTitle>What it has learned</SectionTitle>
          <Card className="mt-1 flex flex-col gap-2 py-3">
            {(rules ?? []).map((rule) => {
              const category = rule.categoryId
                ? categories?.find((c) => c.id === rule.categoryId)
                : undefined
              return (
                <div key={rule.id} className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-ink">{rule.label}</p>
                    <p className="truncate text-xs font-semibold text-ink-faint">
                      {rule.kind === 'cash'
                        ? 'cash withdrawal'
                        : `${category ? `${category.emoji} ${category.name}` : 'no category'}${
                            rule.splitYourPct != null
                              ? ` · split ${rule.splitYourPct}/${100 - rule.splitYourPct}`
                              : ''
                          }`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await forgetRule(rule.id)
                      toast('Forgotten')
                    }}
                    className="shrink-0 px-2 py-1 text-xs font-bold text-ink-soft active:opacity-70"
                  >
                    Forget
                  </button>
                </div>
              )
            })}
          </Card>
        </section>
      )}

      <details className="rounded-3xl bg-surface px-5 py-4 shadow-card">
        <summary className="cursor-pointer list-none font-bold text-ink">
          How to make your iPhone write the file
          <span className="block text-xs font-semibold text-ink-faint">
            Once, in Shortcuts — then every Apple Pay tap is logged for you
          </span>
        </summary>
        <ol className="mt-3 flex list-decimal flex-col gap-2 pl-5 text-sm text-ink-soft">
          <li>
            Open <b>Shortcuts</b> → <b>Automation</b> → <b>＋</b> → <b>Wallet</b>. (That's the
            one — the payment itself is what it hands over.)
          </li>
          <li>
            Tick the cards you pay with → <b>Next</b>, then choose <b>Run Immediately</b> and turn
            off <b>Notify When Run</b>.
          </li>
          <li>
            Add the action <b>Text</b>. Insert the <b>Shortcut Input</b> variable three times with
            commas between, tapping each one to pick <b>Date</b>, then <b>Amount</b>, then{' '}
            <b>Merchant</b>:
            <code className="mt-1 block rounded-xl bg-blush/50 px-2 py-1 text-xs">
              Date,Amount,Merchant
            </code>
          </li>
          <li>
            Add <b>Append to Text File</b>, pointing at a file in iCloud Drive called{' '}
            <b>payments.csv</b>.
          </li>
          <li>
            Test it by actually paying for something — running the automation by hand inside
            Shortcuts passes nothing along, so the fields come out empty and it looks broken when
            it isn't.
          </li>
          <li>
            Then come back here, tap <b>Import a file</b> and pick that file.
          </li>
        </ol>
        <p className="mt-3 text-xs font-semibold text-ink-faint">
          A bank export works the same way — most banks offer CSV. Use one source or the other
          though: the same payment coming from both the shortcut and your bank will turn up twice.
        </p>
      </details>

      <ReviewSheet
        entry={reviewing}
        rule={reviewing ? inbox?.rules.get(reviewing.merchantKey) : undefined}
        categories={categories ?? []}
        currency={currency}
        partnerName={partnerName}
        onClose={() => setReviewing(null)}
        onAccept={async (decision) => {
          if (!reviewing) return
          await acceptEntry(reviewing.id, decision)
          setReviewing(null)
          toast(cheer(decision.kind === 'cash' ? 'Added to cash 💕' : 'Added 💕'))
        }}
        onIgnore={async () => {
          if (!reviewing) return
          await ignoreEntry(reviewing.id)
          setReviewing(null)
          toast('Left out')
        }}
      />
    </Screen>
  )
}
