import { useId } from 'react'
import type { NetworkMode } from '@shared/network'
import s from './NetworkPlay.module.css'

// Два ряда участков для большой сети, одна торговая улица для двух-трёх точек.
function lots(count: number) {
  const top = count % 2 ? [18, 50, 82] : [25, 75]
  const positions = top.map(x => ({ x, y: count > 3 ? 24 : 36 }))
  if (count > 3) positions.push({ x: 31, y: 77 }, { x: 69, y: 77 })
  return positions
}

function Street({ compact }: { compact: boolean }) {
  const id = useId()
  const road = compact ? 244 : 302
  const trees = compact ? [26, 78, 340, 664, 939, 980] : [16, 92, 345, 661, 928, 988]
  return <svg viewBox="0 0 1000 460" aria-hidden="true" stroke="none" fill="none">
    <defs>
      <radialGradient id={id + 'leaf'} cx="34%" cy="24%" r="80%">
        <stop stopColor="#c2dc55" /><stop offset=".58" stopColor="#80b342" /><stop offset="1" stopColor="#327248" />
      </radialGradient>
      <g id={id + 'crown'}>
        <circle r="35" fill={'url(#' + id + 'leaf)'} />
        <path d="M-19-9h2M-8-20h3M10-14h3M-4-1h2" stroke="#eefc9a" strokeOpacity=".5" strokeWidth="7" />
        <path d="M-18 10h3M4 20h3M17 8h2" stroke="#297345" strokeOpacity=".32" strokeWidth="8" />
      </g>
      <g id={id + 'tree'}>
        <ellipse rx="39" ry="10" fill="#32694b" opacity=".22" />
        <path d="M0 0v-68M0-29l-22-20M1-36l24-21" stroke="#805031" strokeWidth="11" />
        <path d="M-2-2v-44" stroke="#c7844b" strokeWidth="3" />
        <use href={'#' + id + 'crown'} x="-21" y="-62" />
        <use href={'#' + id + 'crown'} x="24" y="-63" />
        <use href={'#' + id + 'crown'} y="-89" />
      </g>
      <g id={id + 'flowers'}>
        <ellipse rx="38" ry="11" fill="#438358" />
        {[-23,0,23].map((x,i) => <g key={x} transform={'translate(' + x + ' ' + (i===1 ? -14 : -8) + ')'}>
          <circle r="15" fill="#79ac41" /><circle r="8" fill={i===1 ? '#ff7854' : '#fff6db'} />
          <circle r="3" fill="#fcb93c" />
        </g>)}
      </g>
      <g id={id + 'bench'}>
        <path d="M-32 0v-37M32 0v-37" stroke="#20453d" strokeWidth="7" />
        <path d="M-41-30h82M-41-19h82M-45-8h90" stroke="#ab572b" strokeWidth="10" />
        <path d="M-41-32h82M-41-21h82M-45-10h90" stroke="#ffc16b" strokeWidth="6" />
      </g>
      <pattern id={id + 'tiles'} width="45" height="22" patternUnits="userSpaceOnUse">
        <rect width="45" height="22" fill="#d2a37d" />
        <rect width="44" height="21" rx="3" fill="#f4d8b5" />
      </pattern>
    </defs>
    <rect width="1000" height="460" fill="#c7e6c1" />
    <path d="M-10 48Q240-18 513 49T1010 42V-10H-10Z" fill="#aed99e" />
    <path d="M-10 413Q140 378 409 420T1010 381V470H-10Z" fill="#b3dba7" />
    <rect y={road-90} width="1000" height="168" fill={'url(#' + id + 'tiles)'} />
    <rect y={road-36} width="1000" height="72" fill="#fdf1cf" />
    <rect y={road-30} width="1000" height="60" fill="#748a84" />
    <path d={'M0 ' + road + 'h1000'} stroke="#fff5c8" strokeWidth="4" strokeDasharray="28 23" />
    {[126,836].map(x => <path key={x} d={'M' + x + ' ' + (road-24) + 'h44v48h-44z'} fill="#748a84" />)}
    {[126,836].map(x => <path key={x} d={'M' + x + ' ' + (road-20) + 'h44m-44 13h44m-44 13h44m-44 13h44'}
      stroke="#fff6db" strokeWidth="7" strokeLinecap="butt" />)}
    {trees.map((x,i) => <use key={x} href={'#' + id + 'tree'} x={x} y={road-98-(i%2)*37} />)}
    {[48,350,652,952].map(x => <use key={x} href={'#' + id + 'flowers'} x={x} y={road-50} />)}
    <g transform={'translate(429 ' + (road-30) + ')'}>
      <ellipse cx="70" cy="58" rx="76" ry="8" fill="#20453d" opacity=".25" />
      <rect x="45" width="91" height="51" rx="6" fill="#fff6db" />
      <path d="M0 51V32L17 8h30v43" fill="#d94a2f" />
      <path d="M8 32l13-18h18v18z" fill="#afdcda" />
      <path d="M1 51h135" stroke="#20453d" strokeWidth="7" />
      <path d="M77 14h27v24H77z" fill="#d4914e" /><path d="M90 14v10" stroke="#ffe3a7" strokeWidth="6" />
      {[26,110].map(x => <circle key={x} cx={x} cy="52" r="9" stroke="#20453d" strokeWidth="7" fill="#fff6db" />)}
    </g>
    {[15,100,900,978].map((x,i) => <use key={x} href={'#' + id + 'tree'} x={x} y={438-i%2*34} />)}
    {[76,496,933].map(x => <use key={x} href={'#' + id + 'flowers'} x={x} y="448" />)}
    {(compact ? [500] : [274,500,726]).map(x => <use key={x} href={'#' + id + 'bench'} x={x} y="404" />)}
  </svg>
}

