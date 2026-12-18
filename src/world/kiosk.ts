import { Container, Graphics, Rectangle, Sprite, Texture, type Application } from 'pixi.js'
import type { SceneProps } from '@contracts/world'
import { level } from '@shared/hall'
import { PRODUCT_IDS } from '@shared/product'

// Координаты витрины в исходной иллюстрации 1672 × 941.
const slots = [[487, 362], [1056, 456], [487, 502], [487, 431], [1056, 514], [595, 502]] as const
const clamp = (n: number) => Math.min(1, Math.max(0, n))

export async function kiosk(app: Application, latest: () => SceneProps, live: () => boolean) {
  async function load(name: string) {
    const image = new Image()
    image.src = new URL('art/' + name + '.png', document.baseURI).href
    await image.decode()
    return image
  }
  const [street, icons, people] = await Promise.all([load('open'), load('icons'), load('customers')])
  if (!live()) return
  const scene = app.stage
  const background = Texture.from(street, true)
  const items = Texture.from(icons, true)
  const guests = Texture.from(people, true)
  const frames: Texture[] = []
  function frame(sheet: Texture, x: number, y: number, width: number, height: number) {
    const texture = new Texture({ source: sheet.source, frame: new Rectangle(x, y, width, height) })
    frames.push(texture)
    return texture
  }
  function icon(i: number) {
    return frame(items, (i % 4) * 313 + 4, Math.floor(i / 4) * 313 + 4, 305, 305)
  }
  scene.addChild(new Sprite(background))
  const goods = slots.map(([x, y], i) => {
    const shelf = scene.addChild(new Container())
    const texture = icon(i + 10)
    const size = i === 2 || i === 5 ? 51 : 63
    const products = Array.from({ length: 4 }, (_, j) => {
      const item = shelf.addChild(new Sprite(texture))
      item.width = item.height = size
      item.position.set(x + j * (size - (size === 51 ? 32 : 16)), y - size + 5)
      return item
    })
    shelf.hitArea = new Rectangle(x - 7, y - 59, size === 51 ? 108 : 209, 62)
    shelf.eventMode = 'static'
    shelf.cursor = 'pointer'
    shelf.on('pointertap', () => latest().onShelf(i))
    return products
  })
  const costumes = Array.from({ length: 6 }, (_, index) =>
    frame(guests, index % 3 * 512 + 104, Math.floor(index / 3) * 512, 304, 512))
  // Пять мест у прилавка и отдельный слой для уходящего покупателя.
  const actors = Array.from({ length: 6 }, () => {
    const group = scene.addChild(new Container())
    group.addChild(new Graphics().ellipse(0, -3, 83, 13).fill({ color: 0x31170c, alpha: .36 }))
    const sprite = group.addChild(new Sprite())
    sprite.anchor.set(.5, .96)
    sprite.scale.set(.79)
    group.eventMode = 'static'
    group.cursor = 'pointer'
    group.hitArea = new Rectangle(-86, -380, 172, 380)
    let number = 0
    group.on('pointertap', () => latest().onVisitor(number))
    return { group, place(n: number, x: number, y: number) {
      number = n
      sprite.texture = costumes[(n - 1) % costumes.length]!
      group.position.set(x, y)
    } }
  })
  const box = scene.addChild(new Sprite(icon(8)))
  box.anchor.set(.5, 1)
  box.scale.set(.48)
  const compact = matchMedia('(max-aspect-ratio: 1/1)')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let source: SceneProps | undefined
  let anchor = 0
  let motion = false
  let narrow = false
  function draw() {
    const state = latest()
    const now = performance.now()
    const elapsed = now - (state.delivery ?? 0)
    const trip = Math.floor(elapsed / 4200)
    const delivery = !!state.delivery && !!state.suppliers?.[trip] && !reduced.matches
    if (source === state && narrow === compact.matches && motion === reduced.matches && !delivery && !box.visible && state.paused) return
    if (source !== state) {
      anchor = now
      source = state
    }
    motion = reduced.matches
    narrow = compact.matches
    const counter = narrow ? 953 : 990
    const time = state.time + (state.paused || motion ? 0 : Math.min(90, now - anchor) * state.speed)
    const progress = elapsed % 4200 / 4200
    box.visible = delivery
    box.position.set(1820 - 1320 * clamp(progress * 3) ** .5, 734)
    box.alpha = clamp((1 - progress) * 4)
    goods.forEach((shelf, i) => {
      const arriving = delivery && state.deliveredProducts?.[trip]?.includes(PRODUCT_IDS[i]!)
      const count = level(state.stock[i] ?? 0)
      shelf.forEach((item, j) => {
        item.visible = j < count
        item.tint = arriving && progress > .3 && progress < .85 ? 0xffde77 : 0xffffff
      })
    })
    const last = state.last
    actors.forEach(({ group, place }, i) => {
      group.scale.x = narrow ? 1.08 : 1
      if (i === 5 && last && !motion && time - last.time < 900) {
        const exit = clamp((time - last.time) / 900)
        group.visible = true
        place(last.number, counter - exit * 1100, 765 + Math.sin(exit * Math.PI) * 38)
        return
      }
      const guest = state.queue[i]
      group.visible = !!guest
      if (!guest) return
      const slide = motion || !last || guest.arrives >= last.time ? 0 : 1 - clamp((time - last.time) / 350)
      const enter = motion ? 0 : 1 - clamp((time - guest.arrives) / 360)
      const x = counter + (i + slide) * (narrow ? 134 : 166)
      place(guest.number, x + (1780 - x) * enter ** 2,
        765 - i * 5 - (slide || enter ? Math.abs(Math.sin(time * .024)) * 6 : 0))
    })
    app.render()
  }
  scene.once('destroyed', () => {
    for (const texture of frames) texture.destroy()
    for (const sheet of [items, guests, background]) sheet.destroy(true)
  })
  draw()
  app.ticker.maxFPS = 40
  app.ticker.add(draw)
  app.ticker.start()
}
