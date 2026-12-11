import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ResearchDepth, SourceSelection } from '../../../../shared/research'
import type { TrendProfile } from '../../../../shared/trends'
import { availableSource, errorMessage, interestProfile, type Capabilities } from './api'
import { DomainField, RequestError } from './Controls'
import { Icon } from './icons'
import { Drawer, Popup } from './Overlays'
import type { Settings } from './settings'
import { sourceNames } from './labels'

const depths: Record<ResearchDepth, [string, string]> = {
  quick: ['Быстро', 'Документы и сохранённые результаты'],
  standard: ['Обычно', 'Поиск и чтение основных источников'],
  deep: ['Глубоко', 'Больше источников и перекрёстных проверок'],
}
const groups: SourceSelection[][] = [['knowledge', 'modules', 'graph', 'memory'], ['web', 'news', 'papers', 'rss']]
export function QuestionInput({ label, value, change, send, inputRef, disabled }: {
  label: string; value: string; change: (text: string) => void; send: () => void; inputRef?: RefObject<HTMLTextAreaElement | null>; disabled?: boolean
}) {
  const internal = useRef<HTMLTextAreaElement>(null)
  const ref = inputRef ?? internal
  useLayoutEffect(() => {
    if (!ref.current) return
    ref.current.style.height = 'auto'
    ref.current.style.height = Math.min(185, ref.current.scrollHeight) + 'px'
  }, [value, ref])
  return <textarea ref={ref} rows={1} maxLength={500} aria-label={label} placeholder={label} disabled={disabled}
    value={value} onChange={e => change(e.target.value)} onKeyDown={e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
    }}/>
}

export function SendButton({ disabled, label = 'Начать исследование' }: { disabled: boolean; label?: string }) {
  return <button type="submit" className="rs-send" aria-label={label} title={label} disabled={disabled}><Icon name="send" size={20}/></button>
}

interface Props {
  text: string; changeText: (s: string) => void; inputRef: RefObject<HTMLTextAreaElement | null>; submit: () => void
  depth: ResearchDepth; changeDepth: (depth: ResearchDepth) => void
  sources: SourceSelection[]; toggle: (id: SourceSelection) => void; capabilities?: Capabilities
  chooseSources?: boolean; documents: (pick: boolean) => void; settings: () => void
}
export function Composer(p: Props) {
  const names = p.sources.map(id => id === 'knowledge' ? 'Документы' : sourceNames[id])
  const selection = names.length > 2 ? names[0] + ' +' + (names.length - 1) : names.join(' + ')
  return <form className="rs-composer" onSubmit={e => { e.preventDefault(); p.submit() }}>
    <QuestionInput label="Задайте вопрос или укажите тему…" value={p.text} change={p.changeText} send={p.submit} inputRef={p.inputRef}/>
    <div className="rs-toolbar">
      <Popup label="Добавить" className="rs-add" trigger={<Icon name="plus" size={19}/>}>{close => <>
        <button type="button" onClick={() => { close(); p.documents(true) }}><Icon name="upload"/>Загрузить документ</button>
        <button type="button" onClick={() => { close(); p.documents(false) }}><Icon name="library"/>Мои документы</button>
      </>}</Popup>
      <Popup initiallyOpen={p.chooseSources} label={'Источники' + (selection ? ' · ' + selection : '')} className="rs-sources-tool" trigger={<><Icon name="layers"/><span>{selection || 'Источники'}</span><Icon name="down" size={12}/></>}>
        {() => groups.map((group, i) => <fieldset key={i}><legend>{i ? 'Внешние источники' : 'Из профиля'}</legend>
          {group.map(id => {
            const enabled = availableSource(id, p.capabilities)
            return <label className="rs-option" key={id} title={enabled ? undefined : 'Источник недоступен на сервере'}>
              <Icon name={id}/><span>{sourceNames[id]}{!enabled && <small>Недоступен</small>}</span>
              <input type="checkbox" role="switch" aria-label={sourceNames[id]} disabled={!enabled} checked={enabled && p.sources.includes(id)} onChange={() => p.toggle(id)}/>
            </label>
          })}
        </fieldset>)}
      </Popup>
      <Popup label={'Глубина · ' + depths[p.depth][0]} className="rs-depth-tool" trigger={<><Icon name="depth" size={16}/><span>{depths[p.depth][0]}</span><Icon name="down" size={12}/></>}>
        {close => (Object.entries(depths) as [ResearchDepth, [string, string]][]).map(([id, [name, detail]]) =>
          <button type="button" key={id} aria-pressed={p.depth === id} onClick={() => { p.changeDepth(id); close() }}>
            <span>{name}<small>{detail}</small></span>{p.depth === id && <Icon name="check"/>}
          </button>)}
      </Popup>
      <button className="rs-icon rs-settings" type="button" aria-label="Настройки" title="Настройки" onClick={p.settings}><Icon name="settings"/></button>
      <SendButton disabled={!p.text.trim() || !p.sources.length}/>
    </div>
  </form>
}

