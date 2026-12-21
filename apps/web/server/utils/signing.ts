import { deriveSecret } from 'nuxt/server'

/**
 * Signs short strings with HMAC-SHA256 under a key derived from the app secret (NUXT_APP_SECRET). Each `label` has its
 * own key, so a signature made for one purpose is worthless for another. Stateless: works across Workers isolates.
 * `length` cuts the signature (in base64url characters) where space is short; keep at least 22 (132 bits).
 */
export function createSigner(label: string, length = 43) {
  let cached: Promise<CryptoKey> | undefined
  const key = () => {
    cached ??= deriveSecret(label).then((hex) =>
      crypto.subtle.importKey(
        'raw',
        new Uint8Array(hex.match(/../g)!.map((byte) => parseInt(byte, 16))),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      ),
    )
    return cached.catch((error) => {
      cached = undefined
      throw error
    })
  }

  async function sign(message: string) {
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', await key(), new TextEncoder().encode(message)))
    return btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
      .slice(0, length)
  }

  async function verify(message: string, signature: string) {
    return safeEqual(await sign(message), signature)
  }

  return { sign, verify }
}
