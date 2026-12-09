import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { OrchestratorDomain, OrchestratorSettings } from '../../../../shared/orchestrator'
import { Icon } from '../research/icons'
import { errorText, getSettings, saveSettings } from './api'
import { domainNames, domains } from './domains'

export default function SettingsDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const savingRequest = useRef<AbortController | null>(null)
  const [settings, setSettings] = useState<OrchestratorSettings | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    getSettings(controller.signal).then(value => {
      if (!controller.signal.aborted) setSettings(value)
    }).catch(cause => { if (!controller.signal.aborted) setError(errorText(cause)) })
    return () => controller.abort()
  }, [attempt])
  useEffect(() => () => savingRequest.current?.abort(), [])

  function toggleDomain(domain: OrchestratorDomain, target: 'domains' | 'telegramDomains', checked: boolean) {
    if (!settings) return
    const selected = checked ? [...settings[target], domain] : settings[target].filter(id => id !== domain)
    const next = { ...settings, [target]: selected }
    next.telegramDomains = next.telegramDomains.filter(id => next.domains.includes(id))
    setSettings(next)
  }
  async function save() {
    if (!settings || savingRequest.current) return
    const controller = new AbortController()
    savingRequest.current = controller
    setSaving(true)
    setError('')
    try {
      await saveSettings(settings, controller.signal)
      if (!controller.signal.aborted) onSaved()
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorText(cause))
    } finally {
      savingRequest.current = null
      if (!controller.signal.aborted) setSaving(false)
    }
  }
  return <dialog ref={dialog} className="or-dialog" aria-labelledby="or-settings-title" onCancel={event => {
    event.preventDefault()
    if (!saving) onClose()
  }}>
    <header><h2 id="or-settings-title">Настройки сводки</h2>
      <button className="or-icon-button" type="button" aria-label="Закрыть настройки" onClick={onClose} disabled={saving}><Icon name="close"/></button>
    </header>
    {error && <p className="or-error" role="alert">{error}</p>}
    {settings ? <form onSubmit={event => { event.preventDefault(); void save() }}>
      <fieldset disabled={saving}><legend>Разделы в сводке</legend>
        <div className="or-options">{domains.map(domain =>
          <label key={domain}><input type="checkbox" checked={settings.domains.includes(domain)}
            onChange={event => toggleDomain(domain, 'domains', event.target.checked)}/>{domainNames[domain]}</label>
        )}</div>
      </fieldset>
      <div className="or-schedule">
        <label><input type="checkbox" role="switch" checked={settings.telegramMorning} disabled={saving}
          onChange={event => setSettings({ ...settings, telegramMorning: event.target.checked })}/>Утренняя сводка в Telegram</label>
        <label className="or-time">Местное время<input type="time" required value={settings.morningTime}
          disabled={saving || !settings.telegramMorning} onChange={event => setSettings({ ...settings, morningTime: event.target.value })}/></label>
      </div>
      <fieldset disabled={saving}><legend>Разделы для Telegram</legend>
        <div className="or-options">{domains.map(domain =>
          <label key={domain}><input type="checkbox" checked={settings.telegramDomains.includes(domain)} disabled={!settings.domains.includes(domain)}
            onChange={event => toggleDomain(domain, 'telegramDomains', event.target.checked)}/>
            <span>{domainNames[domain]}{(domain === 'finance' || domain === 'health') && <small>Личные данные</small>}</span>
          </label>
        )}</div>
      </fieldset>
      <footer><button className="or-button" type="button" onClick={onClose} disabled={saving}>Отмена</button>
        <button className="or-primary" type="submit" disabled={saving}>{saving ? 'Сохранение…' : 'Сохранить'}</button></footer>
    </form> : error
      ? <button className="or-button" type="button" onClick={() => { setError(''); setAttempt(value => value + 1) }}>Повторить</button>
      : <p className="or-note" role="status">Загрузка настроек…</p>}
  </dialog>
}
