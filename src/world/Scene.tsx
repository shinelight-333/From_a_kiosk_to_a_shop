import { useEffect, useRef, useState } from 'react'
import { Application, CanvasSource, Container, Rectangle, Sprite, Texture } from 'pixi.js'
import type { Customer, SceneProps } from '@contracts/world'
import { departments, level } from '@shared/hall'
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
  const hall = !!latest().hall
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const stage = app.stage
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
  const crates = [0,1,2].map(() => stage.addChild(new Sprite(parcelTexture)))
  const truck = stage.addChild(new Sprite(warehouse))
  const highlight = picture(158,49,c => {
    c.beginPath()
    c.roundRect(2,2,154,45,10)
    c.strokeStyle = '#ffdb69'
    c.lineWidth = 4
    c.stroke()
  })
  const markers = hall ? departments.flatMap((department, index) => department.ids.map((id, row) => {
    const sprite = stage.addChild(new Sprite(highlight))
    sprite.position.set(48 + index * 172,124 + row * 50)
    return { id, sprite }
  })) : []
  stage.once('destroyed', () => {
    if (!highlight.destroyed) highlight.destroy(true)
    if (!parcelTexture.destroyed) parcelTexture.destroy(true)
  })
  truck.visible = false
  for (let i=0;i<(hall?5:6);i++) {
    const zone = stage.addChild(new Container())
    zone.hitArea = hall ? new Rectangle(45+i*172,73,164,168) :
      new Rectangle(254+i%2*124,250+Math.floor(i/2)*42-i%2*15,123,42)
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
    const last=state.last
    if (!hall && last && !fast && t-last.time < 1350) {
      const progress=clamp((t-last.time)/1350)
      const previous=show('exit'+last.number,last.number,undefined,last.outcome)
      previous.pose(372-progress*420,504+Math.sin(progress*Math.PI)*29,t,true,1,0)
      previous.group.alpha=clamp((1-progress)*5)
    }
    const shelfX = (index: number) => 127 + 172 * index
    const departmentX = (g: Customer) => shelfX(g.route?.departments.at(-1) ??
      departments.findIndex(dept => dept.ids.some(id => id === g.requests[0]?.productId)))
    for (const guest of state.browsing ?? []) {
      const route = guest.route
      const start = route?.entrance ?? guest.arrives - 6000
      const progress = clamp((t - start) / Math.max(1, guest.arrives - start))
      const stops = route?.departments ?? [departments.findIndex(d => d.ids.some(id => id === guest.requests[0]?.productId))]
      // От входа через левый проход, затем от отдела к отделу с остановками у полок.
      const aisle = clamp((progress - .27) / .73) * stops.length
      const index = Math.min(stops.length - 1, Math.floor(aisle))
      const from = index ? shelfX(stops[index - 1]!) : 40
      const to = shelfX(stops[index]!)
      const move = clamp((aisle - index) / .69)
      const x = progress < .27 ? 125 - 85 * clamp(progress / .09) : from + (to - from) * move
      const y = 566 - 60 * clamp(progress / .09) - 203 * clamp((progress - .09) / .18)
      const shopper = show('aisle' + guest.number, guest.number, guest)
      shopper.pose(x, y, fast ? 0 : t, !fast && move < 1, .6, 0, progress >= .27 && from < to)
      shopper.group.alpha = clamp(progress * 14)
    }
    for (const [lane,guests] of [state.queue,state.secondLane ?? []].entries()) {
      guests.forEach((g,i) => {
        const progress = fast ? 1 : clamp((t-g.arrives)/(hall?950:1100))
        const recent = g.route ? state.departures?.findLast(row => row.route?.lane === lane)?.time :
          hall ? guests.at(-1)!.arrives : last?.time
        const slide = fast || !recent || recent<0 || g.arrives>=recent ? 0 : 1-clamp((t-recent)/580)
        const slot = i + slide
        const left = !hall && (g.number===1 || g.number===3)
        const target = hall ? 215 + lane*442 + slot*82 : 374+slot*116
        const origin = hall ? departmentX(g) : left ? -40 : 980
        const x = target + (origin-target)*(1-progress)
        const y = hall ? 303+(174-slot*16)*progress :
          506-slot*16+(1-progress)*(left?42:-54)
        const person = show('guest'+g.number,g.number,g)
        person.pose(x,y,fast?0:t,progress<1 || slide>0,hall?.71:1,i%2*51,progress<1 && origin<target)
        person.group.alpha=clamp(progress*6)
      })
    }
    for (const row of state.departures ?? []) {
      if (!row.route || fast || t < row.time || t >= row.time + 1800) continue
      const progress = (t - row.time) / 1800
      const start = 215 + row.route.lane * 442
      const leaving = show('exit' + row.number, row.number, undefined, row.outcome)
      leaving.pose(start + (810 - start) * clamp((progress - .2) / .7),
        477 + 86 * clamp(progress / .2) + 35 * clamp((progress - .9) / .1), t, true, .64, 0, true)
      leaving.group.alpha = clamp((1 - progress) * 7)
    }
    for (const [key,person] of people) if (!used.has(key)) {
      person.dispose()
      people.delete(key)
    }
    truck.visible=delivery
    const y = hall ? 449 : 367
    if (delivery) truck.position.set(612 + 370 * (1 - clamp(elapsed / 900)) ** 2 -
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
    const app = new Application()
    let live = true
    let ready = false
    const dispose = () => app.destroy({ removeView:true },{ children:true,texture:true,textureSource:true })
    async function init() {
      await app.init({ width:940,height:600,resolution:1.5,backgroundAlpha:0,antialias:true,
        preference:['webgl','canvas'],autoStart:false })
      if (!live) return dispose()
      ready=true
      app.ticker.remove(app.render,app)
      build(app,() => latest.current)
      node.current?.appendChild(app.canvas)
    }
    void init().catch(() => { if (live) setFailed(true) })
    return () => { live=false; if (ready) dispose() }
  },[])
  return <div ref={node} role="img" aria-label={props.hall ? 'Зал магазина с двумя кассами' : 'Витрина ларька'}>
    {failed && <p role="alert">Графика недоступна. Данные и управление остаются на экране.</p>}
  </div>
}
