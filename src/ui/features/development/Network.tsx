import { useEffect, useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { allocation, canOpenNetwork, CASH_TARGET, INVESTMENT, MINIMUM, PROFIT_TARGET } from '@shared/network'
import { Expansion } from './Expansion'
import { LevelButton, LevelMap, PaidMap } from './LevelMap'
import { DISCOUNT_PROFIT } from '@shared/levels'
import { readAmount } from '@shared/finance'
import { JournalLink } from '../journal/Journal'
import { money, type Play } from '../overview/play'
import s from './Development.module.css'

type Page = 'goals' | 'split' | 'settings' | 'confirm'
const titles = { goals: 'Второй магазин', split: 'Распределение', settings: 'Настройки магазина № 2',
  confirm: 'Подтверждение открытия' }

export function Network({ game, disabled, command }: Pick<Play, 'command'> & {
  game: GameSnapshot, disabled: boolean
}) {
  const [page, show] = useState<Page | null>(null)
  const [value, edit] = useState('5000')
  const [copy, choose] = useState(false)
  const [copyRules, chooseRules] = useState(false)
  const sourceCount = game.automationRules?.filter(rule => rule.storeId === game.storeId).length ?? 0
  const [revision, remember] = useState(game.revision)
  const [pending, lock] = useState(false)
  const [error, explain] = useState('')
  const sending = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const { cashBalance: cash, maintenanceDebt, upgrade: { profit, batch, recovering }, second } = game
  const earned = game.earnedOn.length >= 7
  const closed = game.phase === 'evening' ? profit : game.priorProfit
  const goals = [
    ...(game.earnedOn.length < 6 ? [['До скидки 3%', closed, DISCOUNT_PROFIT] as const] : []),
    ['Прибыль за закрытые дни', closed, PROFIT_TARGET], ['Касса магазина № 1', cash, CASH_TARGET],
  ] as const
  const ready = canOpenNetwork(profit, cash, maintenanceDebt, recovering, batch, earned) &&
    game.phase === 'evening' && !game.bankrupt
  const amount = readAmount(value)
  const { first, half, available, maximum, valid } = allocation(cash, amount ?? 0)
  const fixed = maximum === MINIMUM
  const limit = Math.max(0, profit - game.personalBalance - game.invested - INVESTMENT)
  const share = Math.round(first * 100 / available)
  const set = (n: number) => edit(String(n / 100).replace('.', ','))
  useEffect(() => {
    const node = dialog.current
    if (!node || !page) return
    node.showModal()
    node.focus()
    node.scrollTo(0, 0)
  }, [page])

  if (second && second.activationDay <= game.day) return <Expansion game={game} disabled={disabled} command={command} />
  if (second && game.phase !== 'evening') return <PaidMap game={game} />
  if (second) return <div className={s.paid}>
    <PaidMap game={game} />
    <strong>{second.activationDay > game.day ? 'Магазин № 2 · Открытие завтра' : 'Два магазина'}</strong>
    <span>№ 1 · {money(cash)} / № 2 · {money(second.cashBalance)}</span>
    {second.activationDay > game.day && <span>Выключенных правил в № 2 · {game.automationRules?.filter(r => r.storeId === second.storeId).length ?? 0}</span>}
    <JournalLink view="development">Открытие сети →</JournalLink>
  </div>

  function pay() {
    if (sending.current || disabled || !ready || !valid || amount === null) return
    sending.current = true
    lock(true)
    command({ name: 'open_second_store', expectedRevision: revision, amount, copyPrices: copy, copyRules }, result => {
      sending.current = false
      lock(false)
      if (result.status === 'accepted') show(null)
      else {
        explain('Условия изменились. Проверьте кассу и распределите деньги заново.')
        show('goals')
      }
    })
  }
  const problem = amount === null ? 'Введите сумму в рублях с точностью до копейки.' :
    amount < MINIMUM ? 'Не хватает ' + money(MINIMUM - amount) + ' до минимума.' :
      amount > maximum ? 'Превышение на ' + money(amount - maximum) + '.' : ''
  return <>
    <LevelButton game={game} ready={ready} open={() => {
      set(MINIMUM); choose(false); chooseRules(false); explain(''); show('goals')
    }} />
    {page && <dialog ref={dialog} className={s.dialog} aria-labelledby="network-title"
      onCancel={e => { e.preventDefault(); if (!pending) show(null) }}>
      <header>
        {page !== 'goals' && <button className={s.back} aria-label="Назад" disabled={pending}
          onClick={() => show(page === 'confirm' ? 'settings' : page === 'settings' ? 'split' : 'goals')}>‹</button>}
        <h2 id="network-title">{titles[page]}</h2><span>День {game.day}</span>
      </header>
      {error && <p role="alert">{error}</p>}
      {page === 'goals' && <LevelMap game={game} />}
      <div className={s.grid}>
        {page === 'goals' ? <section>
          {goals.map(([label, current, target]) => <div key={label} className={s.goal} data-met={current >= target || (target === PROFIT_TARGET && earned)}>
            <div className={s.row}>{label}<b>{money(current)} / {money(target)}</b></div>
            <progress value={Math.max(0, current)} max={target} />
            {target === PROFIT_TARGET && earned ? 'Право получено' : current < target ? 'Не хватает ' + money(target - current) : 'Выполнено'}
          </div>)}
          {!!maintenanceDebt && <p className={s.warning}>Погасите долг {money(maintenanceDebt)}</p>}
          {recovering && <p className={s.warning}>Завершите восстановление</p>}
          {batch && <p className={s.warning}>Закройте партию под реализацию</p>}
          <div className={s.row}>Долг за содержание<b>{money(maintenanceDebt)}</b></div>
          <div className={s.row}>Восстановление<b>{recovering ? 'Идёт' : 'Не идёт'}</b></div>
          <div className={s.row}>Партия под реализацию<b>{batch ? 'Не закрыта' : 'Нет'}</b></div>
          {game.phase !== 'evening' && <p>Открытие можно подтвердить вечером после расчётов.</p>}
        </section> : <section className={s.cost}>
          <div className={s.row}>Касса магазина № 1<b>{money(cash)}</b></div>
          <div className={s.row}>Вложение<b>−{money(INVESTMENT)}</b></div>
          <div className={s.row}>На две кассы<b>{money(available)}</b></div>
          {page !== 'split' && <>
            <div className={s.row}>Перевод в № 2<b>{money(amount!)}</b></div>
            <div className={s.row}>Лимит вывода после<b>{money(limit)}</b></div>
          </>}
          <div className={s.row}>Содержание в день<b>700 → 1 400 ₽</b></div>
        </section>}
        {page === 'goals' ? <section className={s.cost}>
          <h3>От магазина к сети</h3>
          <div className={s.row}>Вложение<b>{money(INVESTMENT)}</b></div>
          <div className={s.row}>Останется на две кассы<b>{available >= 0 ? money(available) : 'Недостаточно денег'}</b></div>
          <div className={s.row}>Минимум на точку<b>{money(MINIMUM)}</b></div>
          <p>Наутро после оплаты откроется второй магазин с десятью пустыми полками. У каждой точки свои деньги и запасы.</p>
        </section> : <section>
          {page === 'split' && fixed && <p>При такой кассе возможно только равное распределение.</p>}
          {page === 'split' && !fixed && <>
            <label className={s.amount}>Перевод в магазин № 2, ₽
              <input inputMode="decimal" value={value} aria-invalid={!valid}
                onChange={event => edit(event.target.value)} />
            </label>
            <small>От {money(MINIMUM)} до {money(maximum)} включительно</small>
            <div className={s.options}>
              <button onClick={() => set(MINIMUM)}>Минимум</button>
              <button onClick={() => set(half)}>Поровну</button>
              <button onClick={() => set(maximum)}>Максимум</button>
            </div>
            {problem && <p className={s.warning} role="alert">{problem}</p>}
          </>}
          <div className={s.balances} aria-live="polite">
            <div>Останется в № 1<b>{amount === null ? '—' : money(first)}</b></div>
            <div>Получит № 2<b>{amount === null ? '—' : money(amount)}</b></div>
          </div>
          {valid && page === 'split' && <div className={s.goal}>
            <progress value={first} max={available} aria-label="Доля первого магазина" />
            <small>Магазин № 1 · {share}% / Магазин № 2 · {100 - share}%</small>
          </div>}
          {valid && (amount === MINIMUM || first === MINIMUM) &&
            <p className={s.warning}>Минимальной кассы может не хватить на полный день без пополнения.</p>}
          {page === 'split' && <p>До подтверждения деньги останутся в первой кассе.</p>}
          {page === 'settings' && <fieldset className={s.choices}>
            <legend>Розничные цены</legend>
            <label><input type="radio" name="prices" checked={!copy} onChange={() => choose(false)} /> Начальные цены</label>
            <label><input type="radio" name="prices" checked={copy} onChange={() => choose(true)} /> Скопировать цены магазина № 1</label>
            <small>Цены будут независимыми. Подтверждения продажи в убыток не переносятся.</small>
          </fieldset>}
          {page === 'settings' && sourceCount > 0 && <fieldset className={s.choices}>
            <legend>Автозакупки</legend>
            <label><input type="radio" name="rules" checked={!copyRules} onChange={() => chooseRules(false)} /> Без правил</label>
            <label><input type="radio" name="rules" checked={copyRules} onChange={() => chooseRules(true)} /> Скопировать правила магазина № 1</label>
            <small>Правил для копирования · {sourceCount}. Копии выключены. Настройки можно изменить независимо. История остаётся в первом магазине.</small>
          </fieldset>}
          {page === 'confirm' && <p><strong>{copy ? 'Копия цен магазина № 1' : 'Начальные цены'}</strong>
            {' · '}{copyRules ? 'Копий правил — ' + sourceCount + '. Все выключены' : 'Без правил автозакупки'}</p>}
          {page !== 'split' && <p>В магазине № 2 десять пустых полок. {!sourceCount && 'Правил автозакупок для переноса нет.'}</p>}
        </section>}
      </div>
      <footer>
        {ready && page === 'goals' && <small className={s.quote}>Вложить {money(INVESTMENT)} · останется {money(available)}</small>}
        <button disabled={pending} onClick={() => show(null)}>{page === 'goals' && !ready ? 'К обзору' : 'Отложить'}</button>
        {page === 'goals' && <button disabled={!ready || disabled} onClick={() => {
          remember(game.revision); show('split')
        }}>Распределить деньги</button>}
        {page === 'split' && <button disabled={!ready || !valid} onClick={() => show('settings')}>Выбрать настройки</button>}
        {page === 'settings' && <button onClick={() => show('confirm')}>Проверить открытие</button>}
        {page === 'confirm' && <button className={s.pay} disabled={disabled || pending || !ready || !valid} onClick={pay}>
          {pending ? 'Сохранение…' : 'Вложить 15 000 ₽ · открыть завтра'}</button>}
      </footer>
    </dialog>}
  </>
}
