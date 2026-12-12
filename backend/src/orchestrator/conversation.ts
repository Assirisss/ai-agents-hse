import type { OrchestratorDomain } from '../../../shared/orchestrator.js'
import type { AgentMessage } from '../trends/planner.js'

type ConversationIntent = 'greeting' | 'capabilities' | 'discussion'

const greeting = /^(?:привет(?:ик)?|здравствуй(?:те)?|добрый день|добрый вечер|hey|hi|hello)$/iu
const capabilities = /^(?:(?:расскажи(?:те)?[, ]+)?что (?:ты )?(?:умеешь|можешь)(?: с?делать)?|(?:чем|как) (?:ты )?можешь (?:мне )?помочь|какие возможности (?:у тебя|ты предлагаешь)|(?:ты (?:можешь|умеешь)|(?:можешь|умеешь) ли ты) искать в интернете|what can you do)$/iu
const discussion = /^(?:а )?(?:(?:можно |можешь )?подробнее|почему(?: (?:именно )?так| ты так (?:решил(?:а)?|считаешь|думаешь))?|поясни|объясни|(?:поясни|объясни|уточни|перескажи) (?:это|(?:свой |твой )?(?:прошлый|предыдущий|последний) ответ)|расскажи об этом подробнее|что (?:это (?:значит|означает)|ты имел(?:а)? в виду))$/iu

export function conversationIntent(message: string, history: AgentMessage[]): ConversationIntent | undefined {
  const text = message.replace(/[.!?…]+$/u, '').trim()
  if (greeting.test(text) || /^как (?:у тебя )?дела$/iu.test(text)) return 'greeting'
  const question = text.replace(/^(?:привет(?:ик)?|здравствуй(?:те)?|добрый день|добрый вечер)(?:[,.!]+\s*|\s+)/iu, '')
  if (capabilities.test(question)) return 'capabilities'
  if (discussion.test(text) && history.slice(-6).some(turn => turn.role === 'assistant' && turn.content.trim())) return 'discussion'
}

const features = {
  planning: 'помочь с задачами и календарём',
  finance: 'разобрать расходы и поступления',
  health: 'помочь с дневником спорта и питания',
  wardrobe: 'подобрать образ из гардероба',
  research: 'искать информацию в интернете и разбирать источники',
} satisfies Record<OrchestratorDomain, string>

export function conversationTurn(intent: ConversationIntent, message: string, history: AgentMessage[], domains: OrchestratorDomain[]) {
  const available = domains.map(domain => features[domain])
  const description = available.length ? 'Могу ' + new Intl.ListFormat('ru', { type: 'conjunction' }).format(available) + '.' : 'Могу обсудить ваш вопрос в чате.'
  const task = intent === 'greeting' ? 'Ответь на приветствие естественно, одной-двумя фразами. Спроси, чем помочь, без перечисления возможностей.' : intent === 'capabilities'
    ? 'Коротко расскажи о перечисленных возможностях. Упомяни поиск в интернете, если он есть в перечне.\nДоступные возможности: ' + description
    : 'Поясни логику предыдущего ответа по истории и сформулируй практический вывод, который из неё следует. Если данных достаточно, ответь сразу. Если ссылка на прошлое непонятна, задай один уточняющий вопрос.'
  const messages: AgentMessage[] = [
    { role: 'system', content: 'Ты — ассистент Graphite. Отвечай по-русски, кратко и естественно. ' + task +
      '\nИстория — контекст разговора. Используй только её факты. Не утверждай, что проверил внешние данные, получил погоду или что-то сохранил.' },
    ...(intent === 'discussion' ? history.slice(-6) : []),
    { role: 'user', content: message },
  ]
  const fallback = intent === 'greeting' ? 'Я на связи. Чем могу помочь?' : intent === 'capabilities' ? description : 'Что именно пояснить в предыдущем ответе?'
  return { messages, fallback }
}
