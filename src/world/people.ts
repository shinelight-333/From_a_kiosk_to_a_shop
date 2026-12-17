import type { Customer } from '@contracts/world'
import { box, cream, gradient, ink, label, line, oval, poly, product, type Pen } from './art'

const shirts = ['#197b79','#ed633d','#247db0','#efac28','#9061a8','#d74b5e','#549646']
const hair = ['#6b3f2a','#352e2b','#a44d29','#52362c','#854623']
const skin = ['#ffbe87','#e89861','#b36b45','#f5b27c']
const pick = (colors: string[], n: number) => colors[n % colors.length]!

export function body(c: Pen, n: number, reaction: string) {
  const color=pick(shirts,n), face=pick(skin,n), cap=pick(hair,n)
  if (n%3===0) oval(c,53,51,17,28,cap)
  box(c,24,57,38,51,13,gradient(c,55,57,color,'#23393b'))
  poly(c,color,24,68,57,65,66,100,21,100)
  line(c,cream,2,33,68,30,96)
  box(c,32,49,17,18,8,face)
  line(c,cream,4,29,60,37,67,48,61)
  oval(c,39,35,26,27,face)
  oval(c,13,43,5,4,face)
  oval(c,39,24,28,18,cap)
  oval(c,54,33,13,19,cap)
  oval(c,49,43,6,7,face)
  oval(c,29,17,19,10,cap)
  oval(c,21,42,3,4,'#35292a')
  oval(c,20,41,1,1,cream)
  oval(c,33,48,6,3,'#ec774e85')
  if (n%3===2) {
    line(c,ink,2,10,38,11,45,14,48,25,48,29,44,29,38,10,38)
    line(c,ink,2,29,39,47,38)
  }
  if(n%4===1) {
    box(c,12,5,56,24,13,color)
    box(c,1,22,67,8,4,ink)
    line(c,cream,3,19,17,56,17)
  }
  const smile=reaction==='full_purchase'?4:reaction.endsWith('refusal')||reaction==='out_of_stock'?-3:0
  line(c,'#723b2a',2,19,53,23,53+smile,28,52)
  if(n%2===0) {
    line(c,'#673c26',5,33,67,55,95)
    box(c,50,82,20,21,5,'#8e4b2f')
    box(c,51,82,18,10,4,'#c27b3d')
    oval(c,60,91,2,2,cream)
  }
}

export function arm(c: Pen,n: number,bag: boolean) {
  line(c,pick(shirts,n),15,32,11,29,29,18,39)
  oval(c,16,41,7,7,pick(skin,n))
  if (bag) {
    line(c,ink,3,9,54,13,44,20,44,23,54)
    box(c,1,52,32,30,4,'#c97632')
    box(c,1,52,25,30,4,'#ffca70')
    label(c,'✓',14,73,18)
  }
}

export function leg(c: Pen, n: number) {
  line(c,n%3?'#344865':'#834e38',14,18,8,18,35)
  box(c,1,31,24,12,6,n%2?'#553527':'#233937')
  box(c,1,40,25,4,2,cream)
}

export function balloon(c: Pen, guest: Customer) {
  box(c,3,6,111,51,23,'#264e433b')
  box(c,2,1,111,52,24,'#fffef7')
  poly(c,'#fffef7',45,47,57,65,70,47)
  const item=guest.requests[0]!
  const extra=guest.requests.length-1
  oval(c,25,27,18,18,'#f4e3bf')
  product(c,item.productId,25,39,1)
  label(c,'×'+item.requestedQuantity+(extra?' +'+extra:''),75,35,extra?21:26)
}
