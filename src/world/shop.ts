import { departments } from '@shared/hall'
import { PRODUCT_IDS } from '@shared/product'
import { box, cream, gradient, ink, label, line, oval, poly, product, type Pen } from './art'

export function interior(c: Pen) {
  // Тротуар и площадка разгрузки перед залом.
  box(c,0,532,940,68,0,'#b8bbae')
  for (let x=0; x<940; x+=78) box(c,x,536,76,45,3,'#e1ddc9')
  box(c,0,583,940,17,0,'#909b93')
  for (let x=390; x<545; x+=24) line(c,'#f9d776',7,x,577,x+16,554)
  box(c,20,110,900,450,28,'#926345')
  box(c,20,100,900,446,26,'#d5af84')
  for(let i=0;i<15;i++) for(let j=0;j<8;j++) {
    box(c,26+i*59.3,116+j*53,58,52,5,(i+j)%2?'#f8e5c4':'#f1dab5')
  }
  box(c,31,86,878,151,12,ink)
  departments.forEach(({title},i) => {
    const x=45+i*172
    box(c,x,74,164,162,9,'#905533')
    box(c,x+3,74,158,148,5,i===2?'#b8e3dc':'#724125')
    box(c,x+4,72,156,40,6,i===2?'#2a746e':'#336751')
    label(c,title,x+82,99,19,cream)
    for(const y of [159,209]) {
      box(c,x+1,y,162,12,2,'#c6864b')
      box(c,x+1,y,162,6,2,'#ffcb71')
      box(c,x+67,y+1,28,10,1,cream)
    }
  })
  for(let i=0;i<2;i++) {
    const x=63+446*i
    box(c,x+3,402,122,84,12,'#613c2c50')
    box(c,x,375,116,100,10,ink)
    box(c,x+2,386,111,80,6,'#41846a')
    box(c,x-4,369,124,39,9,'#ad693e')
    box(c,x-4,362,124,37,8,'#ffc47b')
    box(c,x+41,346,32,31,4,ink)
    box(c,x+23,310,71,49,6,'#28443e')
    box(c,x+28,314,61,39,5,'#b4e1b4')
    label(c,String(i+1),x+58,344,30)
    label(c,'Касса '+(i+1),x+56,445,22,cream)
  }
  for(const [text,x] of [['Вход ↑',125],['Разгрузка',470],['Выход ↓',810]] as const) {
    box(c,x-80,502,160,40,9,ink)
    label(c,text,x,529,21,cream)
  }
}

export function shelves(c: Pen, hall: boolean, levels: number[]) {
  if (!hall) c.transform(1,-.121,0,1,235,215)
  levels.forEach((amount,i) => {
    const id = hall ? departments[Math.floor(i/2)]!.ids[i%2]! : PRODUCT_IDS[i]!
    const x = hall ? 127+Math.floor(i/2)*172 : 80+i%2*121
    const y = hall ? 158+i%2*50 : 92+Math.floor(i/2)*42
    for(let n=0;n<amount;n++) product(c,id,x+(n-(amount-1)/2)*(hall?33:27),y,hall?1.32:1.04)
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
