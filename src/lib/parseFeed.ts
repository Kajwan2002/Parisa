import type { DateStr } from './dates'

// ------------------------------------------------------------------------- //
// Reading a file of payments: either the little CSV the iPhone shortcut
// appends to on every Apple Pay tap, or a statement exported from a bank.
//
// Everything here is pure — text in, rows out — so it can be tested on its own
// and can never touch the database. Nothing is trusted: a file is data, the
// columns are guessed, and anything that doesn't parse is counted and dropped
// rather than turned into a wrong expense.
// ------------------------------------------------------------------------- //

export interface FeedRow {
  date: DateStr
  /** cents, always positive — money that left you */
  amount: number
  /** what it was: merchant, and the purpose line when the bank gives one */
  description: string
}

export type FeedFormat = 'wallet' | 'bank'

export interface FeedParse {
  rows: FeedRow[]
  format: FeedFormat
  /** money coming *in*, left alone: income is yours to enter */
  skippedIncoming: number
  /** lines that could not be read as a payment at all */
  skippedUnreadable: number
  /** set when the file made no sense as a list of payments */
  error: string | null
}

/* ------------------------------- numbers -------------------------------- */

/**
 * Is `sep` grouping digits rather than marking the decimals? "1.234" and
 * "1.234.567" are thousands; "32.40" is not.
 */
function isGrouping(value: string, sep: string): boolean {
  const parts = value.split(sep)
  if (parts.length < 2) return false
  if (!parts.slice(1).every((p) => p.length === 3)) return false
  // a grouped number never starts with a zero: "0.125" is a fraction, not 125
  if (parts[0].length === 0 || parts[0].startsWith('0')) return false
  return parts[0].length <= 3
}

/**
 * Cents from whatever the file calls a number: "32,40", "1.234,56", "1,234.56",
 * "-32.40", "32,40-", "(32.40)", "€ 32,40", "32.40 EUR". Null when it isn't one.
 */
