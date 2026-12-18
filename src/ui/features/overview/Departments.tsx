import { useLayoutEffect, useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { Outcome } from '@contracts/world'
import type { ProductId } from '@shared/product'
import { departments, level, labels, names } from '@shared/hall'
import { working } from '@shared/network'
import { fallbacks } from '@shared/automation'
import { JournalLink } from '../journal/Journal'
import { StatisticsButton, useSales } from './SalesStatistics'
import { Icon } from './Kiosk'
import { Price, remaining } from './Recovery'
import { money, type Play } from './play'
import s from './Store.module.css'

interface Props {
  game: GameSnapshot
  history: Outcome[]
  focus: number
  configure?: (id: ProductId) => void
  trading?: Pick<Play, 'command'> & { disabled: boolean }
  morning?: Pick<Play, 'command'> & { disabled: boolean, buy: (id: ProductId) => void }
  close?: () => void
}

export function Departments({ game, history, focus, configure, trading, morning, close }: Props) {
  const [tab, change] = useState('Остатки')
  const [only, filter] = useState(false)
  const [selected, select] = useState<ProductId>()
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const area = list.current
    const row = area?.querySelector('button[aria-expanded=true]')
    if (area && row) area.scrollTop += row.getBoundingClientRect().top - area.getBoundingClientRect().top
  }, [selected, tab, only])
  const [pending, lock] = useState(false)
  const [failure, fail] = useState(false)
  const yesterday = game.phase === 'morning'
  const day = yesterday ? game.day - 1 : game.day
  const previous = useSales(game.storeId, day, yesterday && day >= (working(game).find(p => p.storeId === game.storeId)?.activationDay ?? 1) ? day : 0)
  const dept = departments[focus]
  const groups = dept ? [dept] : departments
  const rows = groups.flatMap(group => group.ids.map(id => {
    const item = game.stock.find(row => row.id === id)!
    const lot = game.recovery?.items.find(i => i.productId === id && i.quantity)
    const quantity = item.quantity + remaining(game, id)
    const lines = history.flatMap(row => row.items.filter(i => i.productId === id))
    const record = previous?.find(r => r.productId === id)
    const sold = yesterday ? record?.soldQuantity ?? 0 : lines.reduce((sum, i) => sum + i.purchasedQuantity, 0)
    const shortage = yesterday ? record?.shortageQuantity ?? 0 : lines.reduce((sum, i) => sum + i.shortageQuantity, 0)
    const rule = game.automationRules?.find(r => r.storeId === game.storeId && r.productId === id)
    return { item, id, quantity, lot, rule, sold, shortage }
  }))
  const shown = rows.filter(r => !only || !r.quantity || r.shortage)
  const target = shown.find(r => r.id === selected) ?? shown.find(r => !r.quantity || r.shortage) ?? shown[0]
  return <section className={s.panel} aria-label="Отделы">
    <header>{dept && <Icon name={dept.ids[0]} />}<h2>{dept?.title ?? 'Все отделы'}</h2>
      {close && <button aria-label="Закрыть отдел" onClick={close}>×</button>}
    </header>
    <div className={s.tabs}>{['Остатки', 'Цены', 'Автозакупки'].map(t =>
      <button key={t} aria-pressed={tab === t} onClick={() => change(t)}>{t}</button>)}</div>
    <div ref={list} className={s.items} key={tab}>
      <label className={s.filter}>Только дефицит<input type="checkbox" checked={only}
        onChange={e => filter(e.target.checked)} /></label>
      {shown.map(({ item, id, quantity, lot, rule, sold, shortage }) => {
        const expanded = selected === id
        const cost = lot?.payout ?? (item.quantity ? item.ownedTotalCost / item.quantity : null)
        const price = lot?.price ?? item.retailPrice
        const status = rule?.enabled ? 'Включена' : rule?.pausedByRecovery ? 'Приостановлена' : 'Выключена'
        return <article key={id}>
          <button className={s.row} aria-expanded={expanded} onClick={() => { fail(false); select(expanded ? undefined : id) }}>
            <Icon name={id} /><b>{names[id]}</b>
            <span>{tab === 'Цены' ? money(price) : tab === 'Автозакупки' ? status : quantity + ' шт.'}</span>
            <span aria-hidden="true">{expanded ? '⌃' : '⌄'}</span>
            {(!quantity || !!shortage) && <small>{[!quantity && 'Пустая полка', !!shortage &&
              (yesterday ? 'Вчера' : 'Сегодня') + ' не хватило ' + shortage + ' шт.'].filter(Boolean).join(' · ')}</small>}
          </button>
          {expanded && <div className={s.info}>
            {tab === 'Остатки' && <>
              <b>{yesterday ? 'Вчера' : 'Сегодня'} · продано {sold} шт. · не хватило {shortage} шт.</b>
              <div>{labels[level(quantity)]} · {item.unit}</div>
              {lot && <div>Под реализацию {lot.quantity} шт. · Свой запас {item.quantity} шт.</div>}
              <div>Автозакупка · {status}</div>
              <StatisticsButton game={game} productId={id} />
            </>}
            {tab === 'Цены' && (morning ? <>
              <Price game={game} id={id} {...morning} />
              {lot && <details><summary>Под реализацию</summary><Price game={game} id={id} batch {...morning} /></details>}
            </> : <>
              <div>{lot ? 'Поставщику' : 'Себестоимость'} · {cost === null ? '—' : money(cost)}</div>
              <div>Розница · {money(price)}</div>
              {cost !== null && <div>{price < cost ? 'Убыток' : 'Прибыль'} · {money(Math.abs(price - cost))} за шт.</div>}
              <small>Цены можно изменить утром.</small>
            </>)}
            {tab === 'Автозакупки' && <>
              {rule && <>
                <b>{rule.supplierId === 'city_warehouse' ? 'Городской склад' : 'Оптовая база'}</b>
                <div>Если меньше {rule.threshold} шт. · до {rule.initialTarget} шт.</div>
                <div>Резерв кассы · {money(rule.cashReserve)}</div>
                {rule.supplierId === 'wholesale_market' && <small>При недоборе · {fallbacks[rule.wholesaleFallback]}</small>}
                {rule.enabled && rule.retryAvailableCash !== undefined && <small>Повтор при изменении доступной суммы.</small>}
                {rule.lastEvaluationId && <JournalLink recordId={rule.lastEvaluationId}>Последняя проверка</JournalLink>}
                {rule.enabled && trading && <button disabled={pending || trading.disabled} onClick={() => {
                  lock(true)
                  trading.command({ name: 'disable_automation_rule', storeId: game.storeId, ruleId: rule.id }, result => {
                    lock(false)
                    fail(result.status !== 'accepted')
                  })
                }}>Отключить автозакупку</button>}
                {failure && <small role="alert">Не удалось отключить правило.</small>}
              </>}
              {configure ? <button onClick={() => configure(id)}>{rule ? 'Изменить правило' : 'Настроить автозакупку'}</button> :
                <small>Настройка доступна утром.</small>}
            </>}
          </div>}
        </article>
      })}
      {!shown.length && <p>Дефицита нет.</p>}
      {only && <button className={s.all} onClick={() => filter(false)}>Показать все товары ({rows.length}) ›</button>}
    </div>
    {morning && <button className={s.buy} disabled={morning.disabled || !target} onClick={() => target && morning.buy(target.id)}>
      <Icon name="buy" />Докупить{target && ' · ' + names[target.id]}</button>}
  </section>
}
