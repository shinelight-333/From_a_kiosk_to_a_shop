import { useEffect, useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { Icon } from '../overview/Kiosk'
import k from '../overview/Kiosk.module.css'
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
    { label: 'Прибыль с начала игры', value: profit, target: targets.profit, format: money },
    { label: 'Касса', value: game.cashBalance, target: targets.cash, format: money },
  ]
}

function goalText(game: GameSnapshot) {
  const { batch, recovering } = game.upgrade
  if (game.maintenanceDebt) return 'Погасите долг ' + money(game.maintenanceDebt)
  if (batch) return 'Закройте партию под реализацию'
  if (recovering) return 'Завершите восстановление'
  const next = goals(game).filter(g => g.value < g.target)
    .sort((a, b) => b.value / b.target - a.value / a.target)[0]
  if (!next) return game.phase === 'evening' ? 'Можно открыть магазин' : 'Подтверждение вечером'
  const missing = next.format(next.target - next.value)
  return next.label + ' · не хватает ' + missing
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
    <strong>Открытие завтра · День {storeOpeningDay}</strong>
    <JournalLink view="development">Вложено {money(game.invested)} →</JournalLink>
  </div>

  const level = game.paidReceiptCount >= 50 ? 3 : game.paidReceiptCount ? 2 : 1
  const next = level === 1 ? 'Первая продажа' : level === 2 ? game.paidReceiptCount + ' из 50 чеков' : 'Открыть магазин'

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
    <button className={evening ? s.entry : k.badge} aria-label={evening ? undefined : 'Развитие · Ур. ' + level + ' · ' + next}
      data-ready={ready} onClick={() => { explain(''); show('goals') }}>
      {evening ? <>Развитие <span>{goalText(game)} →</span></> : <>
        <b><Icon name="star" />Ур. {level}</b>{next}<span aria-hidden="true">›</span>
      </>}
    </button>
    {page && <dialog ref={dialog} className={s.dialog} aria-labelledby="development-heading"
      onCancel={e => { e.preventDefault(); if (!waiting) show(null) }}>
      <header><h2 id="development-heading">{confirm ? 'Открытие магазина' : 'Развитие'}</h2>
        <span>День {game.day}</span></header>
      {error && <p role="alert">{error}</p>}
      <div className={s.grid}>
        {confirm ? <div className={s.preview}>
          <Scene hall time={0} paused speed={1} queue={[]} stock={departments.flatMap(d => d.ids.map(id =>
            game.stock.find(i => i.id === id)?.quantity ?? 0))} onShelf={() => {}} onVisitor={() => {}} />
          <b>Будущий зал · 5 отделов · 2 кассовых места</b>
        </div> : <section>
          <div className={s.path}><b>Ларёк</b><b>Магазин</b><b>Сеть</b></div>
          {!evening && <p><strong>{next}</strong> · {goalText(game)}</p>}
          {goals(game).map(({ label, value, target, format }) => <div key={label} className={s.goal}
            data-met={value >= target}>
            <div className={s.row}>{label}<b>{format(value)} / {format(target)}</b></div>
            <progress aria-label={label} value={Math.max(0, Math.min(target, value))} max={target} />
            <small>{value >= target ? 'Выполнено' : 'Не хватает ' + format(target - value)}</small>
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
          <p>В зале будет 5 отделов, 10 товаров и 2 кассовых места. Сохранятся цены, запасы, история, личные деньги и достижения.</p>
          {u.after === u.reserve && <p className={s.warning}>На полный день запаса может не хватить.
            Утром проверьте полки перед закупкой.</p>}
          {!evening && <small>Решение доступно вечером после расчётов.</small>}
        </section>
      </div>
      <footer>
        <button disabled={waiting} onClick={() => show(null)}>{ready ? 'Отложить' :
          evening ? 'Назад к итогам' : 'К обзору'}</button>
        {ready && (confirm ? <button className={s.pay} disabled={disabled || waiting} onClick={pay}>
          {waiting ? 'Записываем вложение…' : 'Вложить ' + money(u.cost)}</button> :
          <button onClick={() => { remember(game.revision); show('confirm') }} disabled={disabled}>Открыть магазин →</button>)}
      </footer>
    </dialog>}
  </>
}
