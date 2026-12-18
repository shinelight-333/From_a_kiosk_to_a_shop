import { useEffect, useRef, useState } from 'react'
import { Application, CanvasSource, Container, Rectangle, Sprite, Texture } from 'pixi.js'
import type { Customer, SceneProps } from '@contracts/world'
import { departments, level } from '@shared/hall'
import { evening } from './kiosk'
import { PRODUCT_IDS } from '@shared/product'
import { oval, street, type Pen } from './art'
import { arm, balloon, body, leg } from './people'
import { interior, parcel, shelves, van } from './shop'

function picture(w: number, h: number, draw: (c: Pen) => void) {
  const resource = document.createElement('canvas')
  resource.width = w * 2
  resource.height = h * 2
  const c = resource.getContext('2d')!
  c.scale(2, 2)
  draw(c)
  return new Texture({ source: new CanvasSource({ resource, resolution: 2 }) })
}

function actor(n: number, guest?: Customer, reaction = '') {
  const group = new Container()
  const pieces: Sprite[] = []
  function part(w: number, h: number, x: number, y: number, draw: (c: Pen) => void) {
    const sprite = group.addChild(new Sprite(picture(w, h, draw)))
    pieces.push(sprite)
    sprite.position.set(x,y)
    return sprite
  }
  part(90,22,-45,-11,c => oval(c,45,11,42,10,'#442d2952'))
  const legs = [-1,1].map(side => {
    const foot = part(30,46,side*10,-37,c => leg(c,n))
    foot.pivot.set(18,8)
    return foot
  })
  const head = part(78,112,-39,-136,c => body(c,n,reaction))
  const hand = part(48,85,5,-65,c => arm(c,n,reaction.endsWith('purchase')))
  hand.pivot.set(32,11)
  const bubble = guest && part(116,66,-58,-206,c => balloon(c,guest))
  return {
    group,
    pose(x: number,y: number,t: number,moving: boolean,scale: number,offset: number,flip=false) {
      group.position.set(x,y)
      group.scale.set(scale)
      const stride = moving ? Math.sin(t*.015+n) : 0
      const lift = moving ? Math.abs(stride)*4 : Math.sin(t*.004+n)*1.3
      legs[0]!.rotation = stride * .53
      legs[1]!.rotation = -stride * .53
      head.y = -136 - lift
      hand.y = -65 - lift
      hand.rotation = stride * .45
      if (bubble) bubble.y = -206 - offset - lift
      if (flip) {
        group.scale.x *= -1
        if (bubble) {
          bubble.scale.x = -1
          bubble.x = 58
        }
      } else if (bubble) {
        bubble.scale.x = 1
        bubble.x = -58
      }
    },
    dispose() {
      for (const sprite of pieces) sprite.texture.destroy(true)
      group.destroy({ children: true })
    },
  }
}

