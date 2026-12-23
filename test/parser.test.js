import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Interface } from 'ethers'
import { parseSol } from '../src/sol.js'
import { decode, topics } from '../src/evm.js'
import { openStore } from '../src/store.js'
import { candles } from '../src/candles.js'

const fixture = (name) =>
  JSON.parse(readFileSync(new URL('../fixtures/' + name + '.json', import.meta.url)))
for (const [name, input, output] of [
  ['V2', '17890444635129816', '12354318389393196163412830'],
  ['V3', '4247536601694217768', '3982005786365944832'],
  ['PumpFun', '10490363030956', '1841182270'],
  ['PumpSwap', '20000000000', '3439965641'],
  ['RaydiumV4', '10835978', '149524661993938'],
  ['RaydiumCPMM', '5784', '32912029'],
  ['RaydiumCLMM', '71512', '11250436'],
  ['LaunchLab', '1747428271608', '60107568'],
]) {
  test(name + ' mainnet raw amounts', () => {
    const f = fixture(name)
    const row = f.topics ? decode(f, 1) : parseSol(f).find((r) => r.protocol === name && r.trade)
    assert.equal(row.protocol, name)
    assert.equal(row.trade.input.raw, input)
    assert.equal(row.trade.output.raw, output)
    if (!f.topics) assert.ok(row.trade.outputPerInput)
  })
}
test('limits never become fills', () => {
  const f = fixture('PumpFun')
  f.meta.innerInstructions = []
  const row = parseSol(f).find((r) => r.type === 'sell_v3')
  assert.equal(row.fields.min_sol_output, '182370')
  assert.equal(row.trade, undefined)
  f.meta.err = { InstructionError: [1, 'Custom'] }
  assert.deepEqual(parseSol(f), [])
})
test('ERC721, removed and unknown logs are skipped', () => {
  const f = fixture('V3')
  assert.equal(decode({ ...f, removed: true }, 1), undefined)
  assert.equal(decode({ ...f, topics: [] }, 1), undefined)
  assert.equal(
    decode(
      { ...f, topics: [topics.find((s) => s.startsWith('0xddf252ad')), ...f.topics], data: '0x' },
      1,
    ),
    undefined,
  )
})
test('Pancake and FourMeme signatures match Go constants', () => {
  for (const prefix of ['0x19b47279', '0x7db52723', '0x0a5575b3'])
    assert.ok(topics.some((s) => s.startsWith(prefix)))
  const abi = new Interface([
    'event TokenSale(address,address,uint256,uint256,uint256,uint256,uint256,uint256)',
  ])
  const address = '0x5c952063c7fc8610ffdb798152d69f0b9550762b'
  const row = decode(
    {
      ...fixture('V3'),
      address,
      ...abi.encodeEventLog('TokenSale', [address, address, 1, 2, 3, 4, 5, 6]),
    },
    56,
  )
  assert.equal(row.direction, 'sell')
  assert.equal(row.fields.cost, '3')
  assert.ok(row.managerMatch)
})
test('block replay is idempotent and failed transaction rolls back cursor', () => {
  const store = openStore(':memory:', 'test')
  const b = { height: 1, time: 1, hash: 'a', rows: [decode(fixture('V2'), 1)] }
  store.save(b)
  store.save(b)
  assert.throws(() => store.save({ ...b, height: 2, rows: b.rows.concat(b.rows) }), /UNIQUE/)
  assert.equal(store.last().height, 1)
  store.close()
})
test('reverse trades share one candle', () => {
  const input = { address: 'A', amount: '2' },
    output = { address: 'B', amount: '6' }
  const records = [
    { input, output },
    { input: { ...output, amount: '8' }, output: input },
  ].map((t) => ({ time: 61, payload: JSON.stringify({ trade: { ...t, outputPerInput: '1' } }) }))
  const [bar] = candles(records, 'A')
  assert.deepEqual([bar.start, +bar.open, +bar.close, +bar.volume, bar.count], [60, 3, 4, 4, 2])
})
test('failed metadata request prevents scan from committing incomplete prices', async () => {
  const { parseLogs } = await import('../src/evm.js')
  await assert.rejects(
    parseLogs(
      async () => {
        throw Error('eth_call HTTP 429')
      },
      [fixture('V3')],
      1,
      26694774,
      true,
    ),
    /429/,
  )
})
