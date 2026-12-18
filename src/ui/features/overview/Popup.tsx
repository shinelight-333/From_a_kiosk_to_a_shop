import { useLayoutEffect, useRef, type ReactNode } from 'react'
import s from './Trading.module.css'

export function Popup({ title, icon, children, close, cancel = 'Закрыть', busy, primary }: {
  title: string, icon?: ReactNode, children: ReactNode, close: () => void, cancel?: string, busy?: boolean, primary?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => { ref.current?.showModal() }, [])
  const dismiss = <button className={s.light} disabled={busy} onClick={close}>{cancel}</button>
  return <dialog ref={ref} className={s.popup} aria-label={title} onCancel={e => {
    e.preventDefault()
    if (!busy) close()
  }}>
    <h2>{icon}{title}</h2>
    {primary ? children : <div className={s.popupBody}>{children}</div>}
    {primary ? <div className={s.popupActions}>{primary}{dismiss}</div> : dismiss}
  </dialog>
}
