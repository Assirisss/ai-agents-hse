// Connector diagnostics are also used by the Russian UI. Translate them at report rendering.
export function englishGap(message: string): string {
  if (!/[а-яё]/iu.test(message)) return message
  const messages: [RegExp, string][] = [
    [/^Источник (\w+) недоступен/u, 'The $1 source was unavailable.'],
    [/^Для (\w+) нет результата в кэше/u, 'No cached $1 results were available at quick depth.'],
    [/Недоступна RSS-лента (.+)\./u, 'RSS feed unavailable: $1.'],
    [/Недоступна лента (.+)\./u, 'Feed unavailable: $1.'],
    [/Планировщик/u, 'The planner was unavailable. The answer uses retrieved evidence.'],
    [/Уточните параметры/u, 'Specify a supported period or filter for the calculation.'],
    [/Для расчёта нужен/u, 'The required module or filter is unavailable.'],
    [/В снимке нет/u, 'The snapshot does not contain the requested calculation.'],
    [/Уточнение не дало/u, 'The additional search did not return accessible evidence.'],
    [/Модель не вернула/u, 'The model did not return a verifiable answer.'],
    [/Нет проверенного/u, 'No verified answer was found.'],
    [/Истёк общий/u, 'The research deadline was reached.'],
    [/сохранен|сохранить|записать/u, 'The knowledge-base save could not be completed.'],
    [/собрать RSS/u, 'RSS collection failed.'],
    [/не настроены RSS/u, 'No RSS feeds are configured for this domain.'],
    [/В выборке нет тем/u, 'No matching topic had publications during the current window.'],
    [/Бюджета/u, 'The search budget covered only part of the plan.'],
    [/Google News/u, 'Web search used the Google News fallback.'],
    [/Crossref недоступен/u, 'Crossref was unavailable. Only OpenAlex results were available.'],
    [/OpenAlex недоступен/u, 'OpenAlex was unavailable. Only Crossref results were available.'],
  ]
  for (const [pattern, translation] of messages) {
    const match = pattern.exec(message)
    if (match) return translation.replace('$1', match[1] || '')
  }
  return 'A selected source could not provide additional evidence.'
}
