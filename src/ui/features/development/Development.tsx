import { useEffect, useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { LevelButton, LevelMap, PaidMap } from './LevelMap'
import { Network } from './Network'
import { departments } from '@shared/hall'
import { money, type Play } from '../overview/play'
import { JournalLink } from '../journal/Journal'
import s from './Development.module.css'

type Props = Pick<Play, 'command' | 'Scene'> & { game: GameSnapshot, disabled: boolean }

function goals(game: GameSnapshot) {
  const { profit, targets } = game.upgrade
  return [
    { label: 'Оплаченные чеки', value: game.paidReceiptCount, target: targets.receipts, format: String },
    { label: 'Прибыль за закрытые дни', value: game.phase === 'evening' ? profit : game.priorProfit, target: targets.profit,
      earned: game.earnedOn.length >= 4, format: money },
    { label: 'Касса', value: game.cashBalance, target: targets.cash, format: money },
  ]
}

export function Development({ game, disabled, command, Scene }: Props) {
  const [page, show] = useState<'goals' | 'confirm' | null>(null)
  const [revision, remember] = useState(game.revision)
  const [waiting, lock] = useState(false)
  const [error, explain] = useState('')
  const sending = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const { upgrade: u, storeOpeningDay, phase } = game
  const evening = phase === 'evening'
  const confirm = page === 'confirm'
  const ready = evening && u.eligible && !game.bankrupt && !storeOpeningDay
  const limit = Math.max(0, Math.min(u.after, u.profit - game.personalBalance - u.cost))
  useEffect(() => {
    if (!page) return
    const node = dialog.current
    node?.showModal()
    node?.focus()
    node?.scrollTo(0, 0)
  }, [page])

  if (game.isStore) return <Network game={game} disabled={disabled} command={command} />
  if (storeOpeningDay) return <div className={s.paid}>
    <PaidMap game={game} />
    <strong>Магазин № 1 · День {storeOpeningDay}</strong>
    <JournalLink view="development">Вложено {money(game.invested)} →</JournalLink>
  </div>

  function pay() {
    if (!ready || disabled || sending.current) return
    sending.current = true
    lock(true)
    command({ name: 'upgrade_to_store', expectedRevision: revision }, result => {
      sending.current = false
      lock(false)
      if (result.status === 'accepted') show(null)
      else {
        explain('Условия изменились. Проверьте сумму в кассе и подтвердите заново.')
        show('goals')
      }
    })
  }
  return <>
    <LevelButton game={game} ready={ready} open={() => { explain(''); show('goals') }} />
    {page && <dialog ref={dialog} className={s.dialog} aria-labelledby="development-heading"
      onCancel={e => { e.preventDefault(); if (!waiting) show(null) }}>
      <header><h2 id="development-heading">{confirm ? 'Открытие магазина' : 'Развитие'}</h2>
        <span>День {game.day}</span></header>
      {error && <p role="alert">{error}</p>}
      {!confirm && <LevelMap game={game} />}
      <div className={s.grid}>
        {confirm ? <div className={s.preview}>
          <Scene hall time={0} paused speed={1} queue={[]} stock={departments.flatMap(d => d.ids.map(id =>
            game.stock.find(i => i.id === id)?.quantity ?? 0))} onShelf={() => {}} onVisitor={() => {}} />
          <b>Будущий зал · 5 отделов · 2 кассовых места</b>
        </div> : <section>
          {goals(game).map(({ label, value, target, format, earned }) => <div key={label} className={s.goal}
            data-met={value >= target || !!earned}>
            <div className={s.row}>{label}<b>{format(value)} / {format(target)}</b></div>
            <progress aria-label={label} value={Math.max(0, Math.min(target, value))} max={target} />
            <small>{earned ? 'Право получено' : value >= target ? 'Выполнено' : 'Не хватает ' + format(target - value)}</small>
          </div>)}
          <div className={s.row}>Долг за содержание<b>{money(game.maintenanceDebt)}</b></div>
          <div className={s.row}>Восстановление<b>{u.recovering ? 'Идёт' : 'Не идёт'}</b></div>
          <div className={s.row}>Партия под реализацию<b>{u.batch ? 'Не закрыта' : 'Нет'}</b></div>
        </section>}
        <section className={s.cost}>
          <h3>{confirm ? 'Магазин откроется утром' : 'Следующая цель · Магазин'}</h3>
          <div className={s.row}>Касса ларька<b>{money(game.cashBalance)}</b></div>
          <div className={s.row}>Вложение<b>{money(-u.cost)}</b></div>
          <div className={s.row}>Останется в кассе<b>{u.after < 0 ? 'Недостаточно денег' : money(u.after)}</b></div>
          <div className={s.row}>Минимум после оплаты<b>{money(u.reserve)}</b></div>
          <div className={s.row}>Содержание в день<b>250 → 700 ₽</b></div>
          {confirm && <>
            <div className={s.row}>Запасы сохранятся<b>{money(game.stock.reduce((sum, i) => sum + i.ownedTotalCost, 0))}</b></div>
            <div className={s.row}>Лимит вывода после<b>{money(limit)}</b></div>
          </>}
          <p>В зале будет 5 отделов, 10 товаров и 2 кассовых места. Цены и запасы шести товаров сохранятся. Четыре новые полки будут пустыми.</p>
          {u.after === u.reserve && <p className={s.warning}>На полный день запаса может не хватить.
            Утром проверьте полки перед закупкой.</p>}
          {!evening && <small>Решение доступно вечером после расчётов.</small>}
        </section>
      </div>
      <footer>
        {ready && !confirm && <small className={s.quote}>Вложить {money(u.cost)} · останется {money(u.after)}</small>}
        <button disabled={waiting} onClick={() => show(null)}>{ready ? 'Отложить' :
          evening ? 'Назад к итогам' : 'К обзору'}</button>
        {ready && (confirm ? <button className={s.pay} disabled={disabled || waiting} onClick={pay}>
          {waiting ? 'Записываем вложение…' : 'Вложить ' + money(u.cost)}</button> :
          <button onClick={() => { remember(game.revision); show('confirm') }} disabled={disabled}>Открыть магазин →</button>)}
      </footer>
    </dialog>}
  </>
}
