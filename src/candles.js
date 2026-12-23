import { DatabaseSync } from 'node:sqlite'
import { Price } from './amount.js'

// 78 digits (uint256) + 255 decimal places + 16 digits of record count.
const Volume = Price.clone({ precision: 350 })

// 按实际写入顺序处理同块交易，固定 base 后再算价格，避免反向交易把价格倒置。
export function candles(records, base, seconds = 60) {
  if (!base || !Number.isSafeInteger(seconds) || seconds < 1) throw Error('需要 base 地址和正整数周期')
  const bars = new Map()
  for (const { time, payload } of records) {
    const t = JSON.parse(payload).trade
    if (!t?.outputPerInput || !Number.isSafeInteger(time)) continue
    const [b, q] = t.input.address === base ? [t.input, t.output] : [t.output, t.input]
    if (b.address !== base || !q.address || q.address === base || !b.amount || !q.amount)
      continue
    const amount = new Volume(b.amount), quote = new Price(q.amount)
    if (!amount.gt(0) || !quote.gt(0) || !amount.isFinite() || !quote.isFinite()) continue
    const price = quote.div(amount)
    const start = time >= 0 ? time - time % seconds : Math.floor(time / seconds) * seconds
    const key = start + '-' + q.address
    const bar = bars.get(key) ?? {
      start,
      base,
      quote: q.address,
      open: price,
      high: price,
      low: price,
      volume: new Volume(0),
      count: 0,
    }
    if (price.gt(bar.high)) bar.high = price
    if (price.lt(bar.low)) bar.low = price
    bar.close = price
    bar.volume = bar.volume.plus(amount)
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
