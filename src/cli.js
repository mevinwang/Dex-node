import { mkdirSync } from 'node:fs'
import { history } from './candles.js'
import { client } from './rpc.js'
import { source, scan } from './source.js'
import { replay } from './demo.js'
import { openStore } from './store.js'

const help = `node src/cli.js demo [PROTOCOL] [--json]
node src/cli.js candles NETWORK POOL BASE [SECONDS]
node src/cli.js evm|sol tx HASH
node src/cli.js evm|sol block [HEIGHT]
node src/cli.js evm|sol scan [HEIGHT|resume|latest] [COUNT|watch]
追加 --trades 仅打印有成交数量的记录，追加 --summary 只打印统计。`
const args = process.argv.slice(2)
const [chain, action, target, count, seconds] = args.filter((a) => !a.startsWith('--'))
function print(rows) {
  if (!args.includes('--summary'))
    for (const row of rows) {
      if (!args.includes('--trades') || row.trade) console.log(JSON.stringify(row))
    }
  console.error(
    JSON.stringify({
      events: rows.length,
      trades: rows.filter((r) => r.trade).length,
      priced: rows.filter((r) => r.trade?.outputPerInput).length,
      errors: rows.filter((r) => r.type === 'DecodeError').length,
    }),
  )
}
function integer(s) {
  if (!/^\d+$/.test(s) || !Number.isSafeInteger(Number(s))) throw Error('请输入有效整数')
  return Number(s)
}
async function run() {
  if (chain === 'candles') {
    if (!count) throw Error(help)
    const bars = history(action, target, count, integer(seconds ?? '60'))
    console.log(JSON.stringify(bars, null, 2))
    return
  }
  if (chain === 'demo') {
    const rows = replay(action)
    if (!args.includes('--summary') && !args.includes('--json')) {
      console.table(
        rows
          .filter((r) => r.trade)
          .map(({ protocol, type, trade: t }) => ({
            protocol,
            type,
            input: t.input.amount,
            from: t.input.symbol || t.input.address.slice(0, 7),
            output: t.output.amount,
            to: t.output.symbol || t.output.address.slice(0, 7),
            outputPerInput: t.outputPerInput,
          })),
      )
      return
    }
    return print(rows)
  }
  if (!['evm', 'sol'].includes(chain) || !['tx', 'block', 'scan'].includes(action))
    return console.error(help)
  const rpc = client(chain),
    src = await source(chain, rpc)
  if (action === 'tx') {
    if (!target) throw Error(help)
    return print(await src.tx(target))
  }
  if (action === 'block') {
    const b = await src.block(!target || target === 'latest' ? await src.head() : integer(target))
    console.error(src.network, b.height, b.hash)
    return print(b.rows)
  }
  const limit = count === 'watch' ? Infinity : integer(count ?? '1')
  mkdirSync('data', { recursive: true })
  const store = openStore('data/dex.sqlite', src.network)
  try {
    const start = !target || ['resume', 'latest'].includes(target) ? target : integer(target)
    for await (const b of scan(src, store, start, limit)) {
      console.error(src.network, b.height, b.hash)
      print(b.rows)
    }
  } finally {
    store.close()
  }
}
run().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
