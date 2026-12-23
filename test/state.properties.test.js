import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as fc from 'fast-check'
import { trade } from '../src/amount.js'
import { candles } from '../src/candles.js'
import { openStore } from '../src/store.js'
import { scan, source } from '../src/source.js'
import v3 from '../fixtures/V3.json' with { type: 'json' }
import { topics } from '../src/evm.js'

const raw = fc.bigInt({ min: 1n, max: (1n << 256n) - 1n })
const precision = fc.integer({ min: 0, max: 255 })
const pow10 = (n) => 10n ** BigInt(n)
function fixed(n, places) {
  if (places <= 0) return String(n * pow10(-places))
  const s = String(n).padStart(places + 1, '0')
  return (s.slice(0, -places) + '.' + s.slice(-places)).replace(/0+$/, '').replace(/\.$/, '')
}

// Integer oracle, with no decimal.js operations or floating point ratios.
function price(n, d) {
  let places = 23 + String(d).length - String(n).length
  if (n * pow10(Math.max(0, places)) < d * pow10(Math.max(0, -places)) * pow10(23)) places++
  const top = n * pow10(Math.max(0, places)), bottom = d * pow10(Math.max(0, -places))
  return fixed((2n * top + bottom) / (2n * bottom), places)
}

test('uint256 scaling is exact and prices round half-up once to 24 significant digits', () => {
  fc.assert(fc.property(raw, raw, precision, precision, (x, y, a, b) => {
    const t = trade({ raw: x, decimals: a }, { raw: y, decimals: b })
    assert.deepEqual([t.input.amount, t.output.amount], [fixed(x, a), fixed(y, b)])
    assert.equal(t.outputPerInput, price(y * pow10(a), x * pow10(b)))
    delete t.input.decimals
    assert.equal(trade(t.input, t.output).outputPerInput, undefined)
    assert.equal(t.input.amount, undefined)
    for (const z of [0n, -x])
      assert.equal(trade({ raw: y, decimals: a }, { raw: z, decimals: b }).outputPerInput, undefined)
  }), { numRuns: 400 })
})

test('ratios just below a rounding boundary stay below it', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 9 }), precision, (k, d) => {
    const x = 10n ** 77n + BigInt(k), y = x + 5n * 10n ** 53n
    assert.equal(trade({ raw: x, decimals: d }, { raw: y, decimals: d }).outputPerInput, '1')
  }))
})

test('candles match a grouped integer oracle across sides, quotes, boundaries and input order', () => {
  const item = fc.record({
    reverse: fc.boolean(), time: fc.option(fc.nat(500)), address: fc.constantFrom('A', 'B', 'C'),
    amount: fc.integer({ min: 1, max: 100 }), p: fc.integer({ min: 1, max: 9999 }),
  })
  fc.assert(fc.property(fc.array(item, { maxLength: 100 }), fc.integer({ min: 1, max: 120 }), (items, period) => {
    const expected = new Map()
    const records = items.map(({ reverse, time, address, amount, p }) => {
      const a = { address: 'A', raw: amount, decimals: 0 }
      const b = { address, raw: p * amount, decimals: 0 }
      if (time !== null && address !== 'A') {
        const start = time - time % period
        const key = [address, start].join()
        if (!expected.has(key)) expected.set(key, { start, address, prices: [], volume: 0 })
        expected.get(key).prices.push(p)
        expected.get(key).volume += amount
      }
      return { time, payload: JSON.stringify({ trade: reverse ? trade(b, a) : trade(a, b) }) }
    })
    const bars = candles(records, 'A', period)
    assert.deepEqual(bars.map((b) => [b.start, b.quote, +b.open, +b.close, +b.high, +b.low, +b.volume, b.count]),
      [...expected.values()].map(({ start, address, prices: p, volume }) =>
        [start, address, p[0], p.at(-1), Math.max(...p), Math.min(...p), volume, p.length]))
  }))
})

test('volume retains dust even when the first trade is near uint256 max', () => {
  fc.assert(fc.property(raw, precision, (n, scale) => {
    const records = [0, scale].map((d) => ({
      time: 0, payload: JSON.stringify({ trade: trade(
        { address: 'A', raw: n, decimals: d }, { address: 'B', raw: 1n, decimals: 0 }) }),
    }))
    const [bar] = candles(records, 'A')
    assert.equal(bar.volume.toFixed(), fixed(n * (pow10(scale) + 1n), scale))
  }))
})

