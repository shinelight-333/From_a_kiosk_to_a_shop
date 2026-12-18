import { branches, labelOf } from '@shared/network'
import { businessStopped } from '@shared/recovery'
import { useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { goals, quarterShare, readAmount, type PeriodReport } from '@shared/finance'
import { money, type Play } from './play'
import { History, Popup } from './Trading'
import s from './Finance.module.css'

interface Props extends Pick<Play, 'command' | 'history'> {
  game: GameSnapshot
  disabled: boolean
  withdrawals: PeriodReport['withdrawals']
  close: () => void
}

export function Personal({ game, disabled, command, history, withdrawals, close }: Props) {
  const [value, edit] = useState('')
  const [notice, explain] = useState('')
  const [risk, confirm] = useState(false)
  const [pending, lock] = useState(false)
  const [selected, select] = useState<PeriodReport['withdrawals'][number]>()
  const sending = useRef(false)
  const [index, selectStore] = useState(0)
  const stores = [game, ...branches(game)]
  const point = stores[index]!
  const { cashBalance } = point
  const { personalBalance, achievements, day } = game
  const maintenanceDebt = stores.reduce((n, p) => n + p.maintenanceDebt, 0)
  const limit = Math.min(game.withdrawalLimit, cashBalance)
  const amount = readAmount(value)
  const valid = amount !== null && amount > 0 && amount <= limit
  const after = cashBalance - (amount ?? 0)
  const minimum = Math.min(...game.offers.map(o => o.unitPrice * o.minimumQuantity))
  const stopped = businessStopped(point === game ? { ...game, cashBalance: after } :
    point === game.second ? { ...game, second: { ...game.second!, cashBalance: after } } :
    { ...game, others: game.others!.map(p => p === point ? { ...p, cashBalance: after } : p) }, minimum)
  const next = goals.find(goal => !achievements.some(i => i.code === goal.code))
  const sum = (start: number) => withdrawals.reduce((n, i) => n + (i.day >= start ? i.amount : 0), 0)
  function change(text: string) {
    edit(text)
    confirm(false)
    explain('')
  }
  function submit() {
    if (!valid || disabled || sending.current || game.phase !== 'evening') return
    sending.current = true
    lock(true)
    command({ name: 'withdraw_money', amount, ...(game.second ? { storeId: point.storeId } : {}), confirmRisk: risk }, result => {
      sending.current = false
      lock(false)
      if (result.reason === 'risk_confirmation_required') {
        confirm(true)
        return
      }
      confirm(false)
      if (result.status !== 'accepted') {
        explain('Вывод отклонён. Проверьте доступную сумму и задолженность.')
        return
      }
      const unlocked = goals.filter(i => personalBalance < i.threshold && personalBalance + amount >= i.threshold)
      explain('Выведено ' + money(amount) + (unlocked.length ? '. Получено · ' +
        unlocked.map(i => i.title).join(', ') : ''))
      edit('')
    })
  }
  return <Popup title="Личные деньги" close={close} busy={pending} cancel="К отчёту">
    <div className={s.finance}>
      <div className={s.hero}>Личный баланс<strong>{money(personalBalance)}</strong>
        Сегодня {money(sum(day))} · За 7 дней {money(sum(day - 6))}</div>
      {game.second && <>
        <div className={s.line}>Общий лимит сети<b>{money(game.withdrawalLimit)}</b></div>
        <div className={s.flex}>{stores.map((store, i) => <button key={store.storeId}
          disabled={pending || point === store} onClick={() => { selectStore(i); change('') }}>
          № {i + 1} · {money(store.cashBalance)}</button>)}</div>
      </>}
      <div className={s.line}>В кассе {game.isStore ? 'магазина' : 'ларька'} <b>{money(cashBalance)}</b></div>
      <div className={s.line}>Прибыль за всю игру <b>{money(game.priorProfit + game.operatingProfit)}</b></div>
      <div className={s.line}>Вложения / прежние выводы <b>{money(game.invested)} / {money(personalBalance)}</b></div>
      <div className={s.line}>Долг за содержание <b>{money(maintenanceDebt)}</b></div>
      {game.phase !== 'evening' ? <p>Вывод доступен вечером после расчётов.</p> : <>
        <div className={s.line}>Доступно сейчас <b>{money(limit)}</b></div>
        {!limit ? <p>{maintenanceDebt ? 'Сначала погасите долг ' + (game.isStore ? 'магазина' : 'ларька') + ' за содержание.' :
          !cashBalance ? 'В кассе нет денег.' : 'Нет доступной накопленной прибыли после вложений и прошлых выводов.'}</p> : <>
          <label>Сумма вывода, ₽ <input inputMode="decimal" placeholder="0,00" value={value}
            disabled={pending || disabled} onChange={e => change(e.target.value)} /></label>
          <div className={s.flex}>{[1, 2, 3, 4].map(q =>
            <button key={q} disabled={pending || disabled}
              onClick={() => change((quarterShare(limit, q) / 100).toFixed(2).replace('.', ','))}>
              {q === 4 ? 'Максимум' : q * 25 + '%'}</button>)}</div>
          {value && !valid && <p role="alert">{amount && amount > limit ?
            'Превышение на ' + money(amount - limit) + '. Нажмите «Максимум», чтобы подставить лимит.' :
            'Введите сумму от 0,01 ₽, не более двух знаков после запятой.'}</p>}
          {valid && <section className={s.preview}>
            <strong>После вывода</strong>
            <div className={s.line}>Касса <b>{money(after)}</b></div>
            <div className={s.line}>Личный баланс <b>{money(personalBalance + amount)}</b></div>
            <div className={s.line}>Остаток лимита <b>{money(game.withdrawalLimit - amount)}</b></div>
          </section>}
          {risk && <p role="alert">Риск нехватки денег. В кассе останется {money(after)}. Обычное содержание — {game.storeOpeningDay ? '700' : '250'} ₽,
            минимальная закупка — {money(minimum)}.
            {stopped && ' Полки пусты. Торговля остановится.'}</p>}
          <button className={s.pay} disabled={!valid || disabled || pending} onClick={submit}>
            {pending ? 'Проводим вывод…' : risk ? 'Подтвердить риск и вывести' :
              valid ? 'Вывести ' + money(amount) : 'Вывести'}</button>
          {value && <button disabled={pending} onClick={() => change('')}>Отмена</button>}
        </>}
      </>}
      {notice && <p className={s.preview} role="status">{notice}</p>}
      <p>Личные деньги нельзя вернуть в бизнес.</p>
      <h3>Достижения · {achievements.length} из 5</h3>
      {next && <><progress max={next.threshold} value={personalBalance} />
        <small>До цели «{next.title}» осталось {money(next.threshold - personalBalance)}</small></>}
      {goals.map(goal => {
        const earned = achievements.find(i => i.code === goal.code)
        return <div key={goal.code} className={s.line}>
          <span>{earned && '✓ '}{goal.title}</span><b>{earned ? 'День ' + earned.day :
            goal.threshold === 1 ? 'Первый вывод' : money(goal.threshold)}</b>
        </div>
      })}
      <details><summary>История выводов · {withdrawals.length}</summary>
        {[...withdrawals].reverse().map(i => <section key={i.sequence}>
          <b>День {i.day} · Вечер · {game.second && i.day >= game.second.activationDay - 1 ?
            labelOf(i.storeId ?? game.storeId) : game.storeOpeningDay && game.storeOpeningDay <= i.day ? 'Магазин' : 'Ларёк'}</b>
          <p>Выведено {money(i.amount)}. В кассе {money(i.cashAfter)}, на личном балансе {money(i.personalAfter)}.</p>
          <button onClick={() => select(i)}>Операция № {i.sequence} →</button>
        </section>)}
        {!withdrawals.length && <p>Выводов пока нет.</p>}
      </details>
      {selected && <History day={selected.day} first={selected.day} operation={selected.sequence}
        history={history} close={() => select(undefined)} />}
    </div>
  </Popup>
}
