import { departments } from '@shared/hall'
import { PRODUCT_IDS } from '@shared/product'
import { box, cream, gradient, ink, label, line, oval, poly, product, type Pen } from './art'

export function interior(c: Pen) {
  // Плитка, вход и проход для разгрузки отделены от полок и двух очередей.
  box(c,65,506,810,54,0,'#939d8c')
  for (let i=0;i<15;i++) box(c,66+i*54,510,52,35,2,'#e1ddc8')
  for (let i=0;i<7;i++) line(c,'#ffda74',6,400+i*20,541,420+i*20,515)
  box(c,84,127,772,400,24,'#916143')
  box(c,84,120,772,394,22,'#d9aa7d')
  for (let j=0;j<9;j++) for (let i=0;i<16;i++) {
    box(c,86+i*48,123+j*43,47,42,5,(i+j)%2 ? '#f3dbb6' : '#f9e6c6')
  }
  for (const [i,text] of ['Вход ↑','Разгрузка','Выход ↓'].entries()) {
    const x=175+i*295
    box(c,x-71,473,142,36,7,ink)
    label(c,text,x,497,18,cream)
  }
  for (const lane of [0,1]) {
    const x = 170 + lane*373
    box(c,x-47,378,106,82,9,'#69463355')
    box(c,x-52,369,104,82,8,ink)
    box(c,x-49,375,98,68,6,'#408368')
    box(c,x-54,351,108,39,8,'#a75e38')
    box(c,x-54,349,108,34,8,'#ffc47c')
    box(c,x-14,337,28,26,3,ink)
    box(c,x-31,303,62,43,5,ink)
    box(c,x-27,307,54,34,4,'#b3dfb2')
    label(c,String(lane+1),x,333,26)
    label(c,'Касса '+(lane+1),x,423,18,cream)
  }
  box(c,94,119,752,131,10,ink)
  departments.forEach(({title},i) => {
    const x=173+i*149
    box(c,x-71,105,142,144,8,'#734126')
    box(c,x-69,105,138,35,6,'#306550')
    label(c,title,x,129,i===4?15:18,cream)
    for (const y of [181,225]) {
      box(c,x-71,y,142,11,1,'#b6703f')
      box(c,x-71,y,142,5,1,'#ffcf84')
      box(c,x-12,y+1,24,8,1,cream)
    }
  })
}

export function shelves(c: Pen, hall: boolean, levels: number[]) {
  if (!hall) c.transform(1,-.121,0,1,235,215)
  levels.forEach((amount,i) => {
    const id = hall ? departments[Math.floor(i/2)]!.ids[i%2]! : PRODUCT_IDS[i]!
    const x = hall ? 173+Math.floor(i/2)*149 : 80+i%2*121
    const y = hall ? 181+i%2*44 : 92+Math.floor(i/2)*42
    for(let n=0;n<amount;n++) product(c,id,x+(n-(amount-1)/2)*(hall?29:27),y,hall?1.15:1.04)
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
