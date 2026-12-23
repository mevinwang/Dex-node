import test from 'node:test'
import assert from 'node:assert/strict'
import * as fc from 'fast-check'
import { AbiCoder, Interface, ZeroAddress, getAddress, toBeHex } from 'ethers'
import { decode, parseLogs, schemas, topics } from '../src/evm.js'
import v4 from '../fixtures/UniswapV4.json' with { type: 'json' }
import v3 from '../fixtures/V3.json' with { type: 'json' }

const unsigned = (bits) => fc.bigInt({ min: 0n, max: 2n ** BigInt(bits) - 1n })
function arbitrary({ type }) {
  if (type === 'address') return unsigned(160).map((n) => toBeHex(n, 20))
  if (type === 'bytes32') return unsigned(256).map((n) => toBeHex(n, 32))
  const bits = Number(type.match(/\d+/)[0])
  return unsigned(bits).map((n) => type.startsWith('u') ? n : BigInt.asIntN(bits, n))
}

// Generate a separate property for each overload. ethers stays the independent wire oracle.
for (const [protocol, events] of Object.entries(schemas)) {
  const abi = new Interface(events.map((e) => 'event ' + e))
  for (const f of abi.fragments) {
    test(protocol + ' ' + f.format() + ' agrees with ethers', () => {
      fc.assert(fc.property(fc.tuple(...f.inputs.map(arbitrary)), (values) => {
        const log = { ...v4.log, ...abi.encodeEventLog(f, values) }
        const args = abi.decodeEventLog(f, log.data, log.topics)
        const r = decode(log, 1)
        assert.equal(decode({ ...log, removed: true }, 1), undefined)
        assert.equal(decode({ ...log, data: log.data + '00' }, 1), undefined)
        if (protocol === 'Curve' && (args.soldId < 0n || args.boughtId < 0n || args.boughtId === args.soldId))
          return assert.equal(r, undefined)
        assert.equal(r.protocol, protocol)
        assert.equal(r.type, f.name)
        assert.deepEqual(r.fields, Object.fromEntries(f.inputs.map((p, i) => [p.name, String(args[i])])))
        if (protocol === 'FourMeme') {
          assert.equal(r.direction, f.name === 'TokenSale' ? 'sell' : 'buy')
          assert.equal(r.managerMatch, false)
          assert.equal(r.trade, undefined)
        } else if (protocol === 'Curve') {
          assert.deepEqual([r.trade.input.coinIndex, r.trade.output.coinIndex], [r.fields.soldId, r.fields.boughtId])
          assert.deepEqual([r.trade.input.raw, r.trade.output.raw], [r.fields.tokensSold, r.fields.tokensBought])
        } else if (protocol.startsWith('Balancer')) {
          assert.equal(r.pool, args.poolId || args.pool)
          assert.deepEqual([r.trade.input.address, r.trade.output.address], [args.tokenIn, args.tokenOut])
          assert.deepEqual([r.trade.input.raw, r.trade.output.raw], [r.fields.amountIn, r.fields.amountOut])
        } else if (f.name === 'Swap') {
          const delta = protocol === 'V2'
            ? [args.amount0In - args.amount0Out, args.amount1In - args.amount1Out]
            : [args.amount0, args.amount1].map((n) => protocol === 'UniswapV4' ? -n : n)
          assert.equal(!!r.trade, delta.some((n) => n > 0n) && delta.some((n) => n < 0n))
          if (r.trade) {
            const { input, output } = r.trade
            assert.notEqual(input.tokenIndex, output.tokenIndex)
            assert.equal(delta[input.tokenIndex], BigInt(input.raw))
            assert.equal(delta[output.tokenIndex], -BigInt(output.raw))
            assert.equal(r.trade.outputPerInput, undefined)
          }
        }
      }), { numRuns: 36 })
    })
  }
}

test('ERC721 shapes and unknown topics stay out, malformed logs remain local', async () => {
  const transfer = topics.find((t) => t.startsWith('0xddf252ad'))
  await fc.assert(fc.asyncProperty(unsigned(256), async (n) => {
    const id = toBeHex(n, 32)
    const log = { ...v3, topics: [transfer, ...v3.topics.slice(1)], data: id }
    assert.equal(decode({ ...log, topics: [...log.topics, id], data: '0x' }, 1), undefined)
    if (!topics.includes(id)) assert.equal(decode({ ...log, topics: [id] }, 1), undefined)
    const bad = { ...log, data: id.slice(0, -1) + 'z' }
    const rows = await parseLogs(assert.fail, [bad, log], 1, 1, true)
    assert.equal(rows[0].type, 'DecodeError')
    assert.equal(rows[1].fields.value, String(n))
  }))
})