const awningColors = ['#e54329', '#237e72', '#d88723', '#397b9a', '#8855a6']

export function Storefront({ index }: { index: number }) {
  return <svg viewBox="0 0 42 38" width="38" aria-hidden="true">
    <rect x="4" y="7" width="34" height="30" rx="4" fill="#f3d09d" />
    <rect x="8" y="18" width="12" height="11" rx="2" fill="#add7c8" />
    <path d="M24 37V18h9v19" fill="#1c493f" />
    <path d="M1 4h40v7H1z" fill="#fff6db" />
    <path d="M1 1h40v4H1z M1 5h8v6a4 4 0 0 1-8 0z M17 5h8v6a4 4 0 0 1-8 0z M33 5h8v6a4 4 0 0 1-8 0z"
      fill={awningColors[index]} />
  </svg>
}

export function Shop({ index }: { index: number }) {
  const stripe = awningColors[index]
  return <svg viewBox="0 0 220 170" aria-hidden="true" fill="none" stroke="none">
    <ellipse cx="110" cy="157" rx="108" ry="12" fill="#20453d" opacity=".2" />
    <path d="M16 62h177v88L58 162l-42-17z" fill="#8b5132" />
    <path d="M20 65l38 8v84l-38-16z" fill="#dca571" />
    <path d="M25 86l23 7v38l-23-8z" fill="#a2d0c7" stroke="#20453d" strokeWidth="4" />
    <path d="M36 91v35m-10-22 20 7" stroke="#fff6db" strokeWidth="3" />
    <g transform="matrix(1 -.08 0 1 58 76)">
      <rect width="136" height="82" fill="#fed599" />
      <rect x="5" y="12" width="126" height="66" rx="3" fill="#23564a" />
      <rect x="10" y="18" width="76" height="38" rx="2" fill="#723e27" />
      <path d="M11 37h74M6 57h84" stroke="#ffba64" strokeWidth="5" />
      {['#49a1ce','#49a1ce','#ffbd4b','#ffbd4b','#fff6db'].map((color,i) =>
        <rect key={i} x={16+i*14} y="21" width="10" height="13" rx="3" fill={color} />)}
      {[21,40,59,76].map(x => <ellipse key={x} cx={x} cy="49" rx="8" ry="5" fill="#ed9846" />)}
      <rect x="94" y="18" width="31" height="55" rx="2" fill="#9aced0" />
      <path d="M96 48l26-22m-26 31 26-22" stroke="#fff6db" strokeOpacity=".6" strokeWidth="4" />
      <circle cx="100" cy="55" r="3" fill="#20453d" />
      {Array.from({ length: 10 },(_,i) => <path key={i} transform={'translate(' + i*14 + ' 0)'}
        d="M-4-11h14l8 24v4a7 7 0 01-14 0v-4z" fill={i%2 ? '#fff6db' : stripe} />)}
    </g>
    <path d="M4 55L96 7l109 43v11L54 75 4 64z" fill="#20453d" />
    <path d="M10 55L96 11l100 38L55 63z" fill="#47826b" />
    <path d="M9 55L96 11 55 63z" fill="#286056" />
    <path d="M55 63l41-52 8 47m42-5L96 11" stroke="#b7c77c" strokeWidth="2" />
  </svg>
}

export function NetworkMap({ points, open }: {
  points: { id: NetworkMode, title: string, status: string }[]
  open: (id: NetworkMode) => void
}) {
  const positions = lots(points.length)
  return <div className={s.map} role="group" aria-label="Карта сети" data-compact={points.length > 3}>
    <Street compact={points.length > 3} />
    {points.map((p,i) => {
      const { x, y } = positions[i]!
      return <button className={s.pin} key={p.id} data-ok={p.status === 'Всё в порядке'}
        style={{ left: x + '%', top: y + '%' }} onClick={() => open(p.id)}
        aria-label={'Карта · ' + p.title + ' · ' + p.status}>
        <Shop index={i} /><b>{i+1}</b>
      </button>
    })}
  </div>
}
