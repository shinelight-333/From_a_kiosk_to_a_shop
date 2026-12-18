import { useState, type ReactNode } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { PRODUCT_IDS, type ProductId } from '@shared/product'
import { branches, numberOf } from '@shared/network'
import { money, type Play } from './play'
import { Popup } from './Popup'
import k from './Kiosk.module.css'

const symbols = ['kiosk', 'coin', 'sun', 'star', 'buy', 'price', 'auto', 'cash', 'box', 'ticket'] as const
export function Icon({ name }: { name: typeof symbols[number] | ProductId }) {
  if (name === 'tea' || name === 'chocolate' || name === 'cheese' || name === 'yogurt') {
    return <i aria-hidden="true" className={k.extra} data-item={name} />
  }
  const index = [...symbols, ...PRODUCT_IDS].indexOf(name)
  return <i aria-hidden="true" className={k.icon} style={{
    backgroundPosition: (index % 4) * 100 / 3 + '% ' + Math.floor(index / 4) * 100 / 3 + '%',
  }} />
}

export function StartScreen({ Scene, start, busy, children }: Pick<Play, 'Scene'> & { start: () => void, busy: boolean, children: ReactNode }) {
  const [help, show] = useState(false)
  return <main className={k.start}>
    <h1>От ларька<br />до торговой<br />сети</h1>
    <div className={k.startArt} aria-hidden="true">
      <Scene preview stock={[]} queue={[]} time={0} paused speed={1} onShelf={() => {}} onVisitor={() => {}} />
    </div>
    <div className={k.launch}>
      <strong><Icon name="coin" />В кассе 10 000 ₽</strong>
      <button className={k.primary} disabled={busy} onClick={start}>
        Начать игру <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 12h19M13 4l8 8-8 8" /></svg>
      </button>
      <button className={k.help} aria-label="Как хранится прогресс" onClick={() => show(true)}>
        Автосохранение в этом браузере <b aria-hidden="true">i</b>
      </button>
    </div>
    {help && <Popup icon={<Icon name="kiosk" />} title="Хранение игры" close={() => show(false)} cancel="К игре">{children}</Popup>}
  </main>
}

export function KioskBar({ game, tools, simulation, stock, navigation }: {
  navigation?: ReactNode, game: GameSnapshot, tools: ReactNode, simulation: ReactNode, stock: () => void
}) {
  const [settings, show] = useState(false)
  const evening = game.phase === 'evening'
  const network = evening ? game.second : undefined
  const amount = money(game.cashBalance + (network ? branches(game).reduce((n, p) => n + p.cashBalance, 0) : 0))
  return <header className={k.bar}>
    {navigation ?? <button className={k.point} data-shop={game.isStore} onClick={stock}><Icon name="kiosk" />
      {network ? 'Сеть' : game.isStore ? 'Магазин № ' + (numberOf(game.storeId)) : 'Ларёк'}
      <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M3 7l7 7 7-7" /></svg>
    </button>}
    <span data-long={game.day > 9}>{evening ? '☾' : <Icon name="sun" />} День {game.day} · {evening ? 'Вечер' : game.phase === 'morning' ? 'Утро' : game.isPaused ? 'Пауза' : 'Торговля'}</span>
    <strong data-long={amount.length > 10}><Icon name="coin" />{amount}</strong>
    {simulation && <div className={k.simulation}>{simulation}</div>}
    <button className={k.gear} aria-label="Настройки" onClick={() => show(true)}>
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path fillRule="evenodd" d="M10 1h4l.6 2.8 2.1.9 2.5-1.6 2.7 2.8-1.5 2.4.8 2.1 2.8.6v3l-2.8.6-.8 2.1 1.5 2.4-2.7 2.8-2.5-1.6-2.1.9L14 24h-4l-.6-2.8-2.1-.9-2.5 1.6-2.7-2.8 1.5-2.4-.8-2.1L0 14v-3l2.8-.6.8-2.1-1.5-2.4 2.7-2.8 2.5 1.6 2.1-.9ZM12 8a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9" />
      </svg>
    </button>
    {settings && <Popup title="Настройки" close={() => show(false)}>
      <div className={k.tools}>{tools}</div>
    </Popup>}
  </header>
}

export function StreetScene({ children, level, time = 0 }: { children: ReactNode, level: number, time?: number }) {
  const dusk = Math.max(0, Math.min(1, (time - 72000) / 48000))
  return <section className={k.street} aria-label="Улица у ларька">
    <div className={k.stage}>
      {children}
      {level >= 3 && <svg className={k.flags} viewBox="0 0 300 30" preserveAspectRatio="none" aria-label="Праздничная гирлянда">
        <path d="M0 1Q75 29 150 1Q225 29 300 1" stroke="#57321b" strokeWidth="2" fill="none" />
        {Array.from({ length: 20 }, (_, i) => {
          const t = (i % 10 + .5) / 10
          return <path key={i} d="M-6 0H6L0 12Z" stroke="#833b12" strokeWidth=".55"
            fill={['#ffc934','#ef4d2a','#53c7ad','#fff6c1'][i % 4]}
            transform={'translate(' + (7.5 + i * 15) + ' ' + (1 + 56 * t * (1 - t)) + ') rotate(' + (20 - 40 * t) + ')'} />
        })}
      </svg>}
      <div className={k.dusk} style={{ opacity: dusk }} />
    </div>
  </section>
}
