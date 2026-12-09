import { useEffect, useState } from 'react'
import type { ResearchHistoryItem } from '../../../../shared/research'
import { errorMessage, historyPage, type HistoryPage } from './api'
import { RequestError } from './Controls'
import { Icon } from './icons'
import { dateLabel } from './labels'
import { Drawer } from './Overlays'

const pageSize = 12
export default function HistoryDrawer({ open, close }: { open: (item: ResearchHistoryItem) => void; close: () => void }) {
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [response, setResponse] = useState<{ key: string; data?: HistoryPage; error?: string }>()
  const [version, setVersion] = useState(0)
  const key = JSON.stringify([query, offset, version])
  const page = response?.key === key ? response.data : undefined
  const error = response?.key === key ? response.error : undefined
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      historyPage(query.trim(), offset, pageSize, controller.signal).then(data => {
        if (!controller.signal.aborted) setResponse({ key, data })
      }).catch(e => { if (!controller.signal.aborted) setResponse({ key, error: errorMessage(e) }) })
    }, query ? 160 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, offset, key])
  return <Drawer title="Все исследования" close={close}><div className="rs-stack">
    <label className="rs-field">Поиск по вопросам<input type="search" value={query} maxLength={500} placeholder="Слова из вопроса"
      onChange={e => { setOffset(0); setQuery(e.target.value) }}/></label>
    {error ? <RequestError message={error} retry={() => setVersion(v => v + 1)}/> : !page ? <p role="status">Загружаем историю…</p> :
      <ul className="rs-list rs-history-list">{page.items.map(item => <li key={item.researchId}><button onClick={() => open(item)}>
        <Icon name={item.mode === 'trends' ? 'trends' : 'answer'}/><span>{item.question}<small>{dateLabel(item.createdAt)}</small></span><Icon name="arrow" size={13}/>
      </button></li>)}</ul>}
    {page && !page.items.length && <p className="rs-note">Исследований не найдено.</p>}
    {(offset > 0 || page?.hasMore) && <nav className="rs-pagination" aria-label="Страницы истории">
      <button className="rs-secondary" disabled={!offset} onClick={() => setOffset(offset - pageSize)}>Назад</button>
      <small>Страница {1 + offset / pageSize}</small>
      <button className="rs-secondary" disabled={!page?.hasMore} onClick={() => setOffset(offset + pageSize)}>Далее</button>
    </nav>}
  </div></Drawer>
}
