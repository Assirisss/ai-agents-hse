import { setTimeout as delay } from 'node:timers/promises'

export async function retryTransient<T>(action: () => Promise<T>, signal: AbortSignal, maxRetries = 2) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try { return await action() }
    catch (error) {
      if (attempt >= maxRetries || !(error instanceof Error && /\bHTTP (429|5\d\d)\b/.test(error.message))) throw error
      await delay(120 * 2 ** attempt + Math.random() * 100, undefined, { signal })
    }
  }
}
