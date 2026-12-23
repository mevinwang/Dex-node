import Decimal from 'decimal.js'

// Round division once. Scaling a raw integer must never round it.
export const Price = Decimal.clone({ precision: 24, rounding: Decimal.ROUND_HALF_UP })

export function trade(input, output) {
  for (const side of [input, output]) {
    side.raw = String(side.raw)
    const d = side.decimals
    if (Number.isInteger(d) && d >= 0 && d <= 255)
      side.amount = new Price(side.raw + 'e-' + d).toFixed()
    else delete side.amount
  }
  const priced = input.amount && output.amount && BigInt(input.raw) > 0n && BigInt(output.raw) > 0n
  const outputPerInput = priced ? new Price(output.amount).div(input.amount).toFixed() : undefined
  return { input, output, outputPerInput }
}

// Pool deltas. V4 caller deltas are negated at the call site.
export function swapTrade(a, b) {
  if (a * b >= 0n) return
  const i = a > 0n ? 0 : 1
  return trade({ tokenIndex: i, raw: i ? b : a }, { tokenIndex: 1 - i, raw: i ? -a : -b })
}
