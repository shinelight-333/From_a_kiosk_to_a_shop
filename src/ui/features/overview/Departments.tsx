import { useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import type { Outcome } from '@contracts/world'
import type { ProductId } from '@shared/product'
import { departments, level, names } from '@shared/hall'
import { fallbacks } from '@shared/automation'
import { demandFor, ruleTarget } from '@shared/target'
import { JournalLink } from '../journal/Journal'
import { AdaptationButton } from '../automation/Adaptation'
import { money, type Play } from './play'
import s from './Trading.module.css'

const states = ['Пустая полка', 'Критический остаток', 'Низкий запас', 'Достаточный запас', 'Полная полка']

export function Departments({ game, history, focus, configure, trading }: {
  game: GameSnapshot, history: Outcome[], focus: number, configure?: (id: ProductId) => void
  trading?: Pick<Play, 'command'> & { disabled: boolean }
}) {
  const list = useRef<HTMLElement>(null)
  const [pending, lock] = useState(false)
  const [failure, fail] = useState(false)
  const [selected, select] = useState<ProductId | undefined>(departments[focus]?.ids[0])
  const product = (id: ProductId) => game.stock.find(row => row.id === id)!
  const batch = (id: ProductId) => game.recovery?.items.find(i => i.productId === id && i.quantity)
  const quantity = (id: ProductId) => product(id).quantity + (batch(id)?.quantity ?? 0)
  const item = selected && product(selected)
  const rule = game.automationRules?.find(r => r.storeId === game.storeId && r.productId === selected)
  const target = rule && ruleTarget(rule, demandFor(game.demandTargets, game.storeId, rule.productId))
  const lot = selected && batch(selected)
  const cost = lot?.payout ?? (item?.quantity ? item.ownedTotalCost / item.quantity : null)
  const price = lot?.price ?? item?.retailPrice ?? 0
  const lines = history.flatMap(row => row.items.filter(i => i.productId === selected))
  return <section ref={list} className={s.departments}>
    {item && <div className={s.product} aria-live="polite">
      <h3>{item.name} · {item.unit}</h3>
      <p>{states[level(quantity(item.id))]} · {quantity(item.id)} шт.</p>
      {lot && <p>Под реализацию {lot.quantity} шт. · Свой запас {item.quantity} шт.</p>}
      <div className={s.line}>{lot ? 'Поставщику за штуку' : 'Себестоимость за штуку'}
        <b>{cost === null ? '—' : money(cost)}</b></div>
      <div className={s.line}>Розничная цена<b>{money(price)}</b></div>
      <div className={s.line}>{cost !== null && price < cost ? 'Убыток' : 'Прибыль'} за штуку
        <b>{cost === null ? '—' : money(Math.abs(price - cost))}</b></div>
      <div className={s.line}>Продано сегодня<b>{lines.reduce((sum, i) => sum + i.purchasedQuantity, 0)} шт.</b></div>
      <div className={s.line}>Дефицит сегодня<b>{lines.reduce((sum, i) => sum + i.shortageQuantity, 0)} шт.</b></div>
      <small>Автозакупка {rule?.enabled ? 'включена' : rule?.pausedByRecovery ? 'приостановлена при получении помощи' : 'выключена'} · {rule && target ? 'Порог ' + rule.threshold + ' шт. · ' +
        (rule.mode === 'adaptive' ? 'Адаптивная цель ' : 'Цель ') + target.currentTarget + ' шт.' : 'Порог не задан'}</small>
      {rule && trading && <>
        <small>{rule.supplierId === 'city_warehouse' ? 'Городской склад' : 'Оптовая база'} · Резерв {money(rule.cashReserve)}</small>
        {rule.supplierId === 'wholesale_market' && <small>При недоборе минимума · {fallbacks[rule.wholesaleFallback]}</small>}
        {rule.enabled && rule.retryAvailableCash !== undefined && <small>Не хватает денег. Повторная проверка при изменении доступной суммы.</small>}
        {rule.lastEvaluationId && <JournalLink recordId={rule.lastEvaluationId}>Последняя проверка</JournalLink>}
        {rule.enabled && <button disabled={pending || trading.disabled} onClick={() => {
          lock(true)
          fail(false)
          trading.command({ name: 'disable_automation_rule', storeId: game.storeId, ruleId: rule.id }, result => {
            lock(false)
            fail(result.status !== 'accepted')
          })
        }}>Отключить автозакупку</button>}
        {failure && <small role="alert">Не удалось отключить правило. Проверьте состояние магазина.</small>}
      </>}
      <AdaptationButton game={game} productId={item.id} />
      {configure && <button onClick={() => configure(item.id)}>
        {rule ? 'Изменить правило' : 'Настроить автозакупку'}
      </button>}
    </div>}
    {departments.map(dept => <section key={dept.title}>
      <h3>{dept.title}</h3>
      {dept.ids.map(id => {
        const n = quantity(id)
        return <button key={id} aria-pressed={id === selected} onClick={() => {
          fail(false)
          select(id)
          list.current?.scrollTo(0, 0)
        }}>
          <b>{names[id]}</b><span>{states[level(n)]}
            {game.automationRules?.some(r => r.enabled && r.storeId === game.storeId && r.productId === id) &&
              ' · Автозакупка'}</span><b>{n} шт.</b>
        </button>
      })}
    </section>)}
  </section>
}
