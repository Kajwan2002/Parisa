import { fromB64url } from './crypto'
import { MY_SIDE, SIDE_APP, type Side } from './side'

const PREFIX = 'PARISATAB2.'
const te = new TextEncoder()

/** The code is only the key and who made it. Where the box is follows from the key. */
export interface Pairing {
  key: string
  /** the side of the phone that generated this code */
  side: Side
}

export function encodePairing(p: Pairing): string {
  return `${PREFIX}${p.side}.${p.key}`
}

/** The box's id: a one-way hash, so knowing where the box is doesn't help to read it. */
export async function boxIdFor(key: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(`shared-tab-box:${key}`)))
  return 'c' + [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Decode a pairing code and refuse the one mistake that would silently corrupt
 * every balance: both phones claiming to be the same person.
 */
export function decodePairing(raw: string): Pairing {
  const code = raw.trim().replace(/\s+/g, '')
  if (!code) throw new Error('Paste the pairing code first.')
  if (code.startsWith('PARISATAB1.')) {
    throw new Error('That’s a code from an older version. Make a new one on the other phone.')
  }
  if (!code.startsWith(PREFIX)) throw new Error('That doesn’t look like a pairing code.')

  const [side, key, ...rest] = code.slice(PREFIX.length).split('.')
  let whole = false
  try {
    whole = fromB64url(key ?? '').length === 32
  } catch {
    // not even base64
  }
  if ((side !== 'her' && side !== 'him') || !whole || rest.length > 0) {
    throw new Error('That pairing code is damaged — copy it again.')
  }

  if (side === MY_SIDE) {
    throw new Error(
      `This code was made by ${SIDE_APP[side]}, and this is also ${SIDE_APP[MY_SIDE]}. ` +
        'Set sync up on one phone and join from the other.',
    )
  }
  return { key, side }
}
