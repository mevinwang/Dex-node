import { AbiCoder, Interface, keccak256, toQuantity, ZeroAddress } from 'ethers'
import { trade } from './amount.js'

export const extraEvents = {
  UniswapV4: [
    'Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)',
    'Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)',
    'ModifyLiquidity(bytes32 indexed id,address indexed sender,int24 tickLower,int24 tickUpper,int256 liquidityDelta,bytes32 salt)',
  ],
  BalancerV2: [
    'Swap(bytes32 indexed poolId,address indexed tokenIn,address indexed tokenOut,uint256 amountIn,uint256 amountOut)',
  ],
  BalancerV3: [
    'Swap(address indexed pool,address indexed tokenIn,address indexed tokenOut,uint256 amountIn,uint256 amountOut,uint256 swapFeePercentage,uint256 swapFeeAmount)',
  ],
  Curve: [
    'TokenExchange(address indexed buyer,int128 soldId,uint256 tokensSold,int128 boughtId,uint256 tokensBought)',
    'TokenExchangeUnderlying(address indexed buyer,int128 soldId,uint256 tokensSold,int128 boughtId,uint256 tokensBought)',
    'TokenExchange(address indexed buyer,uint256 soldId,uint256 tokensSold,uint256 boughtId,uint256 tokensBought)',
    'TokenExchange(address indexed buyer,uint256 soldId,uint256 tokensSold,uint256 boughtId,uint256 tokensBought,uint256 fee,uint256 packedPriceScale)',
  ],
}

// chainId -> [PoolManager, PositionManager] from Uniswap deployments
const managers = {
  1: ['0x000000000004444c5dc75cb358380d2e3de08a90', '0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e'],
  10: ['0x9a13f98cb987694c9f086b1f5eb990eea8264ec3', '0x3c3ea4b57a46241e54610e5f022e5c45859a1017'],
  8453: ['0x498581ff718922c3f8e6a244956af099b2652b2b', '0x7c5f5a4bbd8fd63184577525326123b519429bdc'],
  42161: ['0x360e68faccca8ca495c1b759fd9eee466db9fb32', '0xd88f38f930b7952f2db2432cb002e7abbf3dd869'],
  56: ['0x28e2ea090877bf75740558f6bfb36a5ffee9e9df', '0x7a4a5c919ae2541aed11041a1aeee68f1287f95b'],
  137: ['0x67366782805870060151383f4bbff9dab53e5cd6', '0x1ec2ebf4f37e7363fdfe3551602425af0b3ceef9'],
}
export function poolId(key) {
  return keccak256(
    AbiCoder.defaultAbiCoder().encode(['address', 'address', 'uint24', 'int24', 'address'], key),
  )
}

export function special(row, args) {
  if (row.protocol === 'UniswapV4') {
    if (managers[row.chainId]?.[0] !== row.contract.toLowerCase()) return
    row.pool = args.id
    // Swap delta is from the caller's point of view.
    if (row.type === 'Swap' && args.amount0 * args.amount1 < 0n) {
      const [a, b] = [args.amount0, args.amount1]
      row.trade = trade(
        { tokenIndex: a < 0n ? 0 : 1, raw: a < 0n ? -a : -b },
        { tokenIndex: a > 0n ? 0 : 1, raw: a > 0n ? a : b },
      )
    }
  } else if (row.protocol === 'Curve') {
    if (args.soldId < 0n || args.boughtId < 0n || args.soldId === args.boughtId) return
    row.trade = trade(
      { coinIndex: row.fields.soldId, raw: args.tokensSold },
      { coinIndex: row.fields.boughtId, raw: args.tokensBought },
    )
  } else {
    row.pool = args.poolId || args.pool
    row.trade = trade(
      { address: args.tokenIn, raw: args.amountIn },
      { address: args.tokenOut, raw: args.amountOut },
    )
  }
  return row
}

const abi = new Interface([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
  'function poolKeys(bytes25) view returns(address,address,uint24,int24,address)',
  ...['coins', 'underlying_coins'].flatMap((n) =>
    ['uint256', 'int128'].map((t) => 'function ' + n + '(' + t + ') view returns(address)'),
  ),
  ...['token0', 'token1', 'factory', 'decimals', 'symbol'].map(
    (n) =>
      'function ' +
      n +
      '() view returns (' +
      (n === 'symbol' ? 'string' : n === 'decimals' ? 'uint8' : 'address') +
      ')',
  ),
])

