import Decimal from 'decimal.js'
Decimal.set({ precision: 100 })
export function trade(input, output) {
  for (const side of [input, output]) {
    side.raw = String(side.raw)
    if (Number.isInteger(side.decimals))
      side.amount = new Decimal(side.raw).div(Decimal.pow(10, side.decimals)).toFixed()
  }
  const outputPerInput =
    input.amount && output.amount && BigInt(input.raw) > 0n
      ? new Decimal(output.amount).div(input.amount).toSignificantDigits(24).toFixed()
      : undefined
  return { input, output, outputPerInput }
}
