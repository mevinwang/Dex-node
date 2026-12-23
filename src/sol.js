import bs58 from 'bs58'
import { decode58 } from './base58.js'
import programs from './idl.js'
import { trade } from './amount.js'

const SOL = 'So11111111111111111111111111111111111111112'
const v4 = '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8'
const tag = (b) => b.toString('hex', 0, 8)

// IDL 中的定长参数用小端序。只读取已声明的前缀，保留原始 data 供升级后重放。
function read(buf, schema) {
  const result = {}
  let p = 0
  for (const [key, type] of schema) {
    if (p === buf.length) break
    if (type === 'string' || type === 'shareholders') {
      const size = buf.readUInt32LE(p) * (type === 'string' ? 1 : 34)
      p += 4 + size
      if (p > buf.length) throw Error('short vector')
      continue
    }
    const n = type === 'pubkey' ? 32 : type === 'bool' ? 1 : Number(type.slice(1)) / 8
    if (!n || p + n > buf.length) throw Error('short field')
    const part = buf.subarray(p, p + n)
    if (type === 'pubkey') result[key] = bs58.encode(part)
    else if (type === 'bool') {
      if (part[0] > 1) throw Error('invalid bool')
      result[key] = Boolean(part[0])
    } else if (n === 8) {
      result[key] = String(type === 'i64' ? buf.readBigInt64LE(p) : buf.readBigUInt64LE(p))
    } else {
      const value = BigInt('0x' + Buffer.from(part).reverse().toString('hex'))
      result[key] = String(type.startsWith('i') ? BigInt.asIntN(n * 8, value) : value)
    }
    p += n
  }
  return result
}

function rayV4(code, accounts) {
  if (![9, 11, 16, 17].includes(code)) return
  const exactIn = code === 9 || code === 16
  const names = Array(accounts.length).fill(null)
  names[1] = 'pool'
  names.splice(-3, 3, 'inputTokenAccount', 'outputTokenAccount', 'user')
  return {
    name: exactIn ? 'swap_base_in' : 'swap_base_out',
    accounts: names,
    args: (exactIn ? ['amountIn', 'minimumAmountOut'] : ['maximumAmountIn', 'amountOut']).map((k) => [
      k,
      'u64',
    ]),
  }
}

function pumpFill(row, children, program, decimals) {
  const a = row.accounts
  const buy = row.type.startsWith('buy')
  const base = a.base_mint || a.mint, quote = a.quote_mint || SOL
  if (!base || !a.user || !row.pool) return
  let event
  for (const ix of children) {
    if (ix.programId !== row.contract || !ix.data) continue
    const data = decode58(ix.data)
    if (tag(data) !== 'e445a52e51cb9a1d') continue
    const schema = program.events[tag(data.subarray(8))]
    if (!schema) continue
    const e = read(data.subarray(16), schema)
    if (e.user !== a.user) continue
    if (program.name === 'PumpFun') {
      if (e.mint !== base || e.is_buy !== buy) continue
    } else if (e.pool !== a.pool || !(buy ? e.base_amount_out : e.base_amount_in)) continue
    if (event) return // Ambiguous direct children cannot identify a single fill.
    event = e
  }
  if (!event) return
  row.event = event
  const b = event.token_amount || event.base_amount_out || event.base_amount_in
  let q = event.user_quote_amount_in || event.user_quote_amount_out
  if (!q && event.quote_mint === quote && BigInt(event.quote_amount || 0) > 0n) q = event.quote_amount
  if (!q && quote === SOL) q = event.sol_amount
  if (!b || !q || q === '0') return
  const token = { address: base, raw: b, decimals: decimals.get(base) }
  const payment = { address: quote, raw: q, decimals: decimals.get(quote) }
  row.trade = buy ? trade(payment, token) : trade(token, payment)
}

function transfer(ix, balances) {
  if (
    !['spl-token', 'spl-token-2022'].includes(ix.program) ||
    !['transfer', 'transferChecked', 'transferCheckedWithFee'].includes(ix.parsed?.type)
  )
    return
  const info = ix.parsed.info
  const balance = balances.get(info.source) || balances.get(info.destination)
  return {
    source: info.source,
    destination: info.destination,
    address: info.mint || balance?.mint,
    raw: info.tokenAmount?.amount ?? info.amount,
    decimals: info.tokenAmount?.decimals ?? balance?.uiTokenAmount.decimals,
  }
}

