export function safeExternalUrl(value: string) {
  try {
    const url = new URL(value)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.href
  } catch { /* Links without an absolute URL are plain text. */ }
}
