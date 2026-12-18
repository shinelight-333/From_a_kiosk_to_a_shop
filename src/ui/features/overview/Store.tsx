import type { ReactNode } from 'react'
import { departments } from '@shared/hall'
import s from './Store.module.css'

export function Store({ children, focus, inspect, panel, trading = false }: {
  children: ReactNode, focus: number | undefined, inspect: (i: number) => void, panel: ReactNode, trading?: boolean
}) {
  return <div className={s.layout} data-trading={trading}>
    <section className={s.scene} aria-label={trading ? 'Зал магазина' : 'Магазин до открытия'}>
      <div className={s.frame}>
        {children}
        {departments.map(({ title }, i) => <button key={title} className={s.zone} aria-pressed={focus === i}
          aria-label={'Отдел · ' + title} style={{ left: (10.55 + i * 15.85) + '%' }} onClick={() => inspect(i)}><span>{title}</span></button>)}
      </div>
    </section>
    {panel}
  </div>
}
