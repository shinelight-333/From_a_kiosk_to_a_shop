import { departments } from '@shared/hall'
import { PRODUCT_IDS } from '@shared/product'
import { box, cream, gradient, ink, label, line, oval, poly, product, type Pen } from './art'

export function interior(c: Pen) {
  // Данные и подписи полок накладываются на фон зала.
  departments.forEach(({title},i) => {
    const x=173+i*149
    box(c,x-71,105,142,40,8,'#492510')
    box(c,x-69,106,138,36,7,'#85451f')
    label(c,title,x,131,i===4?15:19,cream)
  })
}

export function shelves(c: Pen, hall: boolean, levels: number[]) {
  if (!hall) c.transform(1,-.121,0,1,235,215)
  levels.forEach((amount,i) => {
    const id = hall ? departments[Math.floor(i/2)]!.ids[i%2]! : PRODUCT_IDS[i]!
    const x = hall ? 173+Math.floor(i/2)*149 : 80+i%2*121
    const y = hall ? 205+i%2*78 : 92+Math.floor(i/2)*42
    for(let n=0;n<amount;n++) product(c,id,x+(n-(amount-1)/2)*(hall?32:27),y,hall?1.48:1.04)
    if(!amount) {
      box(c,x-26,y-11,52,10,3,'#f5dab2')
      line(c,'#a47353',2,x-9,y-6,x+9,y-6)
    }
  })
}

export function parcel(c: Pen) {
  oval(c,27,42,26,4,'#29383150')
  poly(c,'#f8d08f',3,10,14,2,52,2,41,10)
  poly(c,'#b27641',41,10,52,2,52,34,41,42)
  box(c,3,10,38,32,2,gradient(c,10,32,'#ecb970','#d78c47'))
  poly(c,'#fff0c1',18,10,29,2,37,2,26,10,26,22,18,22)
  box(c,8,27,14,9,1,cream)
  line(c,ink,1,11,30,19,30)
  line(c,ink,1,11,33,16,33)
}

export function van(c: Pen, market = false) {
  oval(c,110,113,99,13,'#32473b45')
  box(c,67,13,143,89,9,gradient(c,13,89,cream,'#e5bf91'))
  poly(c,market ? '#177b65' : '#ce4726',6,99,6,70,30,30,71,30,71,99)
  poly(c,'#abd4d6',17,71,36,37,63,37,63,71)
  box(c,3,95,210,10,5,ink)
  label(c,market ? '◆ Рынок' : '● Склад',140,67,23)
  for(const x of [44,171]) {
    oval(c,x,103,19,19,ink)
    oval(c,x,103,9,9,cream)
  }
}
