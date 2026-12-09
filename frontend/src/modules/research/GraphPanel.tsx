import { useState, type FormEvent } from 'react'
import { type Entity, type GraphStats, errorMessage, profilePath, rebuildGraph } from './api'
import { RequestError } from './Controls'
import { counted, domainNames } from './labels'
import { useResource } from './useResource'

export default function GraphPanel() {
  const [query, setQuery] = useState('')
  const [submitted, setSubmitted] = useState('')
  const stats = useResource<GraphStats>(profilePath('/graph/stats'))
  const entities = useResource<Entity[]>(submitted ? profilePath('/graph/entities', { q: submitted }) : null)
  const [rebuilding, setRebuilding] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  async function rebuild() {
    setRebuilding(true)
    setError('')
    setNotice('')
    try {
      await rebuildGraph()
      stats.reload()
      entities.reload()
      setNotice('Граф перестроен.')
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setRebuilding(false) }
  }
  function search(event: FormEvent) {
    event.preventDefault()
    if (submitted === query.trim()) entities.reload()
    else setSubmitted(query.trim())
  }
  return <section className="rs-stack rs-graph">
    <div className="rs-row"><h3>Граф знаний</h3>
      <button className="rs-link" disabled={rebuilding} onClick={rebuild}>{rebuilding ? 'Перестраиваем…' : 'Перестроить'}</button>
    </div>
    {stats.data && <p className="rs-note">{counted(stats.data.entities, ['сущность', 'сущности', 'сущностей'])} · {counted(stats.data.edges, ['связь', 'связи', 'связей'])}</p>}
    {stats.error && <RequestError message={stats.error} retry={stats.reload}/>}
    {error && <RequestError message={error}/>}
    {notice && <p role="status">{notice}</p>}
    <form className="rs-find" onSubmit={search}>
      <label className="rs-field">Поиск сущностей<input type="search" value={query} maxLength={500} placeholder="Название сущности"
        onChange={event => setQuery(event.target.value)} /></label>
      <button className="rs-secondary">Найти</button>
    </form>
    {entities.loading && <p role="status">Ищем сущности…</p>}
    {entities.error && <RequestError message={entities.error} retry={entities.reload} />}
    {submitted && entities.data && (entities.data.length ? <ul className="rs-list">
      {entities.data.map(entity => <li className="rs-doc" key={entity.id}><strong>{entity.name}</strong><span className="rs-note">{domainNames[entity.domain]}</span></li>)}
    </ul> : <p className="rs-empty">По запросу «{submitted}» ничего не найдено.</p>)}
  </section>
}
