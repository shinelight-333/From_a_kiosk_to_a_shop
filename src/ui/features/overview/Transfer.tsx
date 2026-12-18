import { useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { readAmount } from '@shared/finance'
import { working, transferWindow } from '@shared/network'
import { JournalLink } from '../journal/Journal'
import { Popup } from './Popup'
import { money, type Play } from './play'
import s from './NetworkFinance.module.css'

interface Props extends Pick<Play, 'command'> {
  game: GameSnapshot
  disabled: boolean
  initial?: number
  destination?: number
  reverse?: boolean
  suggestedAmount?: number
}

export function Transfer({ game, disabled, command, suggestedAmount, reverse = false, initial = reverse ? 1 : 0, destination = initial ? 0 : 1 }: Props) {
  const [opened, open] = useState(false)
  const [source, setSource] = useState(initial)
  const [target, setTarget] = useState(destination)
  const [text, edit] = useState('')
  const [error, fail] = useState('')
  const [done, finish] = useState<{ id: string, label: string }>()
  const [busy, lock] = useState(false)
  const pending = useRef(false)
  if (!game.second || game.day < game.second.activationDay) return null
  const points = [game, ...working(game)]
  const from = points[source]!
  const to = points[target]!
  const sender = source + 1
  const recipient = target + 1
  const amount = readAmount(text)
  const block = transferWindow(game) || (from.maintenanceDebt ?
    'У магазина № ' + sender + ' долг ' + money(from.maintenanceDebt) + '. Отправлять деньги из этой кассы нельзя.' :
    !from.cashBalance ? 'В кассе отправителя нет денег.' : '')
  const mistake = block || (text && (!amount ? 'Введите сумму от 0,01 ₽ с точностью до копейки.' :
    amount > from.cashBalance ? 'Не хватает ' + money(amount - from.cashBalance) + ' в кассе отправителя.' : ''))
  const sum = amount ?? 0
  const valid = sum > 0 && !mistake && Number.isSafeInteger(to.cashBalance + sum)
  const label = (valid ? money(sum) + ' ' : '') + 'из № ' + sender + ' в № ' + recipient
  const total = points.reduce((n, p) => n + p.cashBalance, 0)
  function submit() {
    if (!valid || !amount || disabled || pending.current || done) return
    pending.current = true
    lock(true)
    command({ name: 'transfer_money', expectedRevision: game.revision, fromStoreId: from.storeId,
      toStoreId: to.storeId, amount }, result => {
      pending.current = false
      lock(false)
      if (result.status === 'accepted') finish({ id: result.operationIds[0]!, label })
      else fail('Перевод не выполнен. Проверьте текущие остатки, долг и время перевода.')
    })
  }
  return <>
    <button className={s.launch} onClick={() => {
      setSource(initial); setTarget(destination); edit(suggestedAmount ? String(suggestedAmount / 100) : ''); fail(''); finish(undefined); open(true)
    }}>{suggestedAmount ? 'Подготовить перевод на ' + money(suggestedAmount) : 'Перевод между магазинами'}</button>
    {opened && <Popup title="Перевод между магазинами" close={() => open(false)} busy={busy} cancel={done ? 'Готово' : 'Отмена'}
      primary={!done && <button className={s.submit} disabled={!valid || busy || disabled} onClick={submit}>
        {busy ? 'Переводим…' : 'Перевести ' + label}</button>}>
      <div className={s.transfer}>
        {done ? <section className={s.success}>
          <strong role="status">Переведено {done.label}</strong>
          <JournalLink recordId={done.id}>Обе стороны перевода →</JournalLink>
        </section> : <>
          {points.length > 2 && [source, target].map((value, i) => <label key={i}>{i ? 'Получатель' : 'Отправитель'}
            <select value={value} disabled={busy} onChange={event => {
              const next = Number(event.target.value)
              if (i) { if (next === source) setSource(target); setTarget(next) }
              else { if (next === target) setTarget(source); setSource(next) }
              fail('')
            }}>{points.map((p, j) => <option key={j} value={j}>№ {j + 1} · {money(p.cashBalance)}</option>)}</select>
          </label>)}
          <div className={s.line}>Из магазина № {sender}<b>{money(from.cashBalance)}</b></div>
          <div className={s.line}>В магазин № {recipient}<b>{money(to.cashBalance)}</b></div>
          <button disabled={busy} onClick={() => { setSource(target); setTarget(source); fail('') }}>Поменять направление</button>
          <div className={s.amount}>
            <input aria-label="Сумма перевода, ₽" inputMode="decimal" placeholder="Сумма в ₽" disabled={busy || !!block}
              value={text} onChange={event => { edit(event.target.value); fail('') }} />
            <button disabled={busy || !!block} onClick={() => {
              edit((from.cashBalance / 100).toFixed(2).replace('.', ',')); fail('')
            }}>Всё</button>
          </div>
          {(error || mistake) && <div role="alert">{error || mistake}</div>}
          {!!to.maintenanceDebt && <small>Долг получателя {money(to.maintenanceDebt)}. Погашение пройдёт при следующем вечернем расчёте.</small>}
        </>}
        <div className={s.preview}>
          <div>{done ? 'В кассе' : 'Останется в'} № {sender}
            <strong>{done ? money(from.cashBalance) : valid ? money(from.cashBalance - sum) : '—'}</strong></div>
          <div>{done ? 'В кассе' : 'Будет в'} № {recipient}
            <strong>{done ? money(to.cashBalance) : valid ? money(to.cashBalance + sum) : '—'}</strong></div>
        </div>
        <div className={s.line}>Деньги сети<b>{money(total)}</b></div>
        <div className={s.line}>Комиссия<b>0 ₽</b></div>
        {game.phase === 'evening' && (done || valid) && <small>После перевода доступно для вывода из № {sender} до {
          money(Math.min(game.withdrawalLimit, from.cashBalance - (done ? 0 : sum)))
        }, из № {recipient} до {money(Math.min(game.withdrawalLimit, to.cashBalance + (done ? 0 : sum)))}.</small>}
        <small>Прибыль, личный баланс и общий лимит вывода сохраняются.</small>
      </div>
    </Popup>}
  </>
}
