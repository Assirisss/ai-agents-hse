import { z } from 'zod'

export type CompletionInput = { system: string; text: string; image?: string; schema: Record<string, unknown> }
export type CompletionOutput = { text: string; model: string; promptTokens: number | null; completionTokens: number | null; delayMs: number | null; executionMs: number | null }
export interface HealthCompletion { readonly model: string; complete(input: CompletionInput, signal: AbortSignal): Promise<CompletionOutput> }

export const completionEnvelope = z.object({
  model: z.string().optional(),
  choices: z.array(z.object({
    finish_reason: z.string().nullable().optional(),
    message: z.object({ content: z.string().min(1).max(40000) }),
  })).length(1),
  usage: z.object({ prompt_tokens: z.number().int().nonnegative(), completion_tokens: z.number().int().nonnegative() }).optional(),
})

/** Keep the wire schema within model limits. The original Zod schema still validates every reply. */
export function compactHealthSchema(schema: z.ZodType) {
  const output = z.toJSONSchema(schema, {
    override: ({ jsonSchema }) => {
      for (const key of ['minItems', 'maxItems', 'minLength', 'maxLength', 'minimum', 'maximum',
        'exclusiveMinimum', 'exclusiveMaximum', 'pattern', 'format']) delete jsonSchema[key]
    },
  })
  delete output.$schema
  return output
}

export function completionRequest(input: CompletionInput, model: string) {
  const content = input.image ? [{ type: 'text', text: input.text }, { type: 'image_url', image_url: { url: input.image } }] : input.text
  return {
    model, messages: [{ role: 'system', content: input.system }, { role: 'user', content }], temperature: 0, max_tokens: 3000, stream: false,
    response_format: { type: 'json_schema', json_schema: { name: 'health_draft', strict: true, schema: input.schema } },
  }
}
