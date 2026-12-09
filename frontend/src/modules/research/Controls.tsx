import { useId } from 'react'
import type { Domain } from './api'
import { domainNames } from './labels'

export function DomainField({ value, onChange, disabled }: { value: Domain; disabled?: boolean; onChange: (value: Domain) => void }) {
  const id = useId()
  return <div className="rs-field"><label htmlFor={id}>Область</label>
    <select id={id} disabled={disabled} value={value} onChange={event => onChange(event.target.value as Domain)}>
      {Object.entries(domainNames).map(([id, name]) => <option value={id} key={id}>{name}</option>)}
    </select>
  </div>
}

export function RequestError({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="rs-error" role="alert">{message}
    {retry && <button type="button" className="rs-link" onClick={retry}>Повторить</button>}
  </div>
}