const multicall = new Interface(['function aggregate3((address,bool,bytes)[]) returns ((bool,bytes)[])'])
const coder = AbiCoder.defaultAbiCoder()
function mock(answer) {
  return async (method, [{ data }, height]) => {
    assert.equal(method, 'eth_call')
    assert.equal(height, '0x1')
    const [jobs] = multicall.decodeFunctionData('aggregate3', data)
    assert.equal(new Set(jobs.map(([a, , d]) => a + d)).size, jobs.length)
    return multicall.encodeFunctionResult('aggregate3', [jobs.map(([a, , d]) => {
      const value = answer(a, d)
      return [!!value, value || '0x']
    })])
  }
}

test('V4 full pool ID, chain and manager bind every repeated swap', async () => {
  const key = coder.encode(['address', 'address', 'uint24', 'int24', 'address'], Object.values(v4.poolKey))
  const [topic, pool, sender] = v4.log.topics
  await fc.assert(fc.asyncProperty(unsigned(56), unsigned(160), fc.boolean(), async (tail, n, known) => {
    const other = pool.slice(0, 52) + toBeHex(tail, 7).slice(2)
    fc.pre(other !== pool && toBeHex(n, 20) !== v4.log.address)
    assert.equal(decode({ ...v4.log, address: toBeHex(n, 20) }, 1), undefined)
    assert.equal(decode(v4.log, 56), undefined)
    const logs = [v4.log, { ...v4.log, topics: [topic, other, sender] }, v4.log]
    const rows = await parseLogs(mock((_, data) => {
      if (data.length === 74) return key
      if (data === '0x313ce567' && known) return coder.encode(['uint8'], [18])
    }), logs, 1, 1, true)
    assert.deepEqual(rows.map((r) => !!r.trade.outputPerInput), [known, false, known])
    assert.equal(rows[1].poolKey, undefined)
    assert.equal(rows[0].trade.input.address, ZeroAddress)
    assert.equal(rows[0].trade.output.address, v4.poolKey.currency1)
  }), { numRuns: 25 })
})

test('Curve resolves the right coin method, index, native asset and per-token precision', async () => {
  const abi = new Interface(schemas.Curve.map((e) => 'event ' + e))
  await fc.assert(fc.asyncProperty(fc.boolean(), fc.boolean(), fc.integer({ min: 1, max: 99 }), unsigned(8),
    async (underlying, signed, index, d) => {
      const name = underlying ? 'underlying_coins' : 'coins'
      const fn = new Interface(['function ' + name + '(' + (signed ? 'int128' : 'uint256') + ')'])
      const log = { ...v3, ...abi.encodeEventLog(abi.fragments[+underlying], [ZeroAddress, index, 1, 0, 2]) }
      const [r] = await parseLogs(mock((_, data) => {
        if (data === '0x313ce567') return coder.encode(['uint8'], [d])
        if (data.startsWith(fn.getFunction(name).selector)) {
          const [i] = fn.decodeFunctionData(name, data)
          return coder.encode(['address'], [i === 0n ? '0x' + 'ee'.repeat(20) : toBeHex(i, 20)])
        }
      }), [log], 1, 1, true)
      assert.equal(r.trade.input.address, getAddress(toBeHex(index, 20)))
      assert.equal(r.trade.input.decimals, Number(d))
      assert.equal(r.trade.output.symbol, 'ETH')
    }), { numRuns: 24 })
})

test('strict metadata failures and short Multicall results fail closed', async () => {
  const empty = multicall.encodeFunctionResult('aggregate3', [[]])
  await fc.assert(fc.asyncProperty(fc.array(fc.constant(v3), { minLength: 1, maxLength: 20 }),
    fc.boolean(), async (logs, incomplete) => {
      const rpc = async () => {
        if (incomplete) return empty
        throw Error('eth_call HTTP 429')
      }
      await assert.rejects(parseLogs(rpc, logs, 1, 1, true), /metadata unavailable/)
    }))
})

test('earlier V4 Initialize is usable only for a verified key and the requested height', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 100000 }), fc.boolean(), async (height, valid) => {
    const fields = { ...v4.poolKey }
    if (!valid) fields.fee = '0'
    const initialization = (pool, before) => {
      assert.equal(before, height)
      return { pool, fields, protocol: 'UniswapV4', type: 'Initialize' }
    }
    const [r] = await parseLogs(async (method, [{ data }]) => {
      const [jobs] = multicall.decodeFunctionData('aggregate3', data)
      return multicall.encodeFunctionResult('aggregate3', [jobs.map(([, , hex]) => {
        if (hex.length === 74) {
          assert.ok(!valid)
          return [false, '0x']
        }
        return hex === '0x313ce567' ? [true, coder.encode(['uint8'], [18])] : [false, '0x']
      })])
    }, [v4.log], 1, height, true, initialization)
    assert.equal(!!r.trade.outputPerInput, valid)
    assert.equal(!!r.poolKey, valid)
  }), { numRuns: 30 })
})
