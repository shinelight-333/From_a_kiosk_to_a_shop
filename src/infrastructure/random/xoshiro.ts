function rotate(x: number, bits: number) {
  return (x << bits) | (x >>> (32 - bits))
}

export function randomStream(seed = crypto.getRandomValues(new Uint32Array(4))) {
  if (seed.length !== 4 || !seed.some(Boolean)) throw new RangeError('Недопустимое зерно генератора')
  const state = {
    version: 'xoshiro128ss-v1', initialSeed: Array.from(seed), currentState: Array.from(seed),
  }
  let [a = 0, b = 0, c = 0, d = 0] = seed

  function next() {
    const value = Math.imul(rotate(Math.imul(b, 5), 7), 9) >>> 0
    const t = b << 9
    c ^= a
    d ^= b
    b ^= c
    a ^= d
    c ^= t
    d = rotate(d, 11)
    state.currentState = [a >>> 0, b >>> 0, c >>> 0, d >>> 0]
    return value
  }

  function draw(count: number) {
    if (!Number.isSafeInteger(count) || count < 1 || count > 2 ** 32) throw new RangeError()
    const bound = Math.floor(2 ** 32 / count) * count
    let value = next()
    while (value >= bound) value = next()
    return value % count
  }

  return { state, draw }
}
