import { setTimeout as sleep } from 'node:timers/promises'
import { toQuantity } from 'ethers'
import { topics, parseLogs } from './evm.js'
import { parseSol } from './sol.js'

const config = { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 1 }
function required(value) {
  if (!value) throw Error('数据不可用，请检查网络、区块高度或节点历史保留范围')
  return value
}
function quantity(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^(0x[0-9a-f]+|[0-9]+)$/i.test(value)))
    throw Error('无效的 RPC 整数')
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 0) throw Error('无效的 RPC 整数')
  return n
}
export async function source(chain, rpc) {
  if (chain === 'sol')
    return {
      network: 'sol-' + required(await rpc('getGenesisHash')),
      head: async () => quantity(await rpc('getSlot', [{ commitment: 'finalized' }])),
      slots: (from, to) => rpc('getBlocks', [from, to, { commitment: 'finalized' }]),
      async tx(sig) {
        const tx = required(await rpc('getTransaction', [sig, config]))
        if (tx.meta?.err) throw Error('交易执行失败')
        return parseSol(tx)
      },
      async block(height) {
        const b = required(await rpc('getBlock', [height, { ...config, rewards: false }]))
        return {
          height,
          hash: required(b.blockhash),
          parent: b.previousBlockhash,
          parentHeight: b.parentSlot,
          time: b.blockTime,
          rows: b.transactions.flatMap((t) => parseSol({ ...t, slot: height })),
        }
      },
    }
  const chainId = quantity(await rpc('eth_chainId'))
  const header = async (tag) => required(await rpc('eth_getBlockByNumber', [tag, false]))
  return {
    network: 'evm-' + chainId,
    head: async () => quantity((await header('finalized')).number),
    async tx(hash) {
      const receipt = required(await rpc('eth_getTransactionReceipt', [hash]))
      if (Number(receipt.status) === 0) throw Error('交易执行失败')
      return parseLogs(rpc, receipt.logs, chainId, Number(receipt.blockNumber))
    },
    async block(height, strict = false, initialization) {
      const tag = toQuantity(height)
      const [b, logs] = await Promise.all([
        header(tag),
        rpc('eth_getLogs', [{ fromBlock: tag, toBlock: tag, topics: [topics] }]),
      ])
      if (quantity(b.number) !== height || !b.hash ||
          logs.some((l) => l.blockHash !== b.hash || quantity(l.blockNumber) !== height || l.removed))
        throw Error('日志与区块不一致')
      const seen = new Set()
      for (const log of logs) {
        const index = quantity(log.logIndex)
        if (seen.has(index)) throw Error('同一区块的日志序号重复')
        seen.add(index)
      }
      logs.sort((a, b) => Number(a.logIndex) - Number(b.logIndex))
      return {
        height,
        hash: b.hash,
        parent: b.parentHash,
        parentHeight: height - 1,
        time: quantity(b.timestamp),
        rows: await parseLogs(rpc, logs, chainId, height, strict, initialization),
      }
    },
  }
}

// Consume the whole finalized slot window. Only a committed block advances resume.
export async function* scan(src, store, start = 'resume', limit = 1) {
  let prev = start === 'resume' ? store.last() : null
  let tip = await src.head()
  let h = prev ? prev.height + 1 : typeof start === 'number' ? start : tip
  while (limit > 0) {
    if (h > tip) {
      tip = await src.head()
      if (h > tip) {
        if (limit !== Infinity) {
          console.error('已到 finalized 高度', tip)
          return
        }
        await sleep(src.slots ? 500 : 5000)
        continue
      }
    }
    const end = src.slots ? Math.min(h + 99, tip) : h
    const heights = src.slots ? await src.slots(h, end) : [h]
    if (!Array.isArray(heights) || heights.some((n, i) =>
      !Number.isSafeInteger(n) || n < h || n > end || (i && n <= heights[i - 1])))
      throw Error('无效的 slot 序列')
    for (const height of heights) {
      const b = await src.block(height, true, store.initialization)
      if (prev && (b.parent !== prev.hash || b.parentHeight !== prev.height))
        throw Error('父块不匹配，已停止推进断点，请检查 RPC 并从已知高度重扫')
      store.save(b)
      prev = { height, hash: b.hash }
      yield b
      if (--limit === 0) return
    }
    h = end + 1
  }
}