export function parseAmount(raw: string): number | null {
  let s = (raw ?? '').trim()
  if (!s) return null

  let negative = false
  if (/^\(.*\)$/.test(s)) {
    negative = true
    s = s.slice(1, -1)
  }
  s = s
    .replace(/[€$£¥]/g, '')
    .replace(/\b(eur|usd|gbp|chf|euro)\b/gi, '')
    .replace(/[\s\u00a0'’]/g, '')
  // some exports put the sign at the end
  if (s.endsWith('-')) {
    negative = true
    s = s.slice(0, -1)
  } else if (s.endsWith('+')) {
    s = s.slice(0, -1)
  }
  if (s.startsWith('-')) {
    negative = true
    s = s.slice(1)
  } else if (s.startsWith('+')) {
    s = s.slice(1)
  }
  if (!/^\d[\d.,]*$/.test(s)) return null

  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  let decimal = ''
  if (lastComma >= 0 && lastDot >= 0) {
    decimal = lastComma > lastDot ? ',' : '.'
  } else if (lastComma >= 0) {
    decimal = isGrouping(s, ',') ? '' : ','
  } else if (lastDot >= 0) {
    decimal = isGrouping(s, '.') ? '' : '.'
  }

  let whole = s
  let fraction = ''
  if (decimal) {
    const at = s.lastIndexOf(decimal)
    whole = s.slice(0, at)
    fraction = s.slice(at + 1)
  }
  whole = whole.replace(/[.,]/g, '')
  if (!/^\d*$/.test(whole) || !/^\d*$/.test(fraction)) return null
  if (whole === '' && fraction === '') return null

  // keep it in integers: floats lose cents
  let cents = Number(whole || '0') * 100
  if (fraction.length === 0) {
    /* whole euros */
  } else if (fraction.length === 1) {
    cents += Number(fraction) * 10
  } else {
    cents += Number(fraction.slice(0, 2))
    if (fraction.length > 2 && Number(fraction[2]) >= 5) cents += 1
  }
  if (!Number.isFinite(cents)) return null
  return negative ? -cents : cents
}

/* -------------------------------- dates --------------------------------- */

function validDate(y: number, m: number, d: number): DateStr | null {
  if (y < 1970 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null
  // reject the 31st of a 30-day month, and 29 Feb outside a leap year
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  if (d > last) return null
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function fullYear(n: number): number {
  return n >= 100 ? n : n + 2000
}

const MONTHS: Record<string, number> = {
  // the phone writes the month out in words, in whatever language it is set to
  januar: 1, january: 1, jan: 1,
  februar: 2, february: 2, feb: 2,
  marz: 3, march: 3, mar: 3, mrz: 3,
  april: 4, apr: 4,
  mai: 5, may: 5,
  juni: 6, june: 6, jun: 6,
  juli: 7, july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sept: 9, sep: 9,
  oktober: 10, october: 10, okt: 10, oct: 10,
  november: 11, nov: 11,
  dezember: 12, december: 12, dez: 12, dec: 12,
}

function monthFromWord(word: string): number | null {
  const w = word
    .toLowerCase()
    .replace(/[äà]/g, 'a')
    .replace(/[öó]/g, 'o')
    .replace(/[üú]/g, 'u')
    .replace(/[^a-z]/g, '')
  return MONTHS[w] ?? null
}

/**
 * A date from a cell. Numeric forms — "2026-12-08", "08.12.2026", "8.12.26",
 * "08/12/2026" — and the written-out ones the Shortcuts automation produces,
 * "19. Dezember 2026" or "December 19, 2026", in German or English. Any time
 * after the date is ignored, as is a weekday in front of it. Day-first where
 * it's ambiguous, which is what European statements use.
 */
export function parseDateCell(raw: string): DateStr | null {
  let s = (raw ?? '').trim()
  if (!s) return null
  // drop any clock time, a leading weekday, and trailing punctuation
  s = s
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?\s*([AaPp]\.?[Mm]\.?)?/g, ' ')
    .replace(/^[A-Za-zÄÖÜäöüß]+,\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    // "19. Dezember 2026 um 12:55" leaves a dangling "um" once the time is gone
    .replace(/\s+(um|at|uhr|clock|o'clock)\s*$/i, '')
    .replace(/[,;.]+$/, '')
    .trim()
  if (!s) return null

  const first = s.split(/[\sT]/)[0]

  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(first)
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]))

  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(first)
  if (m) {
    const a = Number(m[1])
    const b = Number(m[2])
    const year = fullYear(Number(m[3]))
    if (a > 12 && b <= 12) return validDate(year, b, a)
    if (b > 12 && a <= 12) return validDate(year, a, b)
    return validDate(year, b, a) // day first
  }

  // "19. Dezember 2026" / "19 December 2026"
  m = /^(\d{1,2})\.?\s+([A-Za-zÄÖÜäöüß]+)\.?\s+(\d{2,4})$/.exec(s)
  if (m) {
    const month = monthFromWord(m[2])
    if (month) return validDate(fullYear(Number(m[3])), month, Number(m[1]))
  }

  // "December 19, 2026" / "Dez 19 2026"
  m = /^([A-Za-zÄÖÜäöüß]+)\.?\s+(\d{1,2}),?\s+(\d{2,4})$/.exec(s)
  if (m) {
    const month = monthFromWord(m[1])
    if (month) return validDate(fullYear(Number(m[3])), month, Number(m[2]))
  }

  return null
}

/* --------------------------------- csv ---------------------------------- */

/** Split delimited text into rows, honouring "quoted, fields" and "" escapes. */
export function splitDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let atFieldStart = true

  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          quoted = false
        }
      } else {
        field += c
      }
      continue
    }
    if (c === '"' && atFieldStart) {
      quoted = true
      atFieldStart = false
    } else if (c === delim) {
      row.push(field)
      field = ''
      atFieldStart = true
    } else if (c === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      atFieldStart = true
    } else if (c !== '\r') {
      field += c
      atFieldStart = false
    }
  }
  row.push(field)
  rows.push(row)

  return rows
    .map((r) => r.map((f) => f.trim()))
    .filter((r) => r.some((f) => f !== ''))
}

