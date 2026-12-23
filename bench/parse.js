// Optional argument points to a second checkout, e.g. an unpacked baseline.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { id, toBeHex } from 'ethers'

const root = pathToFileURL(resolve(process.argv[2] || '.', 'src') + '/')
const { decode } = await import(new URL('evm.js', root))
const { parseSol } = await import(new URL('sol.js', root))
const { replay } = await import(new URL('demo.js', root))
const { candles } = await import(new URL('candles.js', root))
const fixture = (name) => JSON.parse(readFileSync(new URL('../fixtures/' + name + '.json', import.meta.url)))
const word = (n) => toBeHex(n, 32)
const topic = id('Transfer(address,address,uint256)')
const user = (i) => '0x' + '0'.repeat(24) + id(String(i)).slice(-40)
const transfers = Array.from({ length: 1024 }, (_, i) => ({
  topics: [topic, user(i % 128), user(128 + i % 127)], data: word(10n ** 18n * BigInt(i + 1)),
  address: toBeHex(100, 20), blockNumber: '0x1', transactionHash: word(i), logIndex: i,
}))
// Cycle through 8192 distinct users, more than the 4096-entry checksum cache.
const fresh = Array.from({ length: 4 }, (_, j) => transfers.map((log, i) => {
  const k = 1000 + j * 2048 + 2 * i
  return { ...log, topics: [topic, user(k), user(k + 1)] }
}))
const swaps = ['V2', 'V3', 'UniswapV4', 'Curve', 'BalancerV2', 'BalancerV3']
  .map(fixture).map((f) => f.log || f)
const sol = ['PumpFun', 'PumpSwap', 'RaydiumV4', 'RaydiumCPMM', 'RaydiumCLMM',
  'LaunchLab', 'OrcaWhirlpool', 'MeteoraDLMM', 'MeteoraDAMMv2', 'MeteoraDBC'].map(fixture)
const records = Array.from({ length: 1000 }, (_, i) => ({
  time: i, payload: JSON.stringify({ trade: {
    input: { address: 'A', amount: String(i + 1) }, output: { address: 'B', amount: '3' },
    outputPerInput: '1',
  } }),
}))

// Calibrate each batch, then report the median of seven runs. Hash outside timed region.
function measure(label, run) {
  const digest = createHash('sha256').update(JSON.stringify(run())).digest('hex').slice(0, 12)
  function time(n) {
    const start = performance.now()
    for (let i = 0; i < n; i++) run()
    return performance.now() - start
  }
  let n = 1
  while (time(n) < 60) n *= 2
  const ms = Array.from({ length: 7 }, () => time(n) / n).sort((a, b) => a - b)[3]
  console.log(label.padEnd(28), ms.toFixed(5), 'ms', digest)
}

console.log(process.version, process.arch)
measure('1024 transfers, 255 users', () => transfers.map((l) => decode(l, 1)))
let batch = 0
measure('1024 transfers, new users', () => fresh[batch++ % fresh.length].map((l) => decode(l, 1)))
measure('6 EVM swaps', () => swaps.map((l) => decode(l, 1)))
measure('10 Solana transactions', () => sol.flatMap(parseSol))
measure('1000 candle inputs', () => candles(records, 'A'))
measure('demo incl. file reads', () => replay())

if (process.argv[2]) {
  const legacy = (name) => JSON.parse(readFileSync(new URL(name, root)))
  const programs = (await import('../src/idl.js')).default
  assert.deepEqual(programs, { ...legacy('idl.json'), ...legacy('extra-idl.json') })
  const current = await import('../src/demo.js')
  const evm = await import('../src/evm.js')
  const solana = await import('../src/sol.js')
  assert.equal(JSON.stringify(current.replay()), JSON.stringify(replay()))
  assert.deepEqual(sol.flatMap(solana.parseSol), sol.flatMap(parseSol))
  for (const log of [...swaps, ...transfers, ...fresh.flat()])
    assert.deepEqual(evm.decode(log, 1), decode(log, 1))
  console.log('Baseline layouts, demo JSON, full Solana rows and EVM decodes match.')
}
