import { useEffect, useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { branches, distribution, expansions, MINIMUM, VICTORY, working } from '@shared/network'
import { readAmount } from '@shared/finance'
import { money, type Play } from '../overview/play'
import { JournalLink } from '../journal/Journal'
import { LevelButton, LevelMap } from './LevelMap'
import s from './Development.module.css'

type Props = Pick<Play, 'command'> & { game: GameSnapshot, disabled: boolean }
const rubles = (n: number) => (n / 100).toFixed(2).replace('.', ',')
export function Expansion({ game, disabled, command }: Props) {
  const [page, show] = useState<'goals' | 'split' | 'confirm'>()
  const [values, edit] = useState<string[]>([])
  const [origin, choose] = useState(game.storeId)
  const [prices, copyPrices] = useState(false)
  const [rules, copyRules] = useState(false)
  const [revision, remember] = useState(0)
  const [error, fail] = useState('')
  const [saving, lock] = useState(false)
  const sent = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!page) return
    dialog.current?.showModal()
    dialog.current?.scrollTo(0, 0)
  }, [page])
  const shops = [game, ...working(game)]
  const pending = branches(game).find(p => p.activationDay > game.day)
  const cash = shops.map(p => p.cashBalance)
  const total = cash.reduce<number>((n, v) => n + v, 0)
  const step = expansions.find(e => e.count === shops.length + 1)
  const target = step?.profit ?? VICTORY
  const profit = game.phase === 'evening' ? game.upgrade.profit : game.priorProfit
  const earned = game.earnedOn.length >= (step?.level ?? 12)
  const debt = shops.reduce((n, p) => n + p.maintenanceDebt, 0)
  const minimum = step ? step.cost + MINIMUM * step.count : 0
  const suggest = distribution(cash)
  const ready = !!step && !pending && earned && !!suggest && game.phase === 'evening' && !debt && !game.recovery && !game.bankrupt
  const amounts = values.map(v => readAmount(v) ?? -1)
  const plan = distribution(cash, amounts)
  const rest = (suggest?.total ?? 0) - amounts.reduce((n, v) => n + Math.max(v, 0), 0)
  function pay() {
    if (!plan || !ready || sent.current || disabled) return
    sent.current = true
    lock(true)
    command({ name: 'expand_network', balances: plan.balances, expectedRevision: revision, sourceStoreId: origin,
      copyPrices: prices, copyRules: rules }, result => {
      sent.current = false
      lock(false)
      if (result.status === 'accepted') show(undefined)
      else { fail('Условия изменились. Проверьте кассы и повторите расчёт.'); show('goals') }
    })
  }
  return <>
    <LevelButton game={game} ready={ready} open={() => { fail(''); show('goals') }} />
    {pending && <div className={s.paid}>Магазин № {shops.length + 1} · открытие в день {pending.activationDay}
      <JournalLink view="development">Вложения →</JournalLink></div>}
    {page && <dialog ref={dialog} className={s.dialog} aria-labelledby="growth-title"
      onCancel={e => { e.preventDefault(); if (!saving) show(undefined) }}>
      <header><h2 id="growth-title">{page === 'goals' ? 'Развитие сети' :
        page === 'split' ? 'Распределение' : 'Подтверждение открытия'}</h2><span>День {game.day}</span></header>
      {error && <p role="alert">{error}</p>}
      {page === 'goals' ? <>
        <LevelMap game={game} />
        <div className={s.grid}><section>
          <div className={s.goal} data-met={earned}>
            <div className={s.row}>Прибыль за закрытые дни<b>{money(profit)} / {money(target)}</b></div>
            <progress value={Math.max(0, profit)} max={target} />
            {earned ? 'Выполнено' : 'Не хватает ' + money(Math.max(0, target - profit))}
          </div>
          {shops.map((p, i) => <div key={i} className={s.row}>Касса № {i + 1}<b>{money(p.cashBalance)}</b></div>)}
          {!!debt && <p className={s.warning}>Долг за содержание · {money(debt)}</p>}
          {game.recovery && <p>Завершите восстановление и закройте партию под реализацию.</p>}
        </section><section className={s.cost}>
          {pending ? <h3>Оплачено · открытие в день {pending.activationDay}</h3> : step ? <>
            <h3>Магазин № {step.count}</h3>
            <div className={s.row}>В кассах<b>{money(total)} / {money(minimum)}</b></div>
            {total < minimum && <p className={s.warning}>Не хватает {money(minimum - total)}</p>}
            <div className={s.row}>Вложение<b>{money(step.cost)}</b></div>
            <div className={s.row}>Останется<b>{total >= step.cost ? money(total - step.cost) : 'Недостаточно денег'}</b></div>
            <p>После оплаты в каждой кассе нужно оставить от 5 000 ₽. Открытие можно подтвердить вечером.</p>
          </> : <h3>{game.victory ? 'Все пять магазинов открыты. Игра продолжается!' : 'Пять магазинов открыты. Следующая цель — миллион прибыли.'}</h3>}
          <JournalLink view="development">История вложений →</JournalLink>
        </section></div>
      </> : step && suggest && <div className={s.grid}>
        <section>
          <h3>Кассы после оплаты · {money(suggest.total)}</h3>
          {values.map((v, i) => <label key={i} className={s.splitRow}>
            № {i + 1} · {i === shops.length ? 'новый' : money(cash[i]!)}
            {page === 'split' ? <input aria-label={'Остаток № ' + (i + 1)} inputMode="decimal" value={v}
              onChange={e => edit(values.map((old, j) => i === j ? e.target.value : old))} /> : <b>{money(amounts[i]!)}</b>}
          </label>)}
          {!plan && <p role="alert" className={s.warning}>{amounts.some(x => x < MINIMUM) ?
            'Минимум 5 000 ₽ в каждой кассе.' : rest > 0 ? 'Распределите ещё ' + money(rest) : 'Превышение на ' + money(-rest)}</p>}
          {page === 'split' && <button className={s.back} onClick={() => edit(suggest.balances.map(rubles))}>Авторасчёт</button>}
          {plan && <>
            <h3>Вложение · {money(step.cost)}</h3>
            {plan.payments.map(p => <div className={s.row} key={p.index}>Из кассы № {p.index + 1}<b>{money(p.amount)}</b></div>)}
            <h3>Внутренние переводы</h3>
            {plan.transfers.map((t, i) => <div className={s.row} key={i}>№ {t.from + 1} → № {t.to + 1}<b>{money(t.amount)}</b></div>)}
          </>}
        </section>
        <section className={s.cost}>
          <h3>Магазин № {step.count} · утро {game.day + 1}</h3>
          <fieldset disabled={page === 'confirm'} className={s.choices}>
            <legend>Образец настроек</legend>
            <select aria-label="Образец настроек" value={origin} onChange={e => choose(e.target.value)}>
              {shops.map((p, i) => <option key={i} value={p.storeId}>Магазин № {i + 1}</option>)}
            </select>
            <label><input type="checkbox" checked={prices} onChange={e => copyPrices(e.target.checked)} />Скопировать цены</label>
            <label><input type="checkbox" checked={rules} onChange={e => copyRules(e.target.checked)} />Скопировать правила</label>
          </fieldset>
          <p>{prices ? 'Цены можно менять независимо.' : 'Начальные цены.'} {rules ?
            'Выключенных копий правил · ' + (game.automationRules?.filter(r => r.storeId === origin).length ?? 0) : 'Без правил.'}</p>
          <p>Десять пустых полок. Содержание сети с утра · {money(step.count * 70000)} в день.</p>
        </section>
      </div>}
      <footer>
        <button disabled={saving} onClick={() => show(page === 'confirm' ? 'split' : undefined)}>
          {page === 'confirm' ? 'Назад' : ready ? 'Отложить' : 'К обзору'}</button>
        {ready && step && suggest && (page === 'goals' ? <button disabled={disabled} onClick={() => {
          edit(suggest.balances.map(rubles)); remember(game.revision); show('split')
        }}>Распределить деньги</button> : page === 'split' ? <button disabled={!plan} onClick={() => show('confirm')}>Проверить открытие</button> :
          <button className={s.pay} disabled={saving || disabled || !plan} onClick={pay}>Вложить {money(step.cost)}</button>)}
      </footer>
    </dialog>}
  </>
}