const clamp = (n: number) => Math.min(1, Math.max(0, n))
function build(app: Application, latest: () => SceneProps) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const stage = app.stage
  const hall = !!latest().hall
  stage.addChild(new Sprite(picture(940,600,hall ? interior : street)))
  const goods = stage.addChild(new Sprite())
  let previous = ''
  const people = new Map<string, ReturnType<typeof actor>>()
  const warehouse = picture(220,130,van)
  const market = picture(220,130,c => van(c,true))
  stage.once('destroyed', () => {
    if (!warehouse.destroyed) warehouse.destroy(true)
    if (!market.destroyed) market.destroy(true)
  })
  const parcelTexture = picture(56,48,parcel)
  const unload = stage.addChild(new Container())
  const crates = [0,1,2].map(() => unload.addChild(new Sprite(parcelTexture)))
  const truck = unload.addChild(new Sprite(warehouse))
  unload.position.set(hall ? -225 : -32, hall ? 56 : 33)
  unload.scale.set(.86)
  const highlight = picture(138,44,c => {
    c.beginPath()
    c.roundRect(2,2,134,40,10)
    c.strokeStyle = '#ffdb69'
    c.lineWidth = 4
    c.stroke()
  })
  const markers = (hall ? departments.flatMap(d => d.ids) : PRODUCT_IDS.slice(0,6)).map((id,i) => {
    const sprite = stage.addChild(new Sprite(highlight))
    if (hall) sprite.position.set(104 + Math.floor(i/2)*149, 140 + i%2*44)
    else {
      const x = 245 + i%2*121
      sprite.position.set(x, 266 - (x-235)*.121 + Math.floor(i/2)*42)
      sprite.skew.y = -.12
      sprite.scale.x = .86
    }
    return { id, sprite }
  })
  stage.once('destroyed', () => {
    if (!highlight.destroyed) highlight.destroy(true)
    if (!parcelTexture.destroyed) parcelTexture.destroy(true)
  })
  truck.visible = false
  for (let i=0;i<(hall ? departments.length : 6);i++) {
    const zone = stage.addChild(new Container())
    const x = 245 + i%2*121
    zone.hitArea = hall ? new Rectangle(99+i*149,104,148,146) :
      new Rectangle(x, 268 - (x-235)*.121 + Math.floor(i/2)*42, 119, 42)
    zone.eventMode = 'static'
    zone.cursor = 'pointer'
    zone.on('pointertap',() => latest().onShelf(i))
  }
  let source: SceneProps | undefined
  let anchor = 0

  function frame() {
    const state = latest()
    const now = performance.now()
    const age = now - (state.delivery ?? 0)
    const elapsed = age % 4200
    const trip = Math.floor(age / 4200)
    const supplier = state.suppliers?.[trip]
    const delivery = !!state.delivery && !!supplier && !reduced.matches
    if (delivery) truck.texture = supplier === 'wholesale_market' ? market : warehouse
    if (source===state && (state.paused || reduced.matches) && !truck.visible && !delivery) return
    if (source!==state) {
      source=state
      anchor=now
    }
    const levels = state.stock.map(level)
    const key = levels.join('.')
    if (key !== previous) {
      if (previous) goods.texture.destroy(true)
      goods.texture = picture(940,600,c => shelves(c,hall,levels))
      previous=key
    }
    const fast = reduced.matches
    const t = state.time + (state.paused || fast ? 0 : Math.min(90,now-anchor)*state.speed)
    const used = new Set<string>()
    function show(key: string,n: number,guest?: Customer,reaction='') {
      used.add(key)
      let person = people.get(key)
      if (!person) {
        person=actor(n,guest,reaction)
        people.set(key,person)
        stage.addChild(person.group)
        if(guest || reaction) {
          person.group.cursor='pointer'
          person.group.eventMode='static'
          person.group.on('pointertap',() => latest().onVisitor(n))
        }
      }
      return person
    }
    if (!hall) {
      const last = state.last
      for (const [i,g] of state.queue.entries()) {
        const slide = fast || !last || g.arrives >= last.time ? 0 : 1-clamp((t-last.time)/550)
        const enter = fast ? 0 : 1-clamp((t-g.arrives)/750)
        const x = 370 + (i+slide)*125
        const person = show('guest'+g.number,g.number,g)
        person.pose(x+(995-x)*enter, 495-(i+slide)*18, fast?0:t, enter>0 || slide>0, .93, i%2*62)
      }
      if (!fast && last && t-last.time < 1350) {
        const p = clamp((t-last.time)/1350)
        const leaving = show('exit'+last.number,last.number,undefined,last.outcome)
        leaving.pose(370-425*p,495+48*Math.sin(p*Math.PI),t,true,.93,0)
      }
    }
    const shelfX = (index: number) => 173 + 149 * index
    const departmentX = (g: Customer) => shelfX(g.route?.departments.at(-1) ??
      departments.findIndex(dept => dept.ids.some(id => id === g.requests[0]?.productId)))
    for (const guest of state.browsing ?? []) {
      const route = guest.route
      const start = route?.entrance ?? guest.arrives - 6000
      const progress = clamp((t - start) / Math.max(1, guest.arrives - start))
      const stops = route?.departments ?? [departments.findIndex(d => d.ids.some(id => id === guest.requests[0]?.productId))]
      // Покупатели идут по проходу перед прилавками и останавливаются напротив отделов.
      const aisle = clamp((progress - .27) / .73) * stops.length
      const index = Math.min(stops.length - 1, Math.floor(aisle))
      const offset = (guest.number%3-1)*32
      const from = index ? shelfX(stops[index - 1]!) + offset : 108
      const to = shelfX(stops[index]!) + offset
      const move = clamp((aisle - index) / .69)
      const x = progress < .27 ? 108 : from + (to - from) * move
      const y = 487 - 184 * clamp(progress / .27) + (guest.number % 3) * 15
      const shopper = show('aisle' + guest.number, guest.number, guest)
      shopper.pose(x, y, fast ? 0 : t, !fast && move < 1, .51, guest.number % 2 * 35, progress >= .27 && from < to)
      shopper.group.alpha = clamp(progress * 14)
    }
    for (const [lane,guests] of (hall ? [state.queue,state.secondLane ?? []] : []).entries()) {
      guests.forEach((g,i) => {
        const progress = fast ? 1 : clamp((t-g.arrives)/950)
        const recent = g.route ? state.departures?.findLast(row => row.route?.lane === lane)?.time :
          guests.at(-1)!.arrives
        const slide = fast || !recent || recent<0 || g.arrives>=recent ? 0 : 1-clamp((t-recent)/580)
        const slot = i + slide
        const target = 246 + lane*373 + slot*63
        const origin = departmentX(g) + (g.number%3-1)*32
        // Сначала проходим вдоль полок, затем поворачиваем к свободному месту у кассы.
        const turn = clamp((progress-.58)/.42)
        const x = origin + (target-origin)*clamp(progress/.58)
        const y = (303+(g.number%3)*15)*(1-turn) + (445-slot*11)*turn
        const person = show('guest'+g.number,g.number,g)
        person.pose(x,y,fast?0:t,progress<1 || slide>0,.54,i%2*59,progress<.58 && origin<target)
        person.group.alpha=1
      })
    }
    for (const row of state.departures ?? []) {
      if (!row.route || fast || t < row.time || t >= row.time + 1800) continue
      const progress = (t - row.time) / 1800
      const start = 246 + row.route.lane * 373
      const leaving = show('exit' + row.number, row.number, undefined, row.outcome)
      leaving.pose(start + (810 - start) * clamp((progress - .2) / .7),
        445 + 46 * clamp(progress / .2) + 34 * clamp((progress - .9) / .1), t, true, .53, 0, true)
      leaving.group.alpha = clamp((1 - progress) * 7)
    }
    for (const [key,person] of people) if (!used.has(key)) {
      person.dispose()
      people.delete(key)
    }
    if (delivery) stage.setChildIndex(unload,stage.children.length-1)
    truck.visible=delivery
    const y = 449
    if (delivery) truck.position.set(612 + 800 * (1 - clamp(elapsed / 900)) ** 2 -
      900 * clamp((elapsed - 2800) / 1400) ** 2, y)
    crates.forEach((box, i) => {
      const progress = (elapsed - 950 - 440 * i) / 550
      box.visible = delivery && progress >= 0
      if (!box.visible) return
      const t = clamp(progress)
      box.position.set(786 + (i === 0 ? 43 : i === 1 ? 94 : 69) * t,
        y + 28 + (i === 2 ? 10 : 47) * t * t)
      box.alpha = clamp((3600 - elapsed) / 550)
    })
    for (const { id, sprite } of markers) {
      sprite.visible = delivery && elapsed > 1500 && !!state.deliveredProducts?.[trip]?.includes(id)
      sprite.alpha = clamp((elapsed - 1500) / 350) * clamp((4100 - elapsed) / 750)
    }
    app.render()
  }
  frame()
  app.ticker.maxFPS=40
  app.ticker.add(frame)
  app.ticker.start()
}

