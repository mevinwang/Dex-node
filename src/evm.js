import { EventFragment, getAddress } from 'ethers'
import { trade, swapTrade } from './amount.js'
import { extraEvents, special, enrichRows } from './pools.js'

const swap =
  'address indexed sender,address indexed recipient,int256 amount0,int256 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick'
const meme =
  'address token,address account,uint256 price,uint256 amount,uint256 cost,uint256 fee,uint256 offers,uint256 funds'
export const schemas = {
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
// Only static, one-word ABI types are used here. Compute offsets once per event.
// Cache only pure EIP-55 formatting, never logs or block-dependent metadata.
const addresses = new Map()
function address(word) {
  let value = addresses.get(word)
  if (!value) {
    if (word.length !== 66 || !word.startsWith('0x000000000000000000000000')) throw Error('address')
    value = getAddress('0x' + word.slice(26).toLowerCase())
    if (addresses.size >= 4096) addresses.clear()
    addresses.set(word, value)
  }
  return value
}

function reader(type) {
  if (type === 'address') return address
  if (type === 'bytes32') return (word) => word.toLowerCase()
  const match = /^(u?int)(\d+)$/.exec(type)
  if (!match) throw Error('Unsupported static ABI type ' + type)
  const cast = match[1] === 'int' ? BigInt.asIntN : BigInt.asUintN
  const bits = Number(match[2])
  return (word) => cast(bits, BigInt(word))
}

const formats = new Map()
for (const [protocol, events] of Object.entries(schemas)) {
  for (const spec of events) {
    const f = EventFragment.from(spec)
    let count = 1, size = 2
    const inputs = f.inputs.map(({ name, type, indexed }) => {
      const offset = indexed ? count++ : size
      if (!indexed) size += 64
      return { name, indexed, offset, read: reader(type) }
    })
    formats.set(f.topicHash, { protocol, type: f.name, inputs, count, size })
  }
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
  const { protocol, type, inputs, count, size } = fmt
  // ERC721 shares Transfer's signature but indexes tokenId.
  if (log.topics.length !== count || log.data.length !== size) return
  const fields = {}
  const row = { ...base, protocol, type, fields }
  if (!/^0x[0-9a-fA-F]*$/.test(log.data)) throw Error('data')
  if (protocol === 'ERC20') {
    fields[inputs[0].name] = address(log.topics[1])
    fields[inputs[1].name] = address(log.topics[2])
    fields.value = String(BigInt(log.data))
    return row
  }
  const args = {}
  for (const { name, indexed, offset, read } of inputs) {
    const word = indexed ? log.topics[offset] : '0x' + log.data.slice(offset, offset + 64)
    if (indexed && !/^0x[0-9a-fA-F]{64}$/.test(word)) throw Error('topic')
    args[name] = read(word)
    fields[name] = String(args[name])
  }
  row.pool = fields.pool || fields.pair || fields.token || log.address
  if (extraEvents[protocol]) return special(row, args)
  if (protocol === 'FourMeme') {
    row.direction = type === 'TokenPurchase' ? 'buy' : 'sell'
    row.managerMatch =
      chainId === 56 && log.address.toLowerCase() === '0x5c952063c7fc8610ffdb798152d69f0b9550762b'
  }
  if (type === 'Swap') {
    const a = protocol === 'V2' ? args.amount0In - args.amount0Out : args.amount0
    const b = protocol === 'V2' ? args.amount1In - args.amount1Out : args.amount1
    const fill = swapTrade(a, b)
    if (fill) row.trade = fill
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
