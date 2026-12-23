import { readFileSync } from 'node:fs'
import { decode, attachPool } from './evm.js'
import { parseSol } from './sol.js'
import { trade } from './amount.js'
import { poolId } from './pools.js'

const names = [
  'V2',
  'V3',
  'PumpFun',
  'PumpSwap',
  'RaydiumV4',
  'RaydiumCPMM',
  'RaydiumCLMM',
  'LaunchLab',
  'UniswapV4',
  'Curve',
  'BalancerV2',
  'BalancerV3',
  'OrcaWhirlpool',
  'MeteoraDLMM',
  'MeteoraDAMMv2',
  'MeteoraDBC',
]
function load(name) {
  return JSON.parse(readFileSync(new URL('../fixtures/' + name + '.json', import.meta.url)))
}
export function replay(filter) {
  const selected = names.filter((n) => !filter || n.toLowerCase() === filter.toLowerCase())
  if (!selected.length) throw Error('可选样本 ' + names.join(', '))
  return selected.flatMap((name) => {
    const raw = load(name)
    if (raw.topics) return [attachPool(decode(raw, 1), load('metadata')[raw.address])]
    if (!raw.log) return parseSol(raw).filter((r) => r.protocol === name)
    // The fixture stores RPC metadata in input/output order. Amounts always come from the log.
    const row = decode(raw.log, 1)
    if (raw.poolKey) {
      const { currency0, currency1, fee, tickSpacing, hooks } = raw.poolKey
      if (poolId([currency0, currency1, fee, tickSpacing, hooks]) !== row.pool)
        throw Error('invalid pool key')
      row.poolKey = raw.poolKey
    }
    row.trade = trade(
      { ...row.trade.input, ...raw.assets[0] },
      { ...row.trade.output, ...raw.assets[1] },
    )
    return [row]
  })
}
