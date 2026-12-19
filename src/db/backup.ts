import { format } from 'date-fns'
import { db } from './db'
import { updateSettings } from './repo'
import type {
  CashEntry,
  Category,
  InboxEntry,
  MerchantRule,
  Expense,
  Income,
  Plan,
  PlanPayment,
  Recurring,
  SavingsEntry,
  Settings,
  TabEntry,
  TabSettlement,
  TabTombstone,
} from './types'

const BACKUP_VERSION = 8

export interface BackupFile {
  app: 'parisa'
  version: number
  exportedAt: string
  data: {
    categories: Category[]
    expenses: Expense[]
    income: Income[]
    recurring?: Recurring[]
    plans?: Plan[]
    savings?: SavingsEntry[]
    cash?: CashEntry[]
    inbox?: InboxEntry[]
    merchantRules?: MerchantRule[]
    planPayments?: PlanPayment[]
    tabEntries?: TabEntry[]
    tabSettlements?: TabSettlement[]
    tabTombstones?: TabTombstone[]
    settings: Settings[]
  }
}

// Note: `syncState` is deliberately NOT in the backup — it holds a GitHub token,
// which has no business sitting in a JSON file in iCloud Drive. Re-pair instead.

export async function buildBackup(): Promise<BackupFile> {
  const [
    categories,
    expenses,
    income,
    recurring,
    plans,
    savings,
    cash,
    inbox,
    merchantRules,
    planPayments,
    tabEntries,
    tabSettlements,
    tabTombstones,
    settings,
  ] = await Promise.all([
    db.categories.toArray(),
    db.expenses.toArray(),
    db.income.toArray(),
    db.recurring.toArray(),
    db.plans.toArray(),
    db.savings.toArray(),
    db.cash.toArray(),
    db.inbox.toArray(),
    db.merchantRules.toArray(),
    db.planPayments.toArray(),
    db.tabEntries.toArray(),
    db.tabSettlements.toArray(),
    db.tabTombstones.toArray(),
    db.settings.toArray(),
  ])
  return {
    app: 'parisa',
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      categories,
      expenses,
      income,
      recurring,
      plans,
      savings,
      cash,
      inbox,
      merchantRules,
      planPayments,
      tabEntries,
      tabSettlements,
      tabTombstones,
      settings,
    },
  }
}

function backupFilename(): string {
  return `parisa-backup-${format(new Date(), 'yyyy-MM-dd')}.json`
}

/**
 * Save a backup. On iOS this offers the share sheet ("Save to Files" →
 * iCloud Drive); elsewhere it downloads the file.
 */
export async function exportBackup(): Promise<'shared' | 'downloaded'> {
  const backup = await buildBackup()
  const json = JSON.stringify(backup, null, 2)
  const filename = backupFilename()
  const file = new File([json], filename, { type: 'application/json' })

  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: 'Parisa backup' })
      await updateSettings({ lastBackupAt: Date.now() })
      return 'shared'
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err
      // fall through to download
    }
  }

  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  await updateSettings({ lastBackupAt: Date.now() })
  return 'downloaded'
}

export interface ImportResult {
  categories: number
  expenses: number
  income: number
}

function isBackup(v: unknown): v is BackupFile {
  if (!v || typeof v !== 'object') return false
  const b = v as Record<string, unknown>
  return b.app === 'parisa' && typeof b.version === 'number' && !!b.data
}

/** Replace all local data with the contents of a backup file. */
export async function importBackup(text: string): Promise<ImportResult> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('That file is not valid JSON.')
  }
  if (!isBackup(parsed)) throw new Error('That doesn’t look like a Parisa backup.')

  const {
    categories,
    expenses,
    income,
    recurring,
    plans,
    savings,
    cash,
    inbox,
    merchantRules,
    planPayments,
    tabEntries,
    tabSettlements,
    tabTombstones,
    settings,
  } = parsed.data

  await db.transaction(
    'rw',
    [
      db.categories,
      db.expenses,
      db.income,
      db.recurring,
      db.plans,
      db.savings,
      db.cash,
      db.inbox,
      db.merchantRules,
      db.planPayments,
      db.tabEntries,
      db.tabSettlements,
      db.tabTombstones,
      db.settings,
    ],
    async () => {
      await Promise.all([
        db.categories.clear(),
        db.expenses.clear(),
        db.income.clear(),
        db.recurring.clear(),
        db.plans.clear(),
        db.savings.clear(),
        db.cash.clear(),
        db.inbox.clear(),
        db.merchantRules.clear(),
        db.planPayments.clear(),
        db.tabEntries.clear(),
        db.tabSettlements.clear(),
        db.tabTombstones.clear(),
        db.settings.clear(),
      ])
      if (categories?.length) await db.categories.bulkAdd(categories)
      if (expenses?.length) await db.expenses.bulkAdd(expenses)
      if (income?.length) await db.income.bulkAdd(income)
      if (recurring?.length) await db.recurring.bulkAdd(recurring)
      if (plans?.length) await db.plans.bulkAdd(plans)
      if (savings?.length) await db.savings.bulkAdd(savings)
      if (cash?.length) await db.cash.bulkAdd(cash)
      if (inbox?.length) await db.inbox.bulkAdd(inbox)
      if (merchantRules?.length) await db.merchantRules.bulkAdd(merchantRules)
      if (planPayments?.length) await db.planPayments.bulkAdd(planPayments)
      if (tabEntries?.length) await db.tabEntries.bulkAdd(tabEntries)
      if (tabSettlements?.length) await db.tabSettlements.bulkAdd(tabSettlements)
      if (tabTombstones?.length) await db.tabTombstones.bulkAdd(tabTombstones)
      if (settings?.length) await db.settings.bulkAdd(settings)
    },
  )

  return {
    categories: categories?.length ?? 0,
    expenses: expenses?.length ?? 0,
    income: income?.length ?? 0,
  }
}

/** Wipe everything and re-seed from scratch. Also drops the sync pairing. */
export async function wipeAll(): Promise<void> {
  await db.transaction(
    'rw',
    [
      db.categories,
      db.expenses,
      db.income,
      db.recurring,
      db.plans,
      db.savings,
      db.cash,
      db.inbox,
      db.merchantRules,
      db.planPayments,
      db.tabEntries,
      db.tabSettlements,
      db.tabTombstones,
      db.syncState,
      db.settings,
    ],
    async () => {
      await Promise.all([
        db.categories.clear(),
        db.expenses.clear(),
        db.income.clear(),
        db.recurring.clear(),
        db.plans.clear(),
        db.savings.clear(),
        db.cash.clear(),
        db.inbox.clear(),
        db.merchantRules.clear(),
        db.planPayments.clear(),
        db.tabEntries.clear(),
        db.tabSettlements.clear(),
        db.tabTombstones.clear(),
        db.syncState.clear(),
        db.settings.clear(),
      ])
    },
  )
}