export default function Scene(props: SceneProps) {
  const node = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  const [failed,setFailed] = useState(false)
  useEffect(() => { latest.current = props },[props])
  useEffect(() => {
    const parent = node.current!
    if (props.evening || props.preview) {
      const canvas = document.createElement('canvas')
      const scale = Math.max(2, Math.min(4, window.devicePixelRatio * parent.clientWidth / 940))
      canvas.width = Math.round(940 * scale)
      canvas.height = Math.round(600 * scale)
      const context = canvas.getContext('2d')!
      context.scale(scale,scale)
      if (props.preview) {
        street(context)
        shelves(context, false, [4, 4, 4, 4, 4, 4])
      } else evening(context)
      parent.appendChild(canvas)
      return () => canvas.remove()
    }
    const app = new Application()
    let live = true
    let ready = false
    const dispose = () => app.destroy({ removeView:true },{ children:true,texture:true,textureSource:true })
    async function init() {
      await app.init({ width:940,height:600,resolution:2,backgroundAlpha:0,antialias:true,
        preference:['webgl','canvas'],autoStart:false })
      if (!live) return dispose()
      ready=true
      app.ticker.remove(app.render,app)
      build(app,() => latest.current)
      node.current?.appendChild(app.canvas)
    }
    void init().catch(() => { if (live) setFailed(true) })
    return () => { live=false; if (ready) dispose() }
  },[props.evening,props.hall,props.preview])
  return <div ref={node} role="img" aria-label={props.evening ? 'Ларёк вечером' : props.hall ? 'Зал магазина с двумя кассами' : 'Витрина ларька'}>
    {failed && <p role="alert">Графика недоступна. Данные и управление остаются на экране.</p>}
  </div>
}
