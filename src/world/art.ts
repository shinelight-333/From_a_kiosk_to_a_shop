import type { ProductId } from '@shared/product'

export type Pen = CanvasRenderingContext2D
type Fill = string | CanvasGradient
export const ink = '#20453d'
export const cream = '#fff6db'

export function box(c: Pen, x: number, y: number, w: number, h: number, r: number, fill: Fill) {
  c.fillStyle = fill
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fill()
}
export function oval(c: Pen, x: number, y: number, rx: number, ry: number, fill: Fill) {
  c.fillStyle = fill
  c.beginPath()
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
  c.fill()
}
export function poly(c: Pen, fill: Fill, ...coords: number[]) {
  c.fillStyle = fill
  c.beginPath()
  for (let i = 0; i < coords.length; i += 2) c.lineTo(coords[i]!, coords[i+1]!)
  c.closePath()
  c.fill()
}
export function line(c: Pen, color: string, width: number, ...coords: number[]) {
  c.strokeStyle = color
  c.lineCap = 'round'
  c.lineJoin = 'round'
  c.lineWidth = width
  c.beginPath()
  for (let i = 0; i < coords.length; i += 2) c.lineTo(coords[i]!, coords[i+1]!)
  c.stroke()
}
export function label(c: Pen, text: string, x: number, y: number, size: number, color = ink) {
  c.fillStyle = color
  c.textAlign = 'center'
  c.font = 'bold ' + size + 'px Segoe UI, sans-serif'
  c.fillText(text, x, y)
}
export function gradient(c: Pen, y: number, h: number, top: string, bottom: string) {
  const g = c.createLinearGradient(0, y, 0, y + h)
  g.addColorStop(0, top)
  g.addColorStop(1, bottom)
  return g
}

export function product(c: Pen, id: ProductId, x: number, y: number, scale = 1) {
  c.save()
  c.translate(x, y)
  c.scale(scale, scale)
  oval(c, 1, 0, 11, 2, '#4d30295c')
  if (id === 'bread') {
    oval(c, 0, -9, 12, 9, gradient(c,-18,18,'#ffcb60','#be5721'))
    for (const x of [-7, -1, 5]) line(c, '#ffebaa', 2, x,-15,x+2,-10)
  } else if (id === 'cookies') {
    oval(c, 0,-11,11,11,'#eb9a49')
    for (let i=0; i<6; i++) oval(c, Math.sin(i*4)*7,-11+Math.cos(i*4)*7,2,2,'#763b24')
    oval(c, 0,-11,2,2,'#763b24')
  } else if (id === 'eggs') {
    for (const x of [-7,0,7]) oval(c,x,-9,4,7,gradient(c,-16,11,cream,'#e6a462'))
    poly(c,'#90ad7c',-12,-9,12,-9,10,0,-10,0)
  } else if (id === 'water') {
    box(c,-8,-24,16,24,5,gradient(c,-25,25,'#c8f4fc','#249fcd'))
    box(c,-5,-28,10,6,2,'#2674ad')
    box(c,-8,-16,16,9,1,'#297cad')
    line(c,cream,2,-4,-20,-4,-9)
  } else {
    const color = { chocolate:'#813930', milk:'#309478', yogurt:'#b56d92',
      cheese:'#eda022', tea:'#6e9240', juice:'#f58424' }[id]
    box(c,-9,-24,18,24,2,color)
    poly(c,cream,-9,-24,-5,-29,6,-29,9,-24)
    box(c,-9,-20,18,12,1,cream)
    oval(c,0,-14,4,4,color)
    box(c,5,-24,4,24,1,'#48290936')
  }
  c.restore()
}

function crown(c: Pen,x: number,y: number,r: number) {
  const g = c.createRadialGradient(x-r*.35,y-r*.55,0,x,y,r)
  g.addColorStop(0,'#c2dc55')
  g.addColorStop(.58,'#80b342')
  g.addColorStop(1,'#327248')
  oval(c,x,y,r,r,g)
  for (let i=0; i<23; i++) {
    const a = i * 2.4
    const d = Math.sqrt(i/24)*r
    oval(c,x+Math.sin(a)*d,y+Math.cos(a)*d,r*.144,r*.1,Math.cos(a)<0?'#ecf98080':'#29734540')
  }
}
function tree(c: Pen,x: number,y: number,r: number) {
  oval(c,x,y,r*.84,13,'#364c343d')
  line(c,'#664733',20,x,y,x+1,y-r*1.6,x-33,y-r*2)
  line(c,'#aa7241',7,x-4,y,x-5,y-r*1.5,x-36,y-r*2)
  line(c,'#7c5235',11,x,y-r,x+40,y-1.6*r)
  for(let i=0;i<8;i++) crown(c,x+Math.sin(i*2.42)*r*.58,y-r*2.13+Math.cos(i*2.42)*r*.5-i*3,r*.59)
  crown(c,x-4,y-r*2.4,r*.61)
}
function flowers(c: Pen,x: number,y: number) {
  for (let i=0;i<6;i++) {
    const a = x + (i*37)%57 - 28
    const b = y - (i*27)%19
    oval(c,a,b,13,11,'#509339')
    oval(c,a,b-5,10,8,'#92bf49')
    oval(c,a,b-9,6,5,i%2?'#ff8b67':cream)
    oval(c,a,b-10,2,2,'#ffbe3c')
  }
}

