import GraphPanel from './GraphPanel'
import { Icon } from './icons'
import { useState, type FormEvent, type RefObject } from 'react'
import { documentsPath, errorMessage, formatError, maxUploadBytes, profilePath, removeDocument, sizeError, upload, type Domain, type KnowledgeDocument } from './api'
import { DomainField, RequestError } from './Controls'
import { dateLabel, domainNames } from './labels'
import { useResource } from './useResource'

function validateFile(file: File) {
  if (!/\.(pdf|docx|md|txt|html|json|csv)$/i.test(file.name)) return formatError
  if (file.size > maxUploadBytes) return sizeError
  if (!file.size) return 'Файл пуст. Выберите документ с текстом.'
}

export default function KnowledgePanel({ input }: { input: RefObject<HTMLInputElement | null> }) {
  const documents = useResource<KnowledgeDocument[]>(profilePath(documentsPath))
  const [revision, setRevision] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [domain, setDomain] = useState<Domain>('all')
  const [file, setFile] = useState<File | null>(null)
  const [pending, setPending] = useState<'upload' | 'remove' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const fileError = file && validateFile(file)

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!file || fileError || pending) return
    setPending('upload')
    setError('')
    setNotice('')
    try {
      const result = await upload(file, domain)
      setNotice(result.deduplicated ? 'Документ уже есть в базе знаний.' : 'Документ добавлен в базу знаний.')
      setFile(null)
      documents.reload()
      setRevision(v => v + 1)
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setPending(null) }
  }
  async function remove(doc: KnowledgeDocument) {
    if (pending || !window.confirm('Удалить документ «' + doc.title + '» из базы знаний?')) return
    setPending('remove')
    setError('')
    setNotice('')
    try {
      await removeDocument(doc.id)
      setNotice('Документ удалён.')
      documents.reload()
      setRevision(v => v + 1)
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setPending(null) }
  }
  return <section className="rs-stack">
    <form className="rs-stack" onSubmit={add}>
      <div className={'rs-drop' + (dragging ? ' is-over' : '')}
        onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => {
          e.preventDefault(); setDragging(false)
          if (!pending) { setFile(e.dataTransfer.files[0] ?? null); setError(''); setNotice('') }
        }}>
        <Icon name="upload" size={26}/>
        <button type="button" disabled={!!pending} onClick={() => input.current?.click()}>{file?.name || 'Выберите или перетащите файл'}</button>
        <input hidden type="file" ref={input} accept=".pdf,.docx,.md,.txt,.html,.json,.csv" aria-label="Файл"
          onChange={e => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; setError(''); setNotice('') }}/>
        <small>PDF, DOCX, MD, TXT, HTML, JSON, CSV · до 2 МиБ</small>
      </div>
      {fileError && <RequestError message={fileError}/>}
      {file && !fileError && <><DomainField disabled={!!pending} value={domain} onChange={setDomain}/>
        <button className="rs-primary" disabled={!!pending}>Загрузить документ</button></>}
    </form>
    <div role="status">{pending === 'upload' ? 'Индексируем документ…' : pending === 'remove' ? 'Удаляем документ…' : notice}</div>
    {error && <RequestError message={error} />}
    <div><h3>Документы профиля</h3>
      {documents.loading && <p role="status">Загружаем список…</p>}
      {documents.error && <RequestError message={documents.error} retry={documents.reload} />}
      {documents.data && (documents.data.length ? <ul className="rs-list">
        {documents.data.map(doc => <li key={doc.id} className="rs-doc">
          <div><strong>{doc.title}</strong><p className="rs-note">{domainNames[doc.domain]} · {dateLabel(doc.updatedAt)}</p></div>
          <button className="rs-link" type="button" aria-label={'Удалить ' + doc.title} disabled={!!pending} onClick={() => remove(doc)}>Удалить</button>
        </li>)}
      </ul> : <p className="rs-empty">В базе знаний пока нет документов.</p>)}
    </div>
    <GraphPanel key={revision}/>
  </section>
}
