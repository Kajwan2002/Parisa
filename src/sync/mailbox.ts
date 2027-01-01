// The transport: one box in Firestore, two documents, each side writing only its own.
// It talks to Firestore's web API directly, so there is no SDK to ship, no server of
// our own and no account to make: each device signs in anonymously by itself.
//
// The box lives at journals/c<32 hex>/tab/… because that is the path the project's
// rules open to any signed-in device that knows the id (they were written for the
// journal app, which shares the project). The id is unguessable, nothing can list
// them, and what is inside is encrypted before it gets here (see crypto.ts).

/** Not a secret: a Firebase web key ships in every copy of an app. The rules do the guarding. */
const PROJECT = {
  id: 'marginalia-753d2',
  key: 'AIzaSyAZhFZYq2WZBYm3_0JhyUQyKl5-gB_5fek',
}
const DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT.id}/databases/(default)/documents`
const SIGN_UP = `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${PROJECT.key}`
const REFRESH = `https://securetoken.googleapis.com/v1/token?key=${PROJECT.key}`
const DEVICE_KEY = 'shared-tab-device'

export type SyncErrorKind = 'auth' | 'missing' | 'rate' | 'network' | 'other'

export class SyncError extends Error {
  kind: SyncErrorKind
  constructor(kind: SyncErrorKind, message: string) {
    super(message)
    this.name = 'SyncError'
    this.kind = kind
  }
}

export interface BoxFiles {
  [name: string]: string
}

export interface ReadResult {
  status: 'ok' | 'unchanged'
  files: BoxFiles
  /** changes whenever either document does */
  version: string | null
}

export interface MailboxApi {
  read(boxId: string, version: string | null): Promise<ReadResult>
  writeFile(boxId: string, name: string, content: string): Promise<void>
}

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { cache: 'no-store', ...init })
  } catch {
    throw new SyncError('network', 'No connection — will sync when you’re back online.')
  }
}

function fail(res: Response): SyncError {
  if (res.status === 429) return new SyncError('rate', 'The mailbox is busy — syncing again shortly.')
  if (res.status === 401 || res.status === 403) {
    return new SyncError('auth', 'The mailbox refused this phone.')
  }
  return new SyncError('other', `The mailbox isn’t answering (${res.status}).`)
}

/* ---------------------------- anonymous sign-in --------------------------- */

let pass: { token: string; until: number } | null = null
let signingIn: Promise<string> | null = null

/** the sign-in this device already has, so it doesn't make a new one every time */
function remembered(): string | null {
  try {
    return localStorage.getItem(DEVICE_KEY)
  } catch {
    return null
  }
}
function remember(refreshToken: string) {
  try {
    localStorage.setItem(DEVICE_KEY, refreshToken)
  } catch {
    // no storage: it signs in afresh next time
  }
}

async function signIn(): Promise<string> {
  const keep = (token: string, refreshToken: string, seconds: string) => {
    remember(refreshToken)
    pass = { token, until: Date.now() + (Number(seconds) - 120) * 1000 }
    return token
  }
  const old = remembered()
  if (old) {
    const res = await request(REFRESH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: old }).toString(),
    })
    if (res.ok) {
      const j = (await res.json()) as { id_token: string; refresh_token: string; expires_in: string }
      return keep(j.id_token, j.refresh_token, j.expires_in)
    }
    // 400 means this sign-in no longer exists, and a new one is just as good
    if (res.status !== 400) throw fail(res)
  }
  const res = await request(SIGN_UP, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnSecureToken: true }),
  })
  if (!res.ok) throw fail(res)
  const j = (await res.json()) as { idToken: string; refreshToken: string; expiresIn: string }
  return keep(j.idToken, j.refreshToken, j.expiresIn)
}

async function token(): Promise<string> {
  if (pass && pass.until > Date.now()) return pass.token
  signingIn ??= signIn().finally(() => {
    signingIn = null
  })
  return signingIn
}

async function authed(url: string, init: RequestInit = {}): Promise<Response> {
  const go = async () =>
    request(url, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` },
    })
  let res = await go()
  if (res.status === 401) {
    // expired early (the phone's clock can be off): sign in again, once
    pass = null
    res = await go()
  }
  if (!res.ok) throw fail(res)
  return res
}

/* --------------------------------- the box -------------------------------- */

interface FireDoc {
  name: string
  fields?: { data?: { stringValue?: string } }
  updateTime: string
}

const firestore: MailboxApi = {
  async read(boxId, version) {
    const res = await authed(`${DOCS}/journals/${boxId}/tab`)
    const docs = ((await res.json()) as { documents?: FireDoc[] }).documents ?? []
    if (docs.length === 0) {
      throw new SyncError('missing', 'There’s no shared tab behind this code. Copy the whole code again.')
    }
    const now = docs.map((d) => `${d.name.split('/').pop()}@${d.updateTime}`).sort().join()
    if (now === version) return { status: 'unchanged', files: {}, version }
    const files: BoxFiles = {}
    for (const d of docs) files[d.name.split('/').pop()!] = d.fields?.data?.stringValue ?? ''
    return { status: 'ok', files, version: now }
  },

  async writeFile(boxId, name, content) {
    await authed(`${DOCS}/journals/${boxId}/tab/${name}`, {
      method: 'PATCH',
      body: JSON.stringify({ fields: { data: { stringValue: content } } }),
    })
  },
}

let api: MailboxApi = firestore

/** Swap the transport — used by the in-browser self-test in dev builds. */
export function setMailboxApi(next: MailboxApi | null): void {
  api = next ?? firestore
}

export const mailbox: MailboxApi = {
  read: (...a) => api.read(...a),
  writeFile: (...a) => api.writeFile(...a),
}
