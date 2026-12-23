import { toQuantity } from 'ethers'
import { topics, parseLogs } from './evm.js'
import { parseSol } from './sol.js'

const config = { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 1 }
function required(value) {
  if (!value) throw Error('数据不可用，请检查网络、区块高度或节点历史保留范围')
  return value
}
export async function source(chain, rpc) {
  if (chain === 'sol')
    return {
      network: 'sol-' + (await rpc('getGenesisHash')),
      head: () => rpc('getSlot', [{ commitment: 'finalized' }]),
      async tx(sig) {
        const tx = required(await rpc('getTransaction', [sig, config]))
        if (tx.meta?.err) throw Error('交易执行失败')
        return parseSol(tx)
      },
      async block(height, strict = false, initialization) {
        const b = required(await rpc('getBlock', [height, { ...config, rewards: false }]))
        return {
          height,
          hash: b.blockhash,
          parent: b.previousBlockhash,
          parentHeight: b.parentSlot,
          time: b.blockTime,
          rows: b.transactions.flatMap((t) => parseSol({ ...t, slot: height })),
        }
      },
    }
  const chainId = Number(await rpc('eth_chainId'))
  const header = async (tag) => required(await rpc('eth_getBlockByNumber', [tag, false]))
  return {
    network: 'evm-' + chainId,
    head: async () => Number((await header('finalized')).number),
    async tx(hash) {
      const receipt = required(await rpc('eth_getTransactionReceipt', [hash]))
      if (Number(receipt.status) === 0) throw Error('交易执行失败')
      return parseLogs(rpc, receipt.logs, chainId, Number(receipt.blockNumber))
    },
    async block(height, strict = false, initialization) {
      const tag = toQuantity(height)
      const b = await header(tag)
      const logs = await rpc('eth_getLogs', [{ fromBlock: tag, toBlock: tag, topics: [topics] }])
      if (logs.some((l) => l.blockHash !== b.hash || l.removed)) throw Error('日志与区块不一致')
      return {
        height,
        hash: b.hash,
        parent: b.parentHash,
        parentHeight: height - 1,
        time: Number(b.timestamp),
        rows: await parseLogs(rpc, logs, chainId, height, strict, initialization),
      }
    },
  }
}
