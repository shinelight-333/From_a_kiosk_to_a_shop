import { useEffect, useRef, useState } from 'react'
import type { GameSnapshot } from '@contracts/economy'
import { levels } from '@shared/levels'
import { goals } from '@shared/finance'
import s from './Development.module.css'

// При загрузке игры уже полученные награды не показываем повторно.
export function Achievement({ game }: { game: GameSnapshot }) {
  const [shown, advance] = useState({ level: game.earnedOn.length, personal: game.achievements.length })
  const ref = useRef<HTMLDivElement>(null)
  const level = shown.level < game.earnedOn.length ? levels[shown.level] : undefined
  const personal = game.achievements[shown.personal]
  const title = level?.[0] ?? goals.find(g => g.code === personal?.code)?.title
  useEffect(() => {
    if (!title) return
    const node = ref.current!
    node.showPopover?.()
    const timer = window.setTimeout(() => advance(prev => level
      ? { ...prev, level: prev.level + 1 }
      : { ...prev, personal: prev.personal + 1 }), 3300)
    return () => window.clearTimeout(timer)
  }, [title, level])
  if (!title) return null
  return <div key={title} ref={ref} popover="manual" className={s.achievement} role="status" aria-atomic="true">
    <i aria-hidden="true">★</i>
    <div>Цель выполнена · {level ? 'Уровень ' + (shown.level + 1) : 'Личные деньги'}
      <strong>{title}</strong>
      {level && <span>{level[2]}</span>}
    </div>
  </div>
}
