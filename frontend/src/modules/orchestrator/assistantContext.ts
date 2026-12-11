import { createContext, useContext } from 'react'

export const AssistantContext = createContext<((opener?: HTMLElement, prompt?: string) => void) | null>(null)

export function useOpenAssistant() {
  return useContext(AssistantContext)
}