const DELIMITERS = [';', ',', '\t', '|']

/** Pick the separator that carves the file into the most consistent columns. */
export function detectDelimiter(text: string): string {
  const sample = text.split('\n').slice(0, 30).join('\n')
  let best = ';'
  let bestScore = 0
  for (const d of DELIMITERS) {
    const rows = splitDelimited(sample, d)
    if (rows.length === 0) continue
    const counts = new Map<number, number>()
    for (const r of rows) counts.set(r.length, (counts.get(r.length) ?? 0) + 1)
    let modal = 0
    let modalRows = 0
    for (const [len, n] of counts) {
      if (n > modalRows || (n === modalRows && len > modal)) {
        modal = len
        modalRows = n
      }
    }
    if (modal < 2) continue
    const score = modal * (modalRows / rows.length)
    if (score > bestScore) {
      bestScore = score
      best = d
    }
  }
  return best
}

/* ------------------------------- columns -------------------------------- */

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[äÄ]/g, 'a')
    .replace(/[öÖ]/g, 'o')
    .replace(/[üÜ]/g, 'u')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]/g, '')

const DATE_HEADS = [
  'buchungstag',
  'buchungsdatum',
  'valutadatum',
  'valuta',
  'wertstellung',
  'datum',
  'date',
  'transactiondate',
  'bookingdate',
  'postingdate',
  'belegdatum',
]
const AMOUNT_HEADS = [
  'betrag',
  'amount',
  'umsatz',
  'summe',
  'value',
  'wert',
  'soll',
  'haben',
]
const TEXT_HEADS = [
  'verwendungszweck',
  'buchungstext',
  'beschreibung',
  'description',
  'merchant',
  'payee',
  'empfanger',
  'beguenstigter',
  'begunstigter',
  'auftraggeber',
  'zahlungsempfanger',
  'zahlungsbeteiligter',
  'name',
  'text',
  'reference',
  'referenz',
  'details',
  'vorgang',
  'transaktion',
]

function headerIndex(cells: string[], names: string[]): number {
  // exact match wins over a header that merely contains the word
  for (let i = 0; i < cells.length; i++) {
    if (names.includes(norm(cells[i]))) return i
  }
  for (let i = 0; i < cells.length; i++) {
    const n = norm(cells[i])
    if (n && names.some((name) => n.includes(name))) return i
  }
  return -1
}

interface Columns {
  date: number
  amount: number
  /** every column that reads like words, in file order */
  text: number[]
}

/** Work out which columns hold what, from the header when there is one. */
function columnsFromHeader(cells: string[]): Columns | null {
  const date = headerIndex(cells, DATE_HEADS)
  const amount = headerIndex(cells, AMOUNT_HEADS)
  if (date < 0 || amount < 0 || date === amount) return null
  const text: number[] = []
  for (let i = 0; i < cells.length; i++) {
    if (i === date || i === amount) continue
    const n = norm(cells[i])
    if (n && TEXT_HEADS.some((name) => n.includes(name))) text.push(i)
  }
  return { date, amount, text }
}

/** No header: decide from the shape of the data itself. */
function columnsFromBody(rows: string[][]): Columns | null {
  const width = Math.max(...rows.map((r) => r.length))
  const dateScore: number[] = []
  const amountScore: number[] = []
  const textScore: number[] = []

  for (let c = 0; c < width; c++) {
    let dates = 0
    let amounts = 0
    let words = 0
    let seen = 0
    for (const r of rows) {
      const cell = r[c]
      if (cell == null || cell === '') continue
      seen++
      if (parseDateCell(cell)) dates++
      else if (parseAmount(cell) !== null) amounts++
      else if (/[a-zA-Z]/.test(cell)) words++
    }
    const n = Math.max(1, seen)
    dateScore[c] = dates / n
    amountScore[c] = amounts / n
    textScore[c] = words / n
  }

  const date = dateScore.findIndex((s) => s >= 0.6)
  if (date < 0) return null
  let amount = -1
  for (let c = 0; c < width; c++) {
    if (c === date) continue
    if (amountScore[c] >= 0.6 && (amount < 0 || amountScore[c] > amountScore[amount])) amount = c
  }
  if (amount < 0) return null
  const text: number[] = []
  for (let c = 0; c < width; c++) {
    if (c !== date && c !== amount && textScore[c] >= 0.5) text.push(c)
  }
  return { date, amount, text }
}

