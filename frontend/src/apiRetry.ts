/**
 * Makes `/api` reads survive a backend restart. GET and HEAD requests that fail on the
 * network, get a gateway error or get Vite's empty proxy error are retried with growing
 * pauses (about 30 s in all). Writes are left to the caller, since repeating one may
 * apply it twice.
 *
 * When the server answers again after a failure, `api:online` is dispatched on window,
 * so pages that showed an error can load again without a reload.
 */
export const API_ONLINE = 'api:online'
export const API_OFFLINE = 'api:offline'

const delays = [500, 1000, 2000, 4000, 8000, 8000, 8000]
let offline = false

function isApi(input: RequestInfo | URL) {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const url = new URL(raw, window.location.href)
  return url.origin === window.location.origin && url.pathname.startsWith('/api/')
}

/** A gateway error, or the empty text 500 Vite sends when the backend is down. Our own errors are JSON. */
function isOutage(response: Response) {
  if ([502, 503, 504].includes(response.status)) return true
  return response.status === 500 && !(response.headers.get('content-type') ?? '').includes('json')
}

function wait(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, ms)
    function abort() { clearTimeout(timer); reject(signal!.reason) }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

function markOnline() {
  if (!offline) return
  offline = false
  window.dispatchEvent(new Event(API_ONLINE))
}
function markOffline() {
  if (offline) return
  offline = true
  window.dispatchEvent(new Event(API_OFFLINE))
}

export function installApiRetry() {
  const original = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const signal = init?.signal ?? (input instanceof Request ? input.signal : null)
    if (!isApi(input)) return original(input, init)
    const retryable = method === 'GET' || method === 'HEAD'
    for (let attempt = 0; ; attempt += 1) {
      const last = !retryable || attempt >= delays.length
      try {
        const response = await original(input instanceof Request ? input.clone() : input, init)
        if (!isOutage(response)) { markOnline(); return response }
        markOffline()
        if (last) return response
      } catch (error) {
        if (signal?.aborted) throw error
        markOffline()
        if (last) throw error
      }
      await wait(delays[attempt], signal)
    }
  }
  // Ask the server again as soon as the computer is back online or the tab is shown.
  window.addEventListener('online', () => { if (offline) void probe() })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && offline) void probe() })
  async function probe() {
    try { if ((await original('/api/health', { cache: 'no-store' })).ok) markOnline() } catch { /* still offline */ }
  }
  // While the server is away, check every 5 s so pages recover on their own.
  setInterval(() => { if (offline) void probe() }, 5000)
}
