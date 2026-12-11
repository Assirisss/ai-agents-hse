import { z } from 'zod'
import type { ToolCall, ToolDefinition } from '../trends/planner.js'
import { workoutReplySchema } from './ai-schema.js'
import { compactHealthSchema } from './completion.js'
import { dateSchema, identifier } from './schema.js'

const content = z.string().trim().min(1).max(4000)
const name = z.string().trim().min(1).max(120)
const days = z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)])
const actions = {
  read_day: z.strictObject({ date: dateSchema }),
  read_workouts: z.strictObject({ from: dateSchema, to: dateSchema }),
  read_progress: z.strictObject({ to: dateSchema, days, exerciseId: identifier.optional() }),
  find_exercises: z.strictObject({ query: name.optional() }),
  find_products: z.strictObject({ query: name }),
  prepare_workout: z.strictObject({
    date: dateSchema, mode: z.enum(['record', 'suggest']),
    targetMinutes: z.number().int().min(5).max(180).nullable(),
    workout: workoutReplySchema.shape.workout.extend({ entries: workoutReplySchema.shape.workout.shape.entries.min(1) }),
  }),
  prepare_meal: z.strictObject({
    date: dateSchema, kind: z.enum(['breakfast', 'lunch', 'dinner', 'snack']), name,
    items: z.array(z.strictObject({ productId: identifier, grams: z.number().min(0.01).max(100000) })).min(1).max(20),
  }),
  inspect_photo: z.strictObject({ date: dateSchema, mode: z.enum(['dish', 'label']), kind: z.enum(['breakfast', 'lunch', 'dinner', 'snack']) }),
  research: z.strictObject({ topic: z.enum(['strength', 'cardio', 'protein', 'hydration']) }),
  finish: z.strictObject({ text: content.max(800), factIds: z.array(identifier).max(12) }),
}
type Action = { [K in keyof typeof actions]: { tool: K; args: z.infer<(typeof actions)[K]> } }[keyof typeof actions]
const descriptions: Record<keyof typeof actions, string> = {
  read_day: 'Получить КБЖУ, тренировки и самочувствие за календарный день.',
  read_workouts: 'Прочитать тренировки за период до 90 дней включительно.',
  read_progress: 'Получить проверенные факты и их ID за период, при необходимости по одному упражнению.',
  find_exercises: 'Найти упражнения и их ID в справочнике. Без query возвращает список.',
  find_products: 'Найти продукты по части названия или марки и проверить число совпадений.',
  prepare_workout: 'Подготовить черновик тренировки для проверки пользователем. Завершает ход.',
  prepare_meal: 'Рассчитать порцию в граммах по найденным продуктам и вернуть черновик. Завершает ход.',
  inspect_photo: 'Разобрать приложенное к сообщению фото блюда или этикетки. Завершает ход.',
  research: 'Проверить источники по явно запрошенной публичной теме. Завершает ход.',
  finish: 'Ответить или задать уточняющий вопрос. После чтения дневника выбери ID фактов для ответа.',
}

function toolDefinitions(encode: (schema: z.ZodType) => Record<string, unknown>): ToolDefinition[] {
  return Object.entries(actions).map(([name, schema]) => ({
    name, description: descriptions[name as keyof typeof actions], parameters: encode(schema),
  }))
}
export const coachTools = toolDefinitions(schema => z.toJSONSchema(schema))
export const compactCoachTools = toolDefinitions(compactHealthSchema)

export function parseCoachCall(call: ToolCall): Action {
  if (!Object.hasOwn(actions, call.name)) throw new Error('Неизвестный инструмент')
  const tool = call.name as keyof typeof actions
  const args = typeof call.arguments === 'string' ? JSON.parse(call.arguments) : call.arguments
  return { tool, args: actions[tool].parse(args) } as Action
}

export const coachRequestSchema = z.strictObject({
  message: z.string().trim().max(4000), date: dateSchema,
  history: z.array(z.strictObject({ role: z.enum(['user', 'assistant']), content })).max(12).default([]),
  draftId: z.uuid().optional(), photo: z.string().min(1).max(8 * 1024 * 1024 + 100).optional(),
}).refine(value => Boolean(value.message || value.photo), 'Напишите сообщение или прикрепите фото')
