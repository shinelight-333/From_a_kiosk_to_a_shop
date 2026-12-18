import { useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { FIRST, labelOf, working } from '@shared/network'
import { average, explainChoice, tieReason, totals, type Choice } from '@shared/waiting'
import { JournalLink } from '../journal/Journal'
import { Sheet } from '../journal/Documents'
import type { Play } from './play'
import s from './Waiting.module.css'

type Props = Pick<Play, 'command'> & { game: GameSnapshot, disabled: boolean, initial?: string }

export function ChoiceInfo({ choice }: { choice: Choice }) {
  const { queues, past } = choice
  return <section className={s.choice}>
    <strong>Почему эта касса</strong>
    <div>Очереди № 1 / № 2 · {queues.join(' / ')}</div>
    <div>Среднее ожидание · {average(past, 0)} / {average(past, 1)}</div>
    {explainChoice(choice)}
  </section>
}

export function WaitingButton({ game, command, disabled, initial = FIRST }: Props) {
  const [open, show] = useState(false)
  const [id, select] = useState<string>(initial)
  const [revision, confirm] = useState<number>()
  const [busy, lock] = useState(false)
  const [message, notify] = useState('')
  if (!game.isStore) return null
  const stores = [FIRST, ...working(game).map(p => p.storeId)]
  const state = game.waiting?.[id]
  const days = state?.days ?? []
  const past = totals(days)
  const current = state?.basis
  const evening = game.phase === 'evening'
  const close = () => { if (!busy) { show(false); confirm(undefined); notify('') } }
  function reset() {
    if (busy || disabled || revision === undefined) return
    lock(true)
    command({ name: 'reset_waiting', storeId: id, expectedRevision: revision }, result => {
      lock(false)
      confirm(undefined)
      notify(result.status === 'accepted' ? 'История ожидания сброшена. Маршруты текущего дня сохранены.' :
        'Данные изменились. Проверьте историю ещё раз.')
    })
  }
  return <>
    <button className={s.open} aria-haspopup="dialog" onClick={() => show(true)}>Очереди у касс</button>
    {open && <Sheet title="Очереди у касс" close={close}>
      <div className={s.body}>
        <div className={s.location}>{stores.length > 1 ? <select aria-label="Магазин для расчёта ожидания" value={id}
          disabled={busy} onChange={event => { select(event.target.value); confirm(undefined); notify('') }}>
          {stores.map(point => <option value={point} key={point}>{labelOf(point)}</option>)}
        </select> : <strong>{labelOf(id)}</strong>}<span>День {game.day}</span></div>
        <section className={s.lead}>
          <b>{evening ? 'На следующее утро' : 'История для следующих маршрутов'}</b>
          <div className={s.pair}>{([0, 1] as const).map(i => <div key={i}>
            Касса № {i + 1}<strong>{average(past, i)}</strong>Визитов · {past.visits[i]}
          </div>)}</div>
          {tieReason(past)}
        </section>
        <small>Покупатель идёт в короткую очередь. При равной длине учитываем среднее время до начала обслуживания за три последних торговых дня. Каждый визит учитывается один раз, включая отказы.</small>
        {!!days.length && <table><thead><tr><th>День</th><th>Касса № 1</th><th>Касса № 2</th></tr></thead>
          <tbody>{days.map(row => <tr key={row.day}>
            <th>{row.day}</th><td>{average(row, 0)}</td><td>{average(row, 1)}</td>
          </tr>)}</tbody></table>}
        {current && (evening || !days.length) && <small>В плане на день {game.day} · {average(current, 0)} / {average(current, 1)}. {tieReason(current)}</small>}
        <JournalLink types={['sale','visit_refused']} storeId={id} start={days[0]?.day ?? game.day} end={game.day}>
          Визиты и причины выбора →
        </JournalLink>
        {message && <strong role="status">{message}</strong>}
        {game.phase === 'trading' ? <small>Сброс доступен утром и вечером.</small> : revision === undefined ?
          <button disabled={disabled || !days.length} onClick={() => { notify(''); confirm(game.revision) }}>
            Сбросить историю ожидания</button> :
          <section className={s.confirm}>
            <strong>Сбросить ожидание · {labelOf(id)}?</strong>
            <p>Очистятся данные двух касс только в этом магазине. Новые наблюдения поступят при закрытии дня.
              Текущие маршруты, продажи, деньги, журнал и правила закупок сохранятся.</p>
            <button disabled={disabled || busy} onClick={reset}>Подтвердить сброс</button>
            <button disabled={busy} onClick={() => confirm(undefined)}>Отмена</button>
          </section>}
        <JournalLink types={['waiting_reset']} storeId={id} start={1} end={game.day}>История сбросов →</JournalLink>
      </div>
    </Sheet>}
  </>
}
