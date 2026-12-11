import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ResearchResult, ResearchSource } from '../../../../shared/research'
import { profilePath, resultPath } from './api'
import { RequestError } from './Controls'
import { Icon } from './icons'
import { dateLabel, sourceNames } from './labels'
import { Drawer } from './Overlays'
import { useResource } from './useResource'

function safeUrl(raw?: string) {
  try {
    const url = new URL(raw ?? '')
    if (['https:', 'http:'].includes(url.protocol)) return url
  } catch { /* Local sources have no external link. */ }
}
const kind = (s: ResearchSource) => s.kind === 'paper' ? 'papers' : s.kind
// Saved results can contain the storage key before the document's heading path.
const uploadKey = /^(?:upload:\["(?:[^"\\]|\\.)*","(?:[^"\\]|\\.)*"\]|upload\/.*?)(?: · |$)/

function origin(source: ResearchSource) {
  const host = safeUrl(source.url)?.hostname
  if (host) return host
  const location = source.kind === 'knowledge' ? source.location?.replace(uploadKey, '') : source.location
  return [sourceNames[kind(source)], location].filter(Boolean).join(' · ')
}

export function Citation({ source, number, quote, open }: { source: ResearchSource; number: number; quote?: string; open: () => void }) {
  const [position, setPosition] = useState<{ left: number; top: number }>()
  const tooltipId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const preview = useRef<HTMLSpanElement>(null)
  const pinned = useRef(false)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(leaveTimer.current), [])
  const dismiss = useCallback(() => {
    pinned.current = false
    setPosition(undefined)
  }, [])
  const place = useCallback(() => {
    const rect = trigger.current?.getBoundingClientRect()
    if (!rect) return
    const height = preview.current?.offsetHeight ?? 0
    const left = Math.max(10, Math.min(rect.left - 15, window.innerWidth - 290))
    const below = rect.bottom + 8
    const top = below + height <= window.innerHeight - 8 ? below : Math.max(10, rect.top - height - 8)
    setPosition(previous => previous?.left === left && previous.top === top ? previous : { left, top })
  }, [])
  function show() {
    clearTimeout(leaveTimer.current)
    place()
  }
  const visible = Boolean(position)
  useLayoutEffect(() => {
    if (!visible) return
    place()
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && preview.current?.contains(event.target)) return
      if (pinned.current) place()
      else dismiss()
    }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss() }
    const outside = (e: PointerEvent) => { if (e.target !== trigger.current && !preview.current?.contains(e.target as Node)) dismiss() }
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', place)
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', place)
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', outside)
    }
  }, [visible, dismiss, place])
  return <span className="rs-ref" onMouseEnter={show}
    onMouseLeave={() => { if (!pinned.current) leaveTimer.current = setTimeout(dismiss, 250) }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) dismiss() }}>
    <button type="button" ref={trigger} className="rs-citation" aria-label={'Источник ' + number + ' · ' + source.title}
      aria-expanded={visible} aria-describedby={position ? tooltipId : undefined} onFocus={show} onClick={() => { pinned.current = true; show() }}>{number}</button>
    {position && <span ref={preview} id={tooltipId} className="rs-preview" style={position}>
      <strong>{source.title}</strong><small>{origin(source)}</small><span role="tooltip">{quote || source.snippet}</span><button type="button" className="rs-link" onClick={() => { clearTimeout(leaveTimer.current); dismiss(); open() }}>Открыть источник <Icon name="arrow" size={12}/></button>
    </span>}
  </span>
}

function Fragment({ path }: { path: string }) {
  const { data, error, reload } = useResource<{ text: string }>(path)
  if (error) return <RequestError message={error} retry={reload}/>
  return data ? <blockquote>{data.text || 'Текст фрагмента отсутствует.'}</blockquote> : <p role="status">Загружаем фрагмент…</p>
}

