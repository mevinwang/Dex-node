import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Interface, AbiCoder, ZeroAddress } from 'ethers'
import { parseLogs, decode } from '../src/evm.js'
import { parseSol } from '../src/sol.js'
import { replay } from '../src/demo.js'
import { openStore } from '../src/store.js'
const sample = (name) =>
  JSON.parse(readFileSync(new URL('../fixtures/' + name + '.json', import.meta.url)))
for (const [name, input, output] of [
  ['UniswapV4', '88349474591501732', '512462359649783313429'],
  ['Curve', '3278440085000000', '3280920579131632'],
  ['BalancerV2', '9151514967399758', '85401577140248824353'],
  ['BalancerV3', '31499942', '20887619130762422'],
  ['OrcaWhirlpool', '319414712', '5411827076'],
  ['MeteoraDLMM', '19352501999', '328672023992'],
  ['MeteoraDAMMv2', '45575660473', '16846547'],
  ['MeteoraDBC', '714644738638', '282904866'],
]) {
  test(name + ' mainnet direction and price', () => {
    const [r] = replay(name)
    assert.ok(r.pool)
    assert.equal(r.protocol, name)
    assert.equal(r.trade.input.raw, input)
    assert.equal(r.trade.output.raw, output)
    assert.ok(r.trade.outputPerInput)
  })
}

const multicall = new Interface(['function aggregate3((address,bool,bytes)[]) returns ((bool,bytes)[])'])
const coder = AbiCoder.defaultAbiCoder()
function mock(answer) {
  return async (method, [{ data }, block]) => {
    assert.equal(method, 'eth_call')
    assert.equal(block, '0x1975485')
    const [jobs] = multicall.decodeFunctionData('aggregate3', data)
    return multicall.encodeFunctionResult('aggregate3', [
      jobs.map(([target, , hex]) => {
        const result = answer(target, hex)
        return [!!result, result || '0x']
      }),
    ])
  }
}
test('V4 verifies full id, rejects spoofed manager and unverified key', async () => {
  const { log, poolKey } = sample('UniswapV4')
  assert.equal(decode({ ...log, address: ZeroAddress }, 1), undefined)
  for (const valid of [true, false]) {
    const rpc = mock((target, data) => {
      if (data.length === 74) {
        assert.equal(data.slice(10, 60), log.topics[1].slice(2, 52))
        return coder.encode(
          ['address', 'address', 'uint24', 'int24', 'address'],
          [ZeroAddress, poolKey.currency1, valid ? 3000 : 500, 60, ZeroAddress],
        )
      }
      if (data === '0x313ce567') return coder.encode(['uint8'], [18])
    })
    const [r] = await parseLogs(rpc, [log], 1, 26694789, true)
    assert.equal(r.pool, log.topics[1])
    assert.equal(r.trade.outputPerInput, valid ? '5800.40076094664940546153' : undefined)
  }
})
test('V4 prior initialization resolves currency pair without PositionManager', async () => {
  const { log, poolKey } = sample('UniswapV4')
  const db = openStore(':memory:', 'evm-1')
  try {
    db.save({
      height: 10,
      time: 1,
      hash: 'a',
      rows: [
        {
          tx: 'x',
          index: 0,
          protocol: 'UniswapV4',
          type: 'Initialize',
          pool: log.topics[1],
          fields: poolKey,
        },
      ],
    })
    const [row] = await parseLogs(
      mock((_, data) => {
        assert.equal(data.length, 10)
        if (data === '0x313ce567') return coder.encode(['uint8'], [18])
      }),
      [log],
      1,
      26694789,
      true,
      db.initialization,
    )
    assert.equal(row.trade.input.symbol, 'ETH')
    assert.equal(row.trade.output.address, poolKey.currency1)
  } finally {
    db.close()
  }
})
test('Curve reads coins by index and preserves native asset', async () => {
  const { log, assets } = sample('Curve')
  const [row] = await parseLogs(
    mock((_, data) => {
      if (data.startsWith('0xc6610657'))
        return coder.encode(['address'], [assets[Number(BigInt('0x' + data.slice(10)))].address])
      if (data === '0x313ce567') return coder.encode(['uint8'], [18])
    }),
    [log],
    1,
    26694789,
    true,
  )
  assert.equal(row.trade.input.symbol, 'ETH')
  assert.equal(row.trade.output.address, assets[1].address)
  assert.equal(row.trade.outputPerInput, '1.00075660804142223633164')
})
test('Orca requires matching vault, sibling CPI remains independent', () => {
  const f = sample('OrcaWhirlpool')
  const ix = f.meta.innerInstructions.find((g) => g.index === 2).instructions
  ix[2].accounts[6] = 'wrongVault'
  const rows = parseSol(f).filter((r) => r.protocol === 'OrcaWhirlpool')
  assert.equal(rows.length, 2)
  assert.equal(rows[0].trade, undefined)
  assert.equal(rows[1].trade.input.raw, '4750501807')
})
