export function aiProviderName(provider?: string | null) {
  switch (provider) {
    case 'polza': return 'Polza AI'
    case 'openrouter': return 'OpenRouter'
    case 'runpod': return 'Runpod'
    case 'ollama': return 'Ollama'
    default: return provider || null
  }
}
