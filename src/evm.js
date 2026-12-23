import { Interface } from 'ethers'
import { trade } from './amount.js'

const swap =
  'address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick'
const meme =
  'address token,address account,uint256 price,uint256 amount,uint256 cost,uint256 fee,uint256 offers,uint256 funds'
import { extraEvents, special, enrichRows } from './pools.js'
const schemas = {
  ...extraEvents,
  V2: [
    'PairCreated(address indexed token0,address indexed token1,address pair,uint256 count)',
    'Swap(address indexed sender,uint256 amount0In,uint256 amount1In,uint256 amount0Out,uint256 amount1Out,address indexed to)',
    'Mint(address indexed sender,uint256 amount0,uint256 amount1)',
    'Burn(address indexed sender,uint256 amount0,uint256 amount1,address indexed to)',
    'Sync(uint112 reserve0,uint112 reserve1)',
  ],
  V3: [
    'PoolCreated(address indexed token0,address indexed token1,uint24 indexed fee,int24 tickSpacing,address pool)',
    'Swap(' + swap + ')',
    'Mint(address sender,address indexed owner,int24 indexed tickLower,int24 indexed tickUpper,uint128 amount,uint256 amount0,uint256 amount1)',
    'Burn(address indexed owner,int24 indexed tickLower,int24 indexed tickUpper,uint128 amount,uint256 amount0,uint256 amount1)',
    'Flash(address indexed sender,address indexed recipient,uint256 amount0,uint256 amount1,uint256 paid0,uint256 paid1)',
  ],
  PancakeV3: ['Swap(' + swap + ',uint128 protocolFeesToken0,uint128 protocolFeesToken1)'],
  FourMeme: ['TokenPurchase(' + meme + ')', 'TokenSale(' + meme + ')'],
  ERC20: [
    'Transfer(address indexed from,address indexed to,uint256 value)',
    'Approval(address indexed owner,address indexed spender,uint256 value)',
  ],
}
const formats = new Map()
for (const [protocol, events] of Object.entries(schemas)) {
  const abi = new Interface(events.map((e) => 'event ' + e))
  for (const f of abi.fragments) formats.set(f.topicHash, { protocol, abi, f })
}
const create = '0x396d5e902b675b032348d3d2e9517ee8f0c4a926603fbc075d3d282ff00cad20'
export const topics = [create, ...formats.keys()]
export function decode(log, chainId) {
  if (log.removed) return
  const topic = log.topics[0],
    fmt = formats.get(topic)
  const base = {
    chain: 'evm',
    chainId,
    height: Number(log.blockNumber),
    tx: log.transactionHash,
    index: Number(log.logIndex),
    contract: log.address,
  }
  if (topic === create)
    return { ...base, protocol: 'FourMeme', type: 'TokenCreateRaw', data: log.data, topics: log.topics }
  if (!fmt) return
  const { protocol, abi, f } = fmt
  // ERC721 shares Transfer's signature but indexes tokenId.
  const indexed = f.inputs.filter((i) => i.indexed).length
  if (log.topics.length !== 1 + indexed || log.data.length !== 2 + 64 * (f.inputs.length - indexed))
    return
  const args = abi.decodeEventLog(f, log.data, log.topics)
  const fields = Object.fromEntries(f.inputs.map((p, i) => [p.name, String(args[i])]))
  const row = { ...base, protocol, type: f.name, fields }
  if (protocol === 'ERC20') return row
  row.pool = fields.pool || fields.pair || fields.token || log.address
  if (extraEvents[protocol]) return special(row, args)
  if (protocol === 'FourMeme') {
    row.direction = f.name === 'TokenPurchase' ? 'buy' : 'sell'
    row.managerMatch =
      chainId === 56 && log.address.toLowerCase() === '0x5c952063c7fc8610ffdb798152d69f0b9550762b'
  }
  if (f.name === 'Swap') {
    const a = protocol === 'V2' ? args.amount0In - args.amount0Out : args.amount0
    const b = protocol === 'V2' ? args.amount1In - args.amount1Out : args.amount1
    if (a * b < 0n)
      row.trade = trade(
        { tokenIndex: a > 0n ? 0 : 1, raw: a > 0n ? a : b },
        { tokenIndex: a > 0n ? 1 : 0, raw: a < 0n ? -a : -b },
      )
  }
  return row
}

export async function parseLogs(rpc, logs, chainId, height, strict = false, initialization) {
  const rows = []
  for (const log of logs) {
    try {
      const row = decode(log, chainId)
      if (row) rows.push(row)
    } catch {
      rows.push({
        chain: 'evm',
        chainId,
        height,
        tx: log.transactionHash,
        index: Number(log.logIndex),
        type: 'DecodeError',
        log,
      })
    }
  }
  try {
    await enrichRows(rpc, height, rows, initialization)
  } catch (e) {
    const reason = e.message.startsWith('eth_call ') ? e.message : e.code || e.name
    if (strict) throw Error('metadata unavailable: ' + reason)
    console.error('metadata unavailable:', reason)
  }
  return rows
}

export function attachPool(row, pool) {
  const enrich = (s) => ({ ...s, ...pool.tokens[s.tokenIndex] })
  row.factory = pool.factory
  row.trade = trade(enrich(row.trade.input), enrich(row.trade.output))
  return row
}
