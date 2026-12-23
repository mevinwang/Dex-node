import Decimal from 'decimal.js'
import { DatabaseSync } from 'node:sqlite'

// 按实际写入顺序处理同块交易，固定 base 后再算价格，避免反向交易把价格倒置。
export function candles(records, base, seconds = 60) {
  if (!base || !Number.isSafeInteger(seconds) || seconds < 1) throw Error('需要 base 地址和正整数周期')
  const bars = new Map()
  for (const { time, payload } of records) {
    const t = JSON.parse(payload).trade
    if (!t?.outputPerInput || time == null) continue
    const [b, q] = t.input.address === base ? [t.input, t.output] : [t.output, t.input]
    if (b.address !== base || !q.address || !new Decimal(b.amount).gt(0) || !new Decimal(q.amount).gt(0))
      continue
    const price = new Decimal(q.amount).div(b.amount).toSignificantDigits(24)
    const start = Math.floor(time / seconds) * seconds
    const key = start + '-' + q.address
    const bar = bars.get(key) ?? {
      start,
      base,
      quote: q.address,
      open: price,
      high: price,
      low: price,
      volume: new Decimal(0),
      count: 0,
    }
    bar.high = Decimal.max(bar.high, price)
    bar.low = Decimal.min(bar.low, price)
    bar.close = price
    bar.volume = bar.volume.plus(b.amount)
    bar.count++
    bars.set(key, bar)
  }
  return [...bars.values()]
}

export function history(network, pool, base, seconds) {
  const db = new DatabaseSync('data/dex.sqlite', { readOnly: true })
  try {
    const query = db.prepare(`SELECT time,payload FROM events e JOIN blocks USING(network,height)
      WHERE network=? AND pool=? ORDER BY height,e.rowid`)
    return candles(query.iterate(network, pool), base, seconds)
  } finally {
    db.close()
  }
}