test('SQLite replay, replacement, network isolation, earlier V4 lookup and rollback', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dex-node-'))
  const path = join(dir, 'test.sqlite')
  const stores = ['a', 'b'].map((n) => openStore(path, n))
  const reader = new DatabaseSync(path, { readOnly: true })
  t.after(() => {
    reader.close()
    stores.forEach((s) => s.close())
    rmSync(dir, { recursive: true })
  })
  const read = reader.prepare('SELECT payload FROM events WHERE network=? AND height=? ORDER BY rowid')
  const item = fc.record({ net: fc.boolean(), height: fc.nat(5), count: fc.nat(4), fail: fc.boolean() })
  fc.assert(fc.property(fc.array(item, { minLength: 1, maxLength: 30 }), (actions) => {
    for (const db of stores) for (let h = 0; h < 6; h++) db.save({ height: h, time: h, hash: 'reset', rows: [] })
    const model = [new Map(), new Map()]
    for (const [i, { net, height, count, fail }] of actions.entries()) {
      const db = stores[+net], state = model[+net]
      const rows = Array.from({ length: count }, (_, index) => ({
        tx: 'tx', index, protocol: 'UniswapV4', pool: 'P' + index, type: 'Initialize', value: i,
      }))
      const block = { height, time: height, hash: String(i), rows }
      if (fail) {
        const prev = db.last()
        const row = { tx: 'bad', index: 0, type: 'test' }
        assert.throws(() => db.save({ ...block, rows: [...rows, row, row] }), /UNIQUE/)
        assert.deepEqual(db.last(), prev)
      } else {
        db.save(block)
        db.save(block)
        state.set(height, rows)
        assert.deepEqual([db.last().height, db.last().hash], [height, String(i)])
      }
      for (const [j, store] of stores.entries()) {
        const saved = read.all(j ? 'b' : 'a', height).map((r) => JSON.parse(r.payload))
        assert.deepEqual(saved, model[j].get(height) || [])
        const prior = [...model[j].keys()].filter((h) => h < height && model[j].get(h).length)
        assert.deepEqual(store.initialization('P0', height), model[j].get(Math.max(...prior))?.[0])
      }
    }
  }), { numRuns: 24 })
})

test('scan batches skipped slots, respects the count, resumes and stops before a divergent parent', async () => {
  await fc.assert(fc.asyncProperty(fc.uniqueArray(fc.nat(98), { minLength: 3, maxLength: 25 }),
    fc.nat(), fc.boolean(), async (offsets, seed, badHash) => {
      const heights = offsets.map((n) => 1 + n).sort((a, b) => a - b)
      const split = 1 + seed % (heights.length - 1)
      let windows = 0, fork = false
      const src = await source('sol', async (method, [h, end] = []) => {
        if (method === 'getGenesisHash') return 'fixture'
        if (method === 'getSlot') return 99
        if (method === 'getBlocks') {
          windows++
          return heights.filter((n) => n >= h && n <= end)
        }
        assert.equal(method, 'getBlock')
        const parent = heights[heights.indexOf(h) - 1] ?? 0
        return { blockhash: String(h), transactions: [], blockTime: h,
          previousBlockhash: fork && badHash ? 'fork' : String(parent),
          parentSlot: fork && !badHash ? parent + 1 : parent }
      })
      const db = openStore(':memory:', src.network)
      try {
        const run = async (from, count) => (await Array.fromAsync(scan(src, db, from, count))).map((b) => b.height)
        assert.deepEqual(await run(1, split), heights.slice(0, split))
        assert.equal(windows, 1)
        fork = true
        await assert.rejects(run('resume', 1), /父块/)
        assert.equal(db.last().height, heights[split - 1])
        fork = false
        assert.deepEqual(await run('resume', heights.length - split), heights.slice(split))
        assert.equal(windows, 3)
      } finally { db.close() }
    }), { numRuns: 40 })
})

test('wrong heights, hashes, removed logs and failed metadata never advance an EVM cursor', async () => {
  const transfer = topics.find((t) => t.startsWith('0xddf252ad'))
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 10000 }), async (h) => {
    const db = openStore(':memory:', 'evm-1')
    const log = { ...v3, blockNumber: h, topics: [transfer, ...v3.topics.slice(1)], data: v3.topics[1] }
    const header = { hash: log.blockHash, number: h, timestamp: h }
    const run = async (b, logs) => {
      const src = await source('evm', async (m, args) => {
        if (m === 'eth_chainId') return '0x1'
        if (m === 'eth_getBlockByNumber') return args[0] === 'finalized' ? header : b
        if (m === 'eth_getLogs') return logs
        throw Error('eth_call HTTP 429')
      })
      return Array.fromAsync(scan(src, db, h, 1))
    }
    try {
      await assert.rejects(run({ ...header, number: h + 1 }, []), /不一致/)
      for (const change of [{ blockHash: 'fork' }, { blockNumber: h - 1 }, { removed: true }])
        await assert.rejects(run(header, [{ ...log, ...change }]), /不一致/)
      await assert.rejects(run(header, [log, log]), /重复/)
      await assert.rejects(run(header, [{ ...log, logIndex: null }]), /整数/)
      await assert.rejects(run(header, [{ ...v3, blockNumber: h }]), /429/)
      assert.equal(db.last(), undefined)
      const [b] = await run(header, [3, 2, 1].map((logIndex) => ({ ...log, logIndex })))
      assert.deepEqual(b.rows.map((r) => r.index), [1, 2, 3])
    } finally { db.close() }
  }), { numRuns: 20 })
})