export function street(c: Pen) {
  oval(c,475,428,450,119,'#64956750')
  // Приподнятая площадка с мощением в перспективе.
  poly(c,'#a17a5b',16,407,706,291,928,447,928,464,209,566,16,424)
  poly(c,'#8eb45b',16,407,702,280,928,447,209,549)
  c.save()
  c.transform(1,-.145,.74,.54,25,399)
  box(c,0,0,707,272,7,'#ad8969')
  const paving = ['#e7bf98','#f2d4b0','#ecc7a2','#dfb993']
  for(let j=0;j<11;j++) for(let i=0;i<17;i++) {
    box(c,1+i*41.5,1+j*24.6,40.5,23.5,3,paving[(i*3+j*j+i*j)%4]!)
  }
  c.restore()
  tree(c,819,348,69)
  tree(c,590,365,90)
  tree(c,108,391,97)
  for(const x of [70,514,570,637,820]) {
    crown(c,x,391-x*.09,36)
    flowers(c,x,412-x*.09)
  }
  c.save()
  c.transform(1,-.14,0,1,688,320)
  for(const x of [8,93]) line(c,ink,8,x,-30,x,43,x+9,52,x+9,71)
  for(let i=0;i<3;i++) {
    box(c,0,i*15-30,104,13,4,'#a95427')
    box(c,0,i*15-30,104,9,3,'#ec9848')
  }
  box(c,0,27,122,17,5,'#99532b')
  box(c,0,25,121,11,4,'#ffc56c')
  c.restore()
  line(c,ink,10,650,375,650,196,655,183,667,179,677,185,679,196)
  box(c,638,350,24,31,7,ink)
  poly(c,ink,657,210,679,191,700,210,690,251,668,251)
  poly(c,'#ffe091',663,212,694,212,686,246,671,246)
  oval(c,678,228,7,13,cream)
  // Боковая стена, окно и цветочный ящик.
  poly(c,'#885333',123,189,238,238,242,476,124,413)
  for(let i=0;i<12;i++) poly(c,i%2?'#dca571':'#e9b781',
    130,183+i*19,238,218+i*21,238,238+i*21,130,201+i*19)
  c.save()
  c.transform(1,.38,0,1,145,228)
  box(c,0,0,66,100,4,ink)
  box(c,6,6,54,88,2,'#97cac4')
  line(c,cream,5,33,5,33,91)
  line(c,cream,4,6,46,60,46)
  box(c,-4,91,76,23,4,'#8a4429')
  flowers(c,36,90)
  c.restore()
  // Передняя стенка и полки.
  c.save()
  c.transform(1,-.121,0,1,235,215)
  box(c,0,0,281,265,4,'#915632')
  box(c,4,0,272,256,2,'#ffd599')
  box(c,14,174,251,70,2,ink)
  for(let i=0;i<10;i++) box(c,17+i*24.5,178,23,64,1,i%2?'#43836a':'#36745b')
  box(c,16,31,248,142,5,gradient(c,35,135,'#422a22','#985329'))
  for(let i=0;i<3;i++) {
    const y = 93+i*42
    box(c,11,y,259,10,2,'#8b4525')
    box(c,11,y,259,5,2,'#ffbc61')
  }
  box(c,6,181,274,16,4,'#ac5d29')
  box(c,5,179,275,9,4,'#ffd17e')
  c.restore()
  // Складки маркизы.
  for(let i=0;i<13;i++) {
    const x=235+i*22, y=205-i*2.65
    const col=i%2?cream:'#e54329'
    poly(c,col,x,y,x+23,y-3,x+43,y+42,x+20,y+45)
    box(c,x+20,y+34,22,22,10,i%2?'#ffe5ac':'#b92e20')
    box(c,x+20,y+33,22,18,7,col)
  }
  // Фальцевая кровля и фонарь.
  poly(c,ink,88,170,317,63,543,168,543,184,218,224,88,186)
  poly(c,gradient(c,70,143,'#78a97b','#265952'),95,170,316,68,535,166,218,211)
  poly(c,'#205450',95,170,316,68,218,211)
  for(let i=0;i<=10;i++) {
    const x=i<4?97+i*30:217+(i-4)*53
    const y=i<4?169+i*10:210-(i-4)*7
    line(c,ink,6,316,70,x,y)
    line(c,'#a6be86',2,316,68,x-2,y-2)
  }
  line(c,'#95b870',4,95,172,217,212,535,169)
  box(c,291,54,50,33,3,ink)
  for(let i=0;i<3;i++) box(c,298,58+7*i,36,2,1,'#a3b975')
  poly(c,ink,282,54,315,34,350,54)
  oval(c,315,33,8,8,'#ad8143')
  oval(c,312,30,3,3,cream)
  for(const x of [131,232]) {
    const y=x===131?431:488
    oval(c,x,y,27,7,'#59462c55')
    poly(c,'#bc572a',x-24,y-36,x+24,y-36,x+16,y,x-14,y)
    box(c,x-27,y-38,54,10,4,'#f19549')
    flowers(c,x,y-37)
  }
}
