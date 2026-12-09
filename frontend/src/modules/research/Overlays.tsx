import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from './icons'

export function Drawer({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className="rs-drawer" aria-labelledby={id}
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === ref.current) close() }}>
    <div className="rs-sheet">
      <header><h2 id={id}>{title}</h2><button className="rs-icon" aria-label="Закрыть" onClick={close}><Icon name="close"/></button></header>
      <div className="rs-sheet-body">{children}</div>
    </div>
  </dialog>
}

type PopupProps = { label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; className?: string; initiallyOpen?: boolean }
export function Popup({ label, trigger, children, className = '', initiallyOpen = false }: PopupProps) {
  const [open, setOpen] = useState(initiallyOpen)
  const wrapper = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  function close() {
    setOpen(false)
    document.getElementById(id + '-trigger')?.focus()
  }
  useLayoutEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled)')?.focus({ preventScroll: true })
  }, [open])
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  return <div ref={wrapper} className={'rs-popwrap ' + className}
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}
    onKeyDown={e => {
      if (e.key === 'Escape' && open) { e.preventDefault(); close(); return }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      if (!open) { setOpen(true); return }
      const items = Array.from(panel.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled)'))
      if (!items.length) return
      const i = items.indexOf(document.activeElement as HTMLElement)
      items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length].focus()
    }}>
    <button id={id + '-trigger'} className="rs-tool" type="button" aria-label={label} aria-haspopup="dialog" aria-controls={open ? id : undefined}
      aria-expanded={open} title={label} onClick={() => setOpen(value => !value)}>{trigger}</button>
    {open && <div className="rs-pop" ref={panel} id={id} role="dialog" aria-label={label}>{children(close)}</div>}
  </div>
}
