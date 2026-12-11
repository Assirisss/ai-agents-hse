import type { HealthAiFood, HealthAiWorkout, MealKind, Nutrients } from './health.js'

type DraftBase = { id: string; date: string; savedId: string | null }
export type CoachDraft = DraftBase & (
  | { kind: 'workouts'; workout: HealthAiWorkout; targetMinutes: number | null }
  | { kind: 'meals'; food: HealthAiFood; mealKind: MealKind; nutrition: Nutrients | null; estimated: boolean }
)
export type CoachMessage = { role: 'user' | 'assistant'; content: string }
export type CoachRequest = { message: string; date: string; history?: CoachMessage[]; draftId?: string; photo?: string }
export type CoachStep = { tool: string; label: string }
export type CoachReply = {
  status: 'completed' | 'limited' | 'unavailable'
  text: string
  draft: CoachDraft | null
  sources: { title: string; url: string }[]
  steps: CoachStep[]
  usage: { modelCalls: number; promptTokens: number | null; completionTokens: number | null; costUsd: null }
}
export type CoachEvent = { type: 'progress'; step: CoachStep } | { type: 'result'; reply: CoachReply } | { type: 'error'; error: string }
