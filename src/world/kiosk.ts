import { box, cream, line, oval, poly, street, type Pen } from './art'

export function evening(c: Pen) {
  street(c)
  c.save()
  c.transform(1,-.121,0,1,235,215)
  for (let i=0;i<10;i++) {
    box(c,15,51+i*12,250,12,2,'#723d29')
    box(c,16,51+i*12,248,9,2,'#bb7246')
  }
  box(c,124,150,33,6,3,cream)
  c.restore()
  c.globalCompositeOperation = 'source-atop'
  box(c,0,0,940,600,0,'#1d224b77')
  c.globalCompositeOperation = 'source-over'
  for (const [x,y,r] of [[679,226,137],[181,305,88],[393,282,123]] as const) {
    const glow = c.createRadialGradient(x,y,0,x,y,r)
    glow.addColorStop(0,'#ffdd82bb')
    glow.addColorStop(1,'#ffbd4200')
    oval(c,x,y,r,r,glow)
  }
  poly(c,'#ffe091',663,212,694,212,686,246,671,246)
  oval(c,678,228,7,13,cream)
  for (const [x,y] of [[48,108],[140,50],[505,66],[717,21],[876,91],[593,145]] as const) {
    line(c,cream,2,x-4,y,x+4,y)
    line(c,cream,2,x,y-5,x,y+5)
  }
}