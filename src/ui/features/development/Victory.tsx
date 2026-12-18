import { useLayoutEffect, useRef, useState } from 'react'
import type { Levels } from '@shared/levels'
import { money } from '../overview/play'
import s from './Development.module.css'

export function Victory({ gameId, result, restart }: {
  gameId: string, result: NonNullable<Levels['victory']>, restart: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [closed, close] = useState(false)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || node.open) return
    // Отметка управляет только показом. Сам кубок и результат хранятся в партии.
    try {
      if (localStorage.getItem('kiosk.victoryShown') === gameId) return
      localStorage.setItem('kiosk.victoryShown', gameId)
    } catch { /* При запрете localStorage награда остаётся в сохранении. */ }
    node.showModal()
  }, [gameId])
  return closed ? null : <dialog ref={ref} className={s.victory} aria-labelledby="winner" onCancel={() => close(true)}>
    <div aria-hidden="true">🏆</div>
    <strong>Уровень 12 · Победа</strong>
    <h1 id="winner">Миллионер!</h1>
    <p>От первого ларька до сети из пяти магазинов</p>
    <section>
      <span>Дней в игре<b>{result.day}</b></span><span>Магазинов<b>5</b></span>
      <span>Покупателей<b>{result.receipts.toLocaleString('ru-RU')}</b></span>
      <span>Прибыль<b>{money(result.profit)}</b></span>
    </section>
    <button onClick={() => close(true)}>Продолжить игру</button>
    <button onClick={restart}>Новая игра</button>
  </dialog>
}