/* -------------------------------- parsing -------------------------------- */

function cleanText(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, 140)
}

/**
 * Read a file of payments.
 *
 * The shortcut's own file is recognised by its header and writes payments as
 * positive numbers. A bank export is the other way round: money out is
 * negative, and incoming money is left alone rather than guessed at — unless
 * the file has no negative amounts at all, which is what a card statement looks
 * like, where every line is a charge.
 */
export function parseFeed(text: string): FeedParse {
  const empty: FeedParse = {
    rows: [],
    format: 'bank',
    skippedIncoming: 0,
    skippedUnreadable: 0,
    error: null,
  }
  const clean = (text ?? '').replace(/^\uFEFF/, '')
  if (!clean.trim()) return { ...empty, error: 'That file is empty.' }

  const delim = detectDelimiter(clean)
  const rows = splitDelimited(clean, delim)
  if (rows.length === 0) return { ...empty, error: 'That file is empty.' }

  // a header is only a header if it names at least a date and an amount
  let headerAt = -1
  let columns: Columns | null = null
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const found = columnsFromHeader(rows[i])
    if (found) {
      headerAt = i
      columns = found
      break
    }
  }

  const body = headerAt >= 0 ? rows.slice(headerAt + 1) : rows
  if (!columns) columns = columnsFromBody(body)
  if (!columns) {
    return {
      ...empty,
      error: 'Could not find a date and an amount in that file.',
    }
  }

  // the shortcut writes "date,amount,merchant,card"; a bank never does
  const head = headerAt >= 0 ? rows[headerAt].map(norm) : []
  const format: FeedFormat =
    head.includes('merchant') && head.includes('amount') && head.includes('date')
      ? 'wallet'
      : 'bank'

  interface Draft {
    date: DateStr
    amount: number
    description: string
  }
  const drafts: Draft[] = []
  let skippedUnreadable = 0

  for (const r of body) {
    const date = parseDateCell(r[columns.date] ?? '')
    const amount = parseAmount(r[columns.amount] ?? '')
    if (!date || amount === null || amount === 0) {
      skippedUnreadable++
      continue
    }
    const pieces: string[] = []
    const seen = new Set<string>()
    for (const c of columns.text) {
      const piece = cleanText(r[c] ?? '')
      const key = piece.toLowerCase()
      if (piece && !seen.has(key)) {
        seen.add(key)
        pieces.push(piece)
      }
    }
    drafts.push({
      date,
      amount,
      description: cleanText(pieces.join(' · ')) || 'Payment',
    })
  }

  if (drafts.length === 0) {
    return {
      ...empty,
      format,
      skippedUnreadable,
      error: 'No payments could be read from that file.',
    }
  }

  const anyNegative = drafts.some((d) => d.amount < 0)
  // wallet file: every line is a payment. bank file: money out is negative,
  // unless nothing is, in which case the file only lists charges anyway.
  const outgoing = (amount: number) =>
    format === 'wallet' || !anyNegative ? Math.abs(amount) : amount < 0 ? -amount : 0

  const out: FeedRow[] = []
  let skippedIncoming = 0
  for (const d of drafts) {
    const amount = outgoing(d.amount)
    if (amount <= 0) {
      skippedIncoming++
      continue
    }
    out.push({ date: d.date, amount, description: d.description })
  }

  return {
    rows: out.sort((a, b) => a.date.localeCompare(b.date)),
    format,
    skippedIncoming,
    skippedUnreadable,
    error: out.length === 0 ? 'That file only had money coming in.' : null,
  }
}
