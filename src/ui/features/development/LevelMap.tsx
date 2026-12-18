import { useRef } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { DISCOUNT_PROFIT, LOCAL_RECEIPTS } from '@shared/levels'
import { branches, expansions, VICTORY, working, MINIMUM, CASH_TARGET, PROFIT_TARGET } from '@shared/network'
import { money } from '../overview/play'
import k from '../overview/Kiosk.module.css'
import s from './Development.module.css'

const levels = [
  ['Начинающий торговец', 'Новая игра', 'Ларёк, 10 000 ₽, 6 товаров и автозакупки'],
  ['Первый покупатель', 'Первый оплаченный чек', 'Бронзовая звезда'],
  ['Местный торговец', '50 чеков', 'Праздничная гирлянда на ларьке'],
  ['Предприниматель', '100 чеков и 5 000 ₽ прибыли', 'Право открыть магазин № 1'],
  ['Владелец магазина', 'Открыт магазин № 1', '10 товаров, 5 отделов и 2 кассы'],
  ['Известный магазин', '15 000 ₽ прибыли', 'Скидка 3% у обоих поставщиков'],
  ['Успешный бизнесмен', '30 000 ₽ прибыли', 'Право открыть магазин № 2'],
  ['Владелец сети', 'Открыт магазин № 2', 'Управление сетью и переводы'],
  ['Городская сеть', '100 000 ₽ прибыли', 'Право открыть магазин № 3'],
  ['Крупная компания', '3 магазина и 250 000 ₽ прибыли', 'Право открыть магазин № 4'],
  ['Торговая империя', '4 магазина и 500 000 ₽ прибыли', 'Право открыть магазин № 5'],
  ['Миллионер', '5 магазинов и 1 000 000 ₽ прибыли', 'Кубок и свободная игра'],
] as const

function next(game: GameSnapshot) {
  const { earnedOn, paidReceiptCount, upgrade, isStore, cashBalance, maintenanceDebt } = game
  const level = earnedOn.length
  if (level === 12) return '🏆 Миллионер'
  if (branches(game).some(p => p.activationDay > game.day)) return 'Карта развития'
  if (level >= 8) {
    const points = [game, ...working(game)]
    const step = expansions.find(e => e.count === points.length + 1)
    if (points.some(p => p.maintenanceDebt)) return 'Погасить долг'
    if (game.recovery) return 'Завершить восстановление'
    if (step && level >= step.level) {
      const need = step.cost + step.count * MINIMUM - points.reduce((n, p) => n + p.cashBalance, 0)
      return need > 0 ? 'В кассы ещё ' + money(need) : 'Открыть магазин № ' + step.count
    }
    const profit = game.phase === 'evening' ? upgrade.profit : game.priorProfit
    return 'Ещё ' + money(Math.max(0, (step?.profit ?? VICTORY) - profit)) + ' прибыли'
  }
  if (!isStore && game.storeOpeningDay) return 'Открытие завтра'
  if (maintenanceDebt) return 'Долг ' + money(maintenanceDebt)
  if (upgrade.batch) return 'Вернуть остатки партии'
  if (upgrade.recovering) return 'Завершить восстановление'
  if (level === 1) return 'Первая продажа'
  if (level === 2 || (level === 3 && paidReceiptCount < upgrade.targets.receipts)) {
    return paidReceiptCount + ' из ' + (level === 2 ? LOCAL_RECEIPTS : upgrade.targets.receipts) + ' чеков'
  }
  if (level === 3 || level === 5 || level === 6) {
    const target = level === 3 ? upgrade.targets.profit : level === 5 ? DISCOUNT_PROFIT : PROFIT_TARGET
    const remaining = target - (game.phase === 'evening' ? upgrade.profit : game.priorProfit)
    return remaining > 0 ? 'Ещё ' + money(remaining) + ' прибыли' : 'Итоги вечером'
  }
  const short = (isStore ? CASH_TARGET : upgrade.targets.cash) - cashBalance
  return short > 0 ? 'В кассу ещё ' + money(short) : isStore ? 'Открыть второй магазин' : 'Открыть магазин'
}

export function LevelButton({ game, open, ready = false }: {
  game: GameSnapshot, open: () => void, ready?: boolean
}) {
  const level = game.earnedOn.length
  const goal = next(game)
  const evening = game.phase === 'evening'
  return <button className={evening || game.isStore ? s.entry : k.badge}
    aria-label={'Развитие · Ур. ' + level + ' · ' + goal} data-ready={ready} onClick={open}>
    <b>{level >= 2 && <i className={s.star} aria-hidden="true">★</i>}Ур. {level}</b>
    <span>{goal} ›</span>
  </button>
}

export function LevelMap({ game }: { game: GameSnapshot }) {
  const level = game.earnedOn.length
  const [name, , reward] = levels[level - 1]!
  const stage = level < 5 ? 0 : level < 8 ? 1 : 2
  return <>
    <div className={s.map}>
      <div className={s.landmarks}>
        {['Ларёк', 'Магазин', 'Сеть'].map((title, i) => <b key={title} aria-current={i === stage ? 'step' : undefined}>
          <i />{i < stage && '✓ '}{title}
        </b>)}
      </div>
      <div className={s.reward}>
        <strong>Ур. {level} · {name}</strong>
        <span>{reward}</span>
        {game.victory && <strong>🏆 День {game.victory.day} · {money(game.victory.profit)}</strong>}
        {game.discountFrom && <small>С дня {game.discountFrom} оба поставщика дают ещё 3% после оптовой скидки. Действует и для автозакупок.</small>}
      </div>
    </div>
    <details className={s.levels}>
      <summary>Все уровни и награды · {level} из {levels.length}</summary>
      <ol>{levels.map(([title, condition, prize], index) =>
        <li key={title} data-earned={!!game.earnedOn[index]}>
          <strong>{title}</strong>
          <small>{game.earnedOn[index] && '✓ День ' + game.earnedOn[index] + ' · '}{condition}</small>
          <div>{prize}</div>
        </li>)}</ol>
    </details>
  </>
}

export function PaidMap({ game }: { game: GameSnapshot }) {
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <LevelButton game={game} open={() => dialog.current?.showModal()} />
    <dialog ref={dialog} className={s.dialog} aria-label="Развитие">
      <header><h2>Развитие</h2><span>День {game.day}</span></header>
      <LevelMap game={game} />
      <footer><button onClick={() => dialog.current?.close()}>К обзору</button></footer>
    </dialog>
  </>
}
