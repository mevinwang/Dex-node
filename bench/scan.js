// Exercise the CLI, HTTP client and SQLite against a loopback-only fixture RPC.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { id } from 'ethers'
import orca from '../fixtures/OrcaWhirlpool.json' with { type: 'json' }
import v3 from '../fixtures/V3.json' with { type: 'json' }

const cli = resolve(process.argv[2] || '.', 'src/cli.js')
const transfer = id('Transfer(address,address,uint256)')
let windows = 0
function response(method, [arg, end]) {
  const h = arg === 'finalized' ? 100 : Number(arg)
  switch (method) {
    case 'getGenesisHash': return 'fixture'
    case 'getSlot': return 100
    case 'getBlocks':
      windows++
      return Array.from({ length: end - arg + 1 }, (_, i) => arg + i)
    case 'getBlock':
      return { blockhash: String(h), previousBlockhash: String(h - 1), parentSlot: h - 1,
        blockTime: h, transactions: [orca] }
    case 'eth_chainId': return '0x1'
    case 'eth_getBlockByNumber':
      return { number: h, hash: String(h), parentHash: String(h - 1), timestamp: h }
    case 'eth_getLogs':
      return Array.from({ length: 128 }, (_, i) => ({
        ...v3, topics: [transfer, ...v3.topics.slice(1)], data: v3.topics[1],
        blockHash: String(Number(arg.toBlock)), blockNumber: arg.fromBlock, logIndex: i,
      }))
    default: throw Error('unexpected method ' + method)
  }
}

const server = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const { id, method, params } = JSON.parse(body)
  res.end(JSON.stringify({ jsonrpc: '2.0', id, result: response(method, params) }))
})
await promisify(server.listen.bind(server))(0, '127.0.0.1')
const url = 'http://127.0.0.1:' + server.address().port
const cwd = mkdtempSync(join(tmpdir(), 'dex-bench-'))
const run = (...args) => promisify(execFile)(process.execPath, [cli, ...args], {
  cwd, env: { ...process.env, SOL_RPC: url, EVM_RPC: url },
})
try {
  for (const network of ['sol-fixture', 'evm-1']) {
    const chain = network.split('-')[0]
    windows = 0
    const start = performance.now()
    await run(chain, 'scan', '1', '100', '--summary')
    const ms = performance.now() - start
    const db = new DatabaseSync(join(cwd, 'data/dex.sqlite'), { readOnly: true })
    try {
      const last = db.prepare('SELECT height FROM cursor WHERE network=?').get(network)
      assert.equal(last.height, 100)
      const rows = db.prepare('SELECT * FROM events WHERE network=? ORDER BY height,rowid').all(network)
      assert.equal(rows.length, chain === 'sol' ? 1700 : 12800)
      const digest = createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 12)
      console.log(network, ms.toFixed(2), 'ms', rows.length, 'events', windows, 'getBlocks', digest)
      if (chain === 'sol') {
        const r = JSON.parse(rows.find((r) => r.protocol === 'OrcaWhirlpool').payload)
        const bars = await run('candles', network, r.pool, r.trade.input.address, '60')
        assert.deepEqual(JSON.parse(bars.stdout).map((b) => b.count), [59, 41])
      }
      assert.match((await run(chain, 'scan', 'resume', '5', '--summary')).stderr, /finalized/)
    } finally { db.close() }
  }
} finally {
  server.close()
  rmSync(cwd, { recursive: true })
}
