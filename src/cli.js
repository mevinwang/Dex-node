import { readFileSync, mkdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { history } from './candles.js'
import { client } from './rpc.js'
import { source } from './source.js'
import { decode, attachPool } from './evm.js'
import { parseSol } from './sol.js'
import { openStore } from './store.js'

const help = `node src/cli.js demo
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
    const metadata = JSON.parse(readFileSync(new URL('../fixtures/metadata.json', import.meta.url)))
    const rows = [
      'V2',
      'V3',
      'PumpFun',
      'PumpSwap',
      'RaydiumV4',
      'RaydiumCPMM',
      'RaydiumCLMM',
      'LaunchLab',
    ].flatMap((name) => {
      const raw = JSON.parse(readFileSync(new URL('../fixtures/' + name + '.json', import.meta.url)))
      return raw.topics
        ? [attachPool(decode(raw, 1), metadata[raw.address])]
        : parseSol(raw).filter((r) => r.protocol === name)
    })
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
    let prev = !target || target === 'resume' ? store.last() : null
    let tip = await src.head()
    let h = prev
      ? prev.height + 1
      : !target || ['latest', 'resume'].includes(target)
        ? tip
        : integer(target)
    for (let done = 0; done < limit;) {
      if (h > tip) {
        tip = await src.head()
        if (h > tip) {
          if (limit !== Infinity) {
            console.error('已到 finalized 高度', tip)
            break
          }
          await sleep(chain === 'sol' ? 500 : 5000)
          continue
        }
      }
      if (chain === 'sol') {
        const slots = await rpc('getBlocks', [h, Math.min(h + 99, tip), { commitment: 'finalized' }])
        if (!slots.length) {
          h = Math.min(h + 100, tip + 1)
          continue
        }
        h = slots[0]
      }
      const b = await src.block(h, true)
      if (prev && (b.parent !== prev.hash || b.parentHeight !== prev.height))
        throw Error('父块不匹配，已停止推进断点，请检查 RPC 并从已知高度重扫')
      store.save(b)
      console.error(src.network, h, b.hash)
      print(b.rows)
      prev = { height: h, hash: b.hash }
      h++
      done++
    }
  } finally {
    store.close()
  }
}
run().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