// Each leg lists the user account, vault and (when declared) mint. Meteora
// names both vaults without fixing direction, so match their mints by vault.
function transferFill(row, children, balances, accounts) {
  const a = row.accounts
  let src = a.inputTokenAccount || a.input_token_account || a.user_token_in
  let dst = a.outputTokenAccount || a.output_token_account || a.user_token_out
  let vaults, mints, reversible = false
  if (a.whirlpool) {
    if (typeof row.fields.a_to_b !== 'boolean') return
    const [i, o] = row.fields.a_to_b ? ['a', 'b'] : ['b', 'a']
    src = a['token_owner_account_' + i]
    dst = a['token_owner_account_' + o]
    vaults = [a['token_vault_' + i], a['token_vault_' + o]]
    mints = [a['token_mint_' + i], a['token_mint_' + o]]
  } else if (row.protocol === 'LaunchLab') {
    const [i, o] = row.type.startsWith('buy') ? ['quote', 'base'] : ['base', 'quote']
    src = a['user_' + i + '_token']
    dst = a['user_' + o + '_token']
    vaults = [a[i + '_vault'], a[o + '_vault']]
    mints = [a[i + '_token_mint'], a[o + '_token_mint']]
  } else if (row.protocol.startsWith('Meteora')) {
    reversible = true
    vaults = [a.reserve_x || a.token_a_vault || a.base_vault, a.reserve_y || a.token_b_vault || a.quote_vault]
    mints = [a.token_x_mint || a.token_a_mint || a.base_mint, a.token_y_mint || a.token_b_mint || a.quote_mint]
  } else if (row.protocol === 'RaydiumV4') {
    reversible = true
    // Legacy layouts have no named vault fields. Only require membership
    // among the non-user accounts following token program, pool and authority.
    vaults = accounts.slice(3, -3)
    mints = []
  } else {
    vaults = [a.inputVault, a.outputVault]
    mints = [a.inputTokenMint || a.inputVaultMint, a.outputTokenMint || a.outputVaultMint]
  }
  if (!row.pool || !src || !dst || src === dst || vaults.some((v) => !v)) return
  const transfers = children.map((ix) => transfer(ix, balances)).filter(Boolean)
  const inputs = transfers.filter((t) => t.source === src && vaults.includes(t.destination))
  const outputs = transfers.filter((t) => t.destination === dst && vaults.includes(t.source))
  if (inputs.length !== 1 || outputs.length !== 1) return
  const [input] = inputs, [output] = outputs
  const i = vaults.indexOf(input.destination), o = vaults.indexOf(output.source)
  if (input === output || i === o || (!reversible && (i !== 0 || o !== 1))) return
  if (input.address && mints[i] && input.address !== mints[i]) return
  if (output.address && mints[o] && output.address !== mints[o]) return
  if (input.raw != null && output.raw != null) row.trade = trade(input, output)
}

export function parseSol({ transaction, meta, slot }) {
  if (!meta || meta.err) return []
  const msg = transaction.message
  const balances = new Map(),
    decimals = new Map([[SOL, 9]])
  for (const b of [...(meta.preTokenBalances || []), ...(meta.postTokenBalances || [])]) {
    balances.set(msg.accountKeys[b.accountIndex].pubkey, b)
    decimals.set(b.mint, b.uiTokenAmount.decimals)
  }
  const rows = []
  const inner = new Map(meta.innerInstructions?.map((g) => [g.index, g.instructions]))
  msg.instructions.forEach((outer, n) => {
    const group = [outer, ...(inner.get(n) || [])]
    group.forEach((ix, j) => {
      const contract = ix.programId
      const base = {
        chain: 'sol',
        height: slot,
        tx: transaction.signatures[0],
        index: n + '.' + j,
        contract,
      }
      try {
        const t = transfer(ix, balances)
        if (t) {
          rows.push({
            ...base,
            protocol:
              contract === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' ? 'spl-token-2022' : ix.program,
            type: ix.parsed.type,
            fields: t,
          })
          return
        }
        const program = programs[contract]
        if (!program && contract !== v4) return
        const buf = decode58(ix.data)
        const schema = program ? program.instructions[tag(buf)] : rayV4(buf[0], ix.accounts)
        if (!schema) return
        const accounts = {}
        schema.accounts.forEach((key, k) => {
          if (key && ix.accounts[k]) accounts[key] = ix.accounts[k]
        })
        const row = {
          ...base,
          protocol: program?.name || 'RaydiumV4',
          type: schema.name,
          pool:
            accounts.pool ||
            accounts.bonding_curve ||
            accounts.poolState ||
            accounts.pool_state ||
            accounts.lb_pair ||
            accounts.whirlpool,
          accounts,
          fields: read(buf.subarray(program ? 8 : 1), schema.args),
          data: ix.data,
        }
        // 只关联直接子调用，避免把聚合器下一跳的转账算进当前池。
        const depth = j === 0 ? 1 : ix.stackHeight
        const children = []
        for (let k = j + 1; depth && k < group.length; k++) {
          if (!(group[k].stackHeight > depth)) break
          if (group[k].stackHeight === depth + 1) children.push(group[k])
        }
        if (/^(buy|sell|swap)/.test(row.type)) {
          if (program?.events) pumpFill(row, children, program, decimals)
          else transferFill(row, children, balances, ix.accounts)
        }
        rows.push(row)
      } catch {
        rows.push({ ...base, type: 'DecodeError', data: ix.data })
      }
    })
  })
  return rows
}