// One batch per stage. Identical calls for repeated pools are executed once.
function batch(rpc, height) {
  const jobs = new Map()
  function add(target, method, args, apply) {
    const data = abi.encodeFunctionData(method, args)
    const key = target + data
    if (!jobs.has(key)) jobs.set(key, { target, method, data, callbacks: [] })
    jobs.get(key).callbacks.push(apply)
  }
  async function run() {
    const list = [...jobs.values()]
    for (let i = 0; i < list.length; i += 36) {
      const chunk = list.slice(i, i + 36)
      const data = abi.encodeFunctionData('aggregate3', [chunk.map((j) => [j.target, true, j.data])])
      const hex = await rpc('eth_call', [
        { to: '0xca11bde05977b3631167028862be2a173976ca11', data },
        toQuantity(height),
      ])
      const [results] = abi.decodeFunctionResult('aggregate3', hex)
      results.forEach(({ success, returnData }, k) => {
        if (!success) return
        const job = chunk[k]
        let values
        try {
          values = abi.decodeFunctionResult(job.method, returnData).toArray(true)
        } catch {
          return
        }
        for (const apply of job.callbacks) apply(values)
      })
    }
  }
  return { add, run }
}

export async function enrichRows(rpc, height, rows, initialization) {
  const pools = batch(rpc, height),
    tokens = batch(rpc, height)
  const init = new Map()
  const history = initialization
    ? [...new Set(rows.filter((r) => r.protocol === 'UniswapV4' && r.trade).map((r) => r.pool))]
        .map((pool) => initialization(pool, height))
        .filter(Boolean)
    : []
  for (const r of [...history, ...rows])
    if (r.protocol === 'UniswapV4' && r.type === 'Initialize') {
      const { currency0, currency1, fee, tickSpacing, hooks } = r.fields
      const key = [currency0, currency1, fee, tickSpacing, hooks]
      if (poolId(key) === r.pool) init.set(r.pool, key)
    }
  const swaps = rows.filter((r) => r.trade)
  for (const r of swaps) {
    const sides = [r.trade.input, r.trade.output]
    if (r.protocol === 'UniswapV4') {
      const apply = (key) => {
        if (poolId(key) !== r.pool) return
        for (const side of sides) side.address = key[side.tokenIndex]
        r.poolKey = {
          currency0: key[0],
          currency1: key[1],
          fee: String(key[2]),
          tickSpacing: String(key[3]),
          hooks: key[4],
        }
      }
      if (init.has(r.pool)) apply(init.get(r.pool))
      else pools.add(managers[r.chainId][1], 'poolKeys', [r.pool.slice(0, 52)], apply)
    } else if (r.protocol === 'Curve') {
      const name = r.type === 'TokenExchangeUnderlying' ? 'underlying_coins' : 'coins'
      for (const side of sides) {
        for (const t of ['uint256', 'int128']) {
          if (t === 'int128' && BigInt(side.coinIndex) >= 2n ** 127n) continue
          pools.add(r.pool, name + '(' + t + ')', [side.coinIndex], ([addr]) => {
            if (addr !== ZeroAddress) side.address ??= addr
          })
        }
      }
    } else if (!r.trade.input.address) {
      for (const side of sides)
        pools.add(r.pool, 'token' + side.tokenIndex, [], ([addr]) => {
          if (addr !== ZeroAddress) side.address = addr
        })
      pools.add(r.pool, 'factory', [], ([addr]) => {
        r.factory = addr
      })
    }
  }
  await pools.run()
  for (const r of swaps)
    for (const side of [r.trade.input, r.trade.output]) {
      if (!side.address) continue
      if (
        (side.address === ZeroAddress && r.protocol === 'UniswapV4') ||
        side.address.toLowerCase() === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
      ) {
        side.decimals = 18
        side.symbol =
          { 56: 'BNB', 137: 'POL', 1: 'ETH', 10: 'ETH', 42161: 'ETH', 8453: 'ETH' }[r.chainId] ||
          'NATIVE'
      } else {
        tokens.add(side.address, 'decimals', [], ([n]) => {
          side.decimals = Number(n)
        })
        tokens.add(side.address, 'symbol', [], ([s]) => {
          side.symbol = s
        })
      }
    }
  await tokens.run()
  for (const r of swaps) r.trade = trade(r.trade.input, r.trade.output)
}
