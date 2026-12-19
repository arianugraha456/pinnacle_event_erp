import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, X } from 'lucide-react'
import { matches } from './ui'

// A picker you can type in: replaces a long <select> of contacts, products, accounts…
// Typing filters the list (every word must match label or hint); arrows + Enter pick; Esc closes.
// The list is drawn in a portal with fixed position, so it is never clipped by tables or modals.
export interface PickOption { value: string; label: string; hint?: string }

interface Props {
  value: string
  onChange: (value: string) => void
  options: PickOption[]
  placeholder?: string
  /** label of the "nothing chosen" option (e.g. "Custom", "Belum diketahui"); omit when a choice is required */
  emptyLabel?: string
  disabled?: boolean
  className?: string
  inputClassName?: string
}

const MAX = 80

export default function SearchSelect({ value, onChange, options, placeholder = 'Ketik untuk mencari…', emptyLabel, disabled, className, inputClassName }: Props) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [rect, setRect] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()

  const selected = options.find((o) => o.value === value)
  const all = useMemo(() => (emptyLabel !== undefined ? [{ value: '', label: emptyLabel }, ...options] : options), [options, emptyLabel])
  const shown = useMemo(() => all.filter((o) => matches(q, o.label, o.hint)).slice(0, MAX), [all, q])
  const more = all.filter((o) => matches(q, o.label, o.hint)).length - shown.length

  const place = () => {
    const r = wrap.current?.getBoundingClientRect()
    if (!r) return
    const up = window.innerHeight - r.bottom < 260 && r.top > window.innerHeight - r.bottom
    setRect({ left: r.left, top: up ? r.top : r.bottom, width: Math.max(r.width, 240), up })
  }
  useLayoutEffect(() => { if (open) place() }, [open])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      const t = e.target as Node
      if (!wrap.current?.contains(t) && !list.current?.contains(t)) { setOpen(false); setQ('') }
    }
    const move = () => place()
    document.addEventListener('mousedown', close)
    window.addEventListener('scroll', move, true)
    window.addEventListener('resize', move)
    return () => { document.removeEventListener('mousedown', close); window.removeEventListener('scroll', move, true); window.removeEventListener('resize', move) }
  }, [open])
  useEffect(() => { list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }) }, [active])

  const pick = (v: string) => { onChange(v); setOpen(false); setQ(''); input.current?.blur() }
  const start = () => { if (disabled) return; setOpen(true); setActive(Math.max(0, shown.findIndex((o) => o.value === value))) }
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) start(); else setActive((a) => Math.min(a + 1, shown.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter') { if (open && shown[active]) { e.preventDefault(); pick(shown[active].value) } }
    else if (e.key === 'Escape') { if (open) { e.preventDefault(); e.stopPropagation(); setOpen(false); setQ('') } }
    else if (e.key === 'Tab') { setOpen(false); setQ('') }
  }

  const shownText = open ? q : selected?.label ?? (value === '' && emptyLabel !== undefined ? emptyLabel : '')
  return (
    <div ref={wrap} className={`relative ${className ?? ''}`}>
      <input
        ref={input}
        className={`input pr-14 ${inputClassName ?? ''}`}
        role="combobox" aria-expanded={open} aria-controls={id} aria-autocomplete="list"
        value={shownText}
        placeholder={open && selected ? selected.label : placeholder}
        disabled={disabled}
        onFocus={start}
        onClick={start}
        onChange={(e) => { setQ(e.target.value); setActive(0); if (!open) setOpen(true) }}
        onKeyDown={key}
      />
      <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center gap-1 text-slate-400">
        {value && emptyLabel !== undefined && !disabled && (
          <button type="button" tabIndex={-1} className="pointer-events-auto rounded p-0.5 hover:bg-slate-100 hover:text-ink" aria-label="Kosongkan"
            onMouseDown={(e) => e.preventDefault()} onClick={() => pick('')}><X size={14} /></button>
        )}
        <ChevronDown size={16} />
      </span>
      {open && rect && createPortal(
        <div ref={list} id={id} role="listbox"
          className="fixed z-[100] max-h-64 overflow-auto rounded-xl border border-slate-100 bg-white py-1 text-sm shadow-lg"
          style={{ left: rect.left, width: rect.width, ...(rect.up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.top + 4 }) }}>
          {shown.map((o, i) => (
            <div key={o.value || '__empty'} data-i={i} role="option" aria-selected={o.value === value}
              className={`cursor-pointer px-3 py-1.5 ${i === active ? 'bg-brand-20' : ''} ${o.value === value ? 'font-semibold' : ''} ${o.value === '' ? 'text-slate-500' : ''}`}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o.value)}>
              {o.label}{o.hint && <span className="ml-1 text-xs text-slate-500">{o.hint}</span>}
            </div>
          ))}
          {shown.length === 0 && <div className="px-3 py-2 text-slate-500">Tidak ditemukan “{q}”.</div>}
          {more > 0 && <div className="px-3 py-1.5 text-xs text-slate-400">+{more} lainnya, ketik lebih spesifik</div>}
        </div>,
        document.body,
      )}
    </div>
  )
}
