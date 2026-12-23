import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import * as fc from 'fast-check'
import bs58 from 'bs58'
import { decode58 } from '../src/base58.js'
import programs from '../src/idl.js'
import { parseSol } from '../src/sol.js'

const fixture = (name) => JSON.parse(readFileSync(new URL('../fixtures/' + name + '.json', import.meta.url)))
const pools = ['RaydiumV4', 'RaydiumCPMM', 'RaydiumCLMM', 'LaunchLab',
  'OrcaWhirlpool', 'MeteoraDLMM', 'MeteoraDAMMv2', 'MeteoraDBC']

test('Base58 agrees with bs58, including leading zeroes, long payloads and invalid characters', () => {
  fc.assert(fc.property(fc.uint8Array({ maxLength: 900, size: 'large' }), fc.nat(32),
    fc.constantFrom('0', 'O', 'I', 'l', ' ', 'Ω'), (bytes, n, bad) => {
      const raw = Buffer.concat([Buffer.alloc(n), bytes])
      const text = bs58.encode(raw)
      assert.deepEqual(decode58(text), raw)
      assert.throws(() => decode58(text + bad))
    }))
})

test('all IDL discriminators, account positions and little-endian argument prefixes', () => {
  for (const [programId, program] of Object.entries(programs)) {
    for (const [tag, schema] of Object.entries(program.instructions)) {
      assert.equal(createHash('sha256').update('global:' + schema.name).digest('hex').slice(0, 16), tag)
      const args = schema.args.map(([, type]) => type === 'bool' ? fc.boolean()
        : fc.bigInt({ min: 0n, max: 2n ** BigInt(type.slice(1)) - 1n }))
      fc.assert(fc.property(fc.tuple(...args), fc.nat(128), (values, suffix) => {
        const fields = {}, parts = [Buffer.from(tag, 'hex')]
        schema.args.forEach(([key, type], i) => {
          const n = type === 'bool' ? 1 : Number(type.slice(1)) / 8
          fields[key] = type === 'bool' ? values[i] : String(values[i])
          parts.push(Buffer.from(BigInt(values[i]).toString(16).padStart(2 * n, '0'), 'hex').reverse())
        })
        const accounts = schema.accounts.map((_, i) => 'account' + (i + suffix))
        const ix = { programId, accounts, data: bs58.encode(Buffer.concat(parts)) }
        const transaction = { message: { instructions: [ix] }, signatures: ['s'] }
        const [r] = parseSol({ meta: {}, transaction, slot: 1 })
        assert.deepEqual([r.protocol, r.type, r.fields], [program.name, schema.name, fields])
        assert.deepEqual(Object.values(r.accounts), accounts)
        assert.equal(r.trade, undefined) // No events or transfers. Limits alone prove nothing.
      }), { numRuns: 8 })
    }
  }
})

for (const name of [...pools, 'PumpFun', 'PumpSwap']) {
  test(name + ' failures, missing execution evidence and independent transaction identity', () => {
    const original = fixture(name)
    const rows = parseSol(original)
    assert.equal(new Set(rows.map((r) => r.index)).size, rows.length)
    fc.assert(fc.property(fc.nat(), fc.string({ minLength: 1 }), (slot, signature) => {
      const f = structuredClone(original)
      f.slot = slot
      f.transaction.signatures[0] = signature
      assert.deepEqual(parseSol(f), rows.map((r) => ({ ...r, height: slot, tx: signature })))
      f.meta.err = { InstructionError: [slot, 'Custom'] }
      assert.deepEqual(parseSol(f), [])
      f.meta.err = null
      f.meta.innerInstructions = []
      assert.ok(parseSol(f).every((r) => !r.trade))
    }), { numRuns: 12 })
  })
}

function group(f, index) {
  const [n, j] = index.split('.').map(Number)
  const inner = f.meta.innerInstructions.find((g) => g.index === n).instructions
  const ix = j ? inner[j - 1] : f.transaction.message.instructions[n]
  return { ix, inner, j }
}

for (const name of pools) {
  test(name + ' requires unique, distinct, direct legs with matching accounts', () => {
    const original = fixture(name)
    const swaps = parseSol(original).filter((r) => r.protocol === name && r.trade)
    fc.assert(fc.property(fc.constantFrom(...swaps), fc.boolean(), fc.nat(9), (swap, first, delta) => {
      const changed = (mutate) => {
        const f = structuredClone(original)
        const { ix, inner, j } = group(f, swap.index)
        const leg = first ? swap.trade.input : swap.trade.output
        const k = inner.findIndex((t, i) => i >= j && t.parsed?.info?.source === leg.source &&
          t.parsed.info.destination === leg.destination)
        assert.ok(k >= j)
        mutate(ix, inner, k)
        const result = parseSol(f).filter((r) => r.protocol === name)
        assert.equal(result.find((r) => r.index === swap.index).trade, undefined)
        return result
      }
      changed((_, inner, k) => { inner[k].stackHeight += 1 + delta })
      changed((_, inner, k) => { inner.splice(k, 0, structuredClone(inner[k])) })
      changed((_, inner, k) => { inner[k].parsed.info[first ? 'destination' : 'source'] = 'wrong' + delta })
      changed((_, inner, k) => {
        Object.assign(inner[k].parsed.info, { source: swap.trade.input.source, destination: swap.trade.output.destination })
      })
      const rows = changed((ix) => {
        const vault = first ? swap.trade.input.destination : swap.trade.output.source
        const i = ix.accounts.indexOf(vault)
        assert.ok(i >= 0)
        ix.accounts[i] = 'wrong' + delta
      })
      for (const other of swaps.filter((s) => s !== swap))
        assert.deepEqual(rows.find((r) => r.index === other.index), other)
      if (name !== 'RaydiumV4') changed(({ accounts }) => {
        const i = accounts.indexOf(swap.trade.input.destination), o = accounts.indexOf(swap.trade.output.source)
        ;[accounts[i], accounts[o]] = [accounts[o], accounts[i]]
      })
    }), { numRuns: 12 })
  })
}

test('Pump events must have a unique matching user, pool or mint, direction and depth', () => {
  fc.assert(fc.property(fc.constantFrom('PumpFun', 'PumpSwap'), fc.boolean(), fc.nat(10), (name, buy, n) => {
    const f = fixture(name)
    const r = parseSol(f).find((r) => r.protocol === name && (name === 'PumpFun' || r.type.startsWith('buy') === buy))
    const { ix, inner } = group(f, r.index)
    const e = inner.find((t) => t.programId === ix.programId)
    const missing = () => assert.equal(parseSol(f).find((t) => t.index === r.index).trade, undefined)
    inner.push(structuredClone(e))
    missing()
    inner.pop()
    e.stackHeight += 1 + n
    missing()
    e.stackHeight -= 1 + n
    if (name === 'PumpSwap') {
      const other = group(f, buy ? '4.0' : '5.0')
      e.data = other.inner.find((t) => t.programId === ix.programId).data
      missing()
    } else {
      const bytes = decode58(e.data)
      bytes[16 + 32 + 8 + 8] = 1 // sell instruction with a buy event
      e.data = bs58.encode(bytes)
      missing()
    }
    const fresh = group(fixture(name), r.index)
    e.data = fresh.inner.find((t) => t.programId === ix.programId).data
    const key = buy ? r.accounts.user : r.accounts.pool || r.accounts.base_mint
    ix.accounts[ix.accounts.indexOf(key)] = 'mismatch' + n
    missing()
  }), { numRuns: 32 })
})
