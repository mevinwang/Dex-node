// Accumulate nine Base58 digits at a time. 58**9 < 2**53, so the chunk is exact.
// Long Anchor event payloads otherwise need a byte-array pass per character.
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const digits = new Uint8Array(128).fill(255)
for (let i = 0; i < alphabet.length; i++) digits[alphabet.charCodeAt(i)] = i
const radix = 58n ** 9n

export function decode58(text) {
  if (typeof text !== 'string') throw Error('expected Base58 string')
  let zeros = 0
  while (text[zeros] === '1') zeros++
  let value = 0n
  let i = zeros
  while (i < text.length) {
    const end = i + ((text.length - i) % 9 || 9)
    let chunk = 0
    while (i < end) {
      const d = digits[text.charCodeAt(i++)]
      if (!(d < 58)) throw Error('invalid Base58 digit')
      chunk = chunk * 58 + d
    }
    value = value * radix + BigInt(chunk)
  }
  const hex = value ? value.toString(16) : ''
  return Buffer.from(hex.padStart(2 * zeros + hex.length + hex.length % 2, '0'), 'hex')
}
