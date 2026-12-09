import { useEffect, useState } from 'react'
import { errorMessage, request } from './api'

/** Reload on route changes and when React Activity makes a panel visible again. */
export function useResource<T>(path: string | null) {
  const [version, setVersion] = useState(0)
  const [response, setResponse] = useState<{ path: string; version: number; data?: T; error?: string }>()
  useEffect(() => {
    if (path === null) return
    const controller = new AbortController()
    request<T>(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResponse({ path, version, data })
    }).catch(cause => {
      if (!controller.signal.aborted) setResponse({ path, version, error: errorMessage(cause) })
    })
    return () => controller.abort()
  }, [path, version])
  const current = response?.path === path && response.version === version ? response : undefined
  return { data: current?.data, error: current?.error, loading: path !== null && !current, reload: () => setVersion(v => v + 1) }
}