export function SettingsDrawer({ initial, profile, profileError, provider, updated, close, save }: {
  initial: Settings; profile?: TrendProfile; profileError?: string
  provider: string | null
  updated: (profile: TrendProfile) => void; close: () => void; save: (s: Settings) => void
}) {
  const [draft, setDraft] = useState(initial)
  const [interests, setInterests] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function apply() {
    if (busy) return
    setBusy(true)
    try {
      if (profile && interests !== undefined) {
        const { goals, context, experience, excludedTopics, allowInterestQueries } = profile
        updated(await interestProfile(undefined, { goals, context, experience, excludedTopics, allowInterestQueries,
          interests: interests.split(/[,\n]/).map(s => s.trim()).filter(Boolean) }))
      }
      save(draft)
      close()
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }
  return <Drawer title="Настройки" close={() => { if (!busy) close() }}>
    <form className="rs-stack" onSubmit={e => { e.preventDefault(); void apply() }}>
      <DomainField value={draft.domain} onChange={domain => setDraft({ ...draft, domain })}/>
      <label className="rs-field">Формат ответа<select value={draft.output} onChange={e => setDraft({ ...draft, output: e.target.value as Settings['output'] })}>
        <option value="brief">Краткий ответ</option><option value="facts">Список фактов</option><option value="report">Подробный отчёт</option>
      </select></label>
      {<label className="rs-field">Окно для вопросов о трендах, дней<input type="number" min={1} max={30} required value={draft.windowDays || ''}
        onChange={e => setDraft({ ...draft, windowDays: Number(e.target.value) })}/></label>}
      <label className="rs-field">Интересы профиля<textarea rows={3} disabled={!profile} placeholder="Темы через запятую"
        value={interests ?? profile?.interests.join(', ') ?? ''} onChange={e => setInterests(e.target.value)}/></label>
      {profileError && <RequestError message={profileError}/>}
      <label className="rs-option rs-privacy"><span>Запоминать исследования<small>Сохранять ответы в истории профиля.</small></span>
        <input type="checkbox" role="switch" checked={draft.remember} onChange={e => setDraft({ ...draft, remember: e.target.checked })}/></label>
      <label className="rs-field">Сохранение источников в базу знаний<select value={draft.saveToKnowledge} disabled={!draft.remember}
        onChange={e => setDraft({ ...draft, saveToKnowledge: e.target.value as Settings['saveToKnowledge'] })}>
        <option value="auto">Автоматически</option><option value="ask">Спрашивать</option><option value="off">Выключено</option>
      </select></label>
      <label className="rs-option rs-privacy"><span>Разрешить отправку личных данных во внешнюю модель<small>
        Включает выдержки из источников профиля. Сам вопрос может передаваться модели{provider && ` через ${provider}`} при любой настройке.
      </small></span>
        <input type="checkbox" role="switch" checked={draft.allowPrivateToModel} onChange={e => setDraft({ ...draft, allowPrivateToModel: e.target.checked })}/></label>
      {error && <RequestError message={error}/>}
      <button className="rs-primary" disabled={busy}>{busy ? 'Сохранение…' : 'Сохранить'}</button>
    </form>
  </Drawer>
}
