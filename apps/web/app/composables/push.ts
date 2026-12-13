/**
 * Web Push in this browser: notifications even when every Tenzi tab is closed. State is shared so the
 * notifications panel, the Account page and the live feed agree.
 */
export function usePush() {
  const supported = useState('push-supported', () => false)
  const permission = useState<NotificationPermission | 'unsupported'>('push-permission', () => 'default')
  const subscribed = useState('push-subscribed', () => false)
  const busy = useState('push-busy', () => false)
  const checked = useState('push-checked', () => false)
  const problem = useState('push-problem', () => '')
  // The worker and its scope sit at the site's base path, so sites sharing a host each have their own.
  const base = normalizeBasePath(useRuntimeConfig().app.baseURL)

  const toBytes = (base64url: string) => {
    const padded = base64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64url.length % 4)) % 4)
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
  }

  /** The service worker registration once it has an active worker (Firefox can be slow to activate a new one). */
  async function registration() {
    const reg = await withTimeout(navigator.serviceWorker.register(joinBasePath(base, '/sw.js'), { scope: base }), 30_000, 'The notification service worker did not start')
    if (reg.active?.state === 'activated') return reg
    const worker = reg.active ?? reg.installing ?? reg.waiting
    if (worker) {
      await withTimeout(
        new Promise<void>((resolve, reject) => {
          if (worker.state === 'activated') return resolve()
          if (worker.state === 'redundant') return reject(new Error('The notification service worker failed to install'))
          worker.addEventListener('statechange', () => {
            if (worker.state === 'activated') resolve()
            else if (worker.state === 'redundant') reject(new Error('The notification service worker failed to install'))
          })
        }),
        30_000,
        'The notification service worker did not activate',
      )
    }
    if (!reg.active) throw new Error('The notification service worker is not active')
    return reg
  }

  const sameKey = (sub: PushSubscription, key: Uint8Array) => {
    const current = sub.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null
    return !!current && current.length === key.length && current.every((b, i) => b === key[i])
  }

  async function syncSubscription() {
    if (import.meta.server) return
    supported.value = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
    permission.value = supported.value ? Notification.permission : 'unsupported'
    if (!supported.value) return (checked.value = true)
    const reg = await navigator.serviceWorker.getRegistration(base)
    let sub = await reg?.pushManager.getSubscription()
    if (reg && sub) {
      // The server's key can change (it is recreated if NUXT_APP_SECRET changes). A subscription made for the old key
      // can't receive anything, so make a new one for the current key while permission is still granted.
      const { publicKey } = await $fetch<{ publicKey: string }>('/api/push/key').catch(() => ({ publicKey: '' }))
      const expected = publicKey ? toBytes(publicKey) : null
      if (expected && sub.options.applicationServerKey && !sameKey(sub, expected)) {
        await sub.unsubscribe().catch(() => {})
        sub = Notification.permission === 'granted' ? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: expected }).catch(() => null) : null
      }
    }
    // Keep the server's copy current (it may have been dropped after the push service expired it).
    if (sub) await $fetch('/api/push/subscriptions', { method: 'POST', body: sub.toJSON() })
    subscribed.value = !!sub
    if (sub) problem.value = ''
  }

  async function refresh() {
    if (import.meta.server || busy.value) return
    try {
      await syncSubscription()
    } catch (error) {
      subscribed.value = false
      problem.value = describePushError(error, 'check')
    } finally {
      checked.value = true
    }
  }

  async function enable() {
    busy.value = true
    problem.value = ''
    let step: PushStep = 'permission'
    try {
      // Ask first, while still inside the click: Firefox only shows the prompt for a direct user action.
      permission.value = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      if (permission.value !== 'granted') {
        problem.value = permission.value === 'denied'
          ? 'Allow notifications for this site in your browser settings, then reload.'
          : 'Permission wasn’t granted. Select Turn on and choose Allow.'
        return false
      }
      step = 'worker'
      const reg = await registration()
      step = 'key'
      const { publicKey } = await $fetch<{ publicKey: string }>('/api/push/key')
      const key = toBytes(publicKey)
      step = 'subscribe'
      let sub = await reg.pushManager.getSubscription()
      // Only replace a known mismatched key. Some browsers don't expose the existing key.
      if (sub?.options.applicationServerKey && !sameKey(sub, key)) {
        await sub.unsubscribe()
        sub = null
      }
      sub ??= await withTimeout(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), 30_000, 'The browser’s push service did not answer')
      step = 'save'
      await $fetch('/api/push/subscriptions', { method: 'POST', body: sub.toJSON() })
      subscribed.value = true
      return true
    } catch (error) {
      problem.value = describePushError(error, step)
      return false
    } finally {
      busy.value = false
    }
  }

  async function disable() {
    busy.value = true
    try {
      const reg = await navigator.serviceWorker.getRegistration(base)
      const sub = await reg?.pushManager.getSubscription()
      if (sub) {
        await $fetch('/api/push/subscriptions', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => {})
        await sub.unsubscribe()
      }
      subscribed.value = false
    } finally {
      busy.value = false
    }
  }

  return { supported, permission, subscribed, busy, checked, problem, refresh, enable, disable }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(message)), ms))])
}

type PushStep = 'check' | 'permission' | 'worker' | 'key' | 'subscribe' | 'save'

/** Keep browser errors separate from HTTP failures; raw messages may contain subscription URLs. */
function describePushError(error: unknown, step: PushStep) {
  const name = error instanceof Error ? error.name : ''
  if (step === 'save' || step === 'key' || (error && typeof error === 'object' && 'statusCode' in error)) {
    const status = error && typeof error === 'object' && 'statusCode' in error ? Number(error.statusCode) : 0
    const action = step === 'key' ? 'load the push key' : 'save this subscription'
    return `Tenzi couldn’t ${action}${status ? ` (HTTP ${status})` : ''}. ${status === 401 ? 'Sign in again.' : 'Check your connection and retry.'}`
  }
  if (name === 'SecurityError') return 'Push needs site storage. Use a regular window and allow site data for Tenzi.'
  if (name === 'NotAllowedError' || step === 'permission') return 'Allow notifications for this site in your browser settings, then reload.'
  if (step === 'worker') return 'The notification service worker couldn’t start. Reload and check that site data is allowed.'
  if (name === 'InvalidStateError') return 'The push subscription is out of date. Reload this page and try again.'
  if (step === 'check') return 'Couldn’t check push notifications. Check site permissions and reload.'
  const service = /Firefox|Zen\//i.test(navigator.userAgent) ? 'Mozilla’s push service' : 'your browser’s push service'
  return `Couldn’t subscribe through ${service}. Check your network and browser push settings, then retry.`
}