function SourceItem({ source, number, researchId, highlighted, selected, save, feedback }: {
  source: ResearchSource; number: number; researchId: string; highlighted: boolean; selected: boolean; save: () => void; feedback?: SaveFeedback
}) {
  const [expanded, setExpanded] = useState(false)
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  const url = safeUrl(source.url)
  return <li className={'rs-source-detail' + (highlighted || selected ? ' is-highlight' : '')} ref={ref}>
    <div className="rs-source-meta"><Icon name={kind(source)}/><span>{origin(source)}</span><b>{number}</b></div>
    <h3>{source.title}</h3>
    <p className="rs-note">{source.publishedAt ? dateLabel(source.publishedAt) : 'Без даты'} · {source.read ? 'Прочитан' : 'Только фрагмент'}</p>
    {source.snippet && <p>{source.snippet}</p>}
    <div className="rs-row"><button className="rs-link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Скрыть фрагмент' : 'Открыть фрагмент'}</button>
      {url && <a href={url.href} target="_blank" rel="noopener noreferrer" aria-label={'Открыть ' + url.hostname}>Оригинал <Icon name="arrow" size={13}/></a>}</div>
    {url && ['web', 'news', 'paper'].includes(source.kind) && source.read && !source.origin && !source.documentId && !source.searchSnippet &&
      <SourceSave label="Сохранить в базу" feedback={feedback} save={save}/>}
    {expanded && <Fragment path={profilePath(resultPath(researchId) + '/sources/' + encodeURIComponent(source.id))}/>}
  </li>
}

export type SaveFeedback = { state: 'pending' | 'done' | 'error'; message: string }
export function SourceSave({ label, feedback, save }: { label: string; feedback?: SaveFeedback; save: () => void }) {
  return <div className="rs-save-control"><button className="rs-link" disabled={feedback?.state === 'pending' || feedback?.state === 'done'} onClick={save}>
    <Icon name={feedback?.state === 'done' ? 'check' : 'plus'} size={14}/>{feedback?.state === 'done' ? feedback.message : feedback?.state === 'pending' ? 'Сохраняем…' : label}
  </button>{feedback?.state === 'error' && <RequestError message={feedback.message}/>}</div>
}
export function Sources({ result, highlighted, drawer, setDrawer, save, feedback }: {
  result: ResearchResult; highlighted: string[]; drawer?: { selected?: string }; setDrawer: (value?: { selected?: string }) => void
  save: (id: string) => void; feedback: Record<string, SaveFeedback>
}) {
  const visible = result.sources.slice(0, 3)
  const extra = result.sources.length - visible.length
  return <section className="rs-sources" aria-label="Источники ответа">
    <div className="rs-section-head"><h3>Источники · {result.sources.length}</h3>
      <button onClick={() => setDrawer({})} className="rs-link">Все {result.sources.length}<Icon name="arrow" size={13}/></button></div>
    <div className="rs-source-strip">
      {visible.map((source, i) => <button className={'rs-source-card' + (highlighted.includes(source.id) ? ' is-highlight' : '')}
        key={source.id} onClick={() => setDrawer({ selected: source.id })}>
        <strong>{source.title}</strong><span className="rs-source-meta"><Icon name={kind(source)} size={14}/><span>{origin(source)}</span><b>{i + 1}</b></span>
      </button>)}
      {extra > 0 && <button className={'rs-more' + (result.sources.slice(3).some(s => highlighted.includes(s.id)) ? ' is-highlight' : '')}
        aria-label={'Ещё источников: ' + extra} onClick={() => setDrawer({})}>+{extra}</button>}
    </div>
    {drawer && <Drawer title="Источники" close={() => setDrawer(undefined)}><ol className="rs-list">
      {result.sources.map((source, i) => <SourceItem key={source.id} source={source} researchId={result.researchId}
        save={() => save(source.id)} feedback={feedback[source.id]} number={i + 1} selected={drawer.selected === source.id} highlighted={highlighted.includes(source.id)}/>)}
    </ol></Drawer>}
  </section>
}
