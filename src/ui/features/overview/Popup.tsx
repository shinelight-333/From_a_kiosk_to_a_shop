import { useLayoutEffect, useRef, type ReactNode } from 'react'
import s from './Trading.module.css'

export function Popup({ title, children, close, cancel = 'Закрыть', busy, primary }: {
  title: string, children: ReactNode, close: () => void, cancel?: string, busy?: boolean, primary?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { ref.current?.showModal() }, [])
  const dismiss = <button className={s.light} disabled={busy} onClick={close}>{cancel}</button>
  return <dialog ref={ref} className={s.popup} aria-label={title} onCancel={e => {
    e.preventDefault()
    if (!busy) close()
  }}>
    <h2>{title}</h2>
    {children}
    {primary ? <div className={s.popupActions}>{primary}{dismiss}</div> : dismiss}
  </dialog>
}
