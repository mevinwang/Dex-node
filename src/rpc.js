import { setTimeout as sleep } from 'node:timers/promises'
import { existsSync } from 'node:fs'
if (existsSync('.env')) process.loadEnvFile()
const urls = {
  evm: process.env.EVM_RPC || 'https://eth.drpc.org',
  sol: process.env.SOL_RPC || 'https://api.mainnet-beta.solana.com',
}
export function client(chain) {
  let id = 0
  return async (method, params = []) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(urls[chain], {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
          signal: AbortSignal.timeout(30000),
        })
        if (!res.ok) throw Error('HTTP ' + res.status)
        const value = await res.json()
        if (value.error) throw Error('RPC ' + value.error.code)
        if (!('result' in value)) throw Error('invalid response')
        return value.result
      } catch (e) {
        if (attempt >= 2 || /^RPC -(326|32007|32009)/.test(e.message))
          throw Error(method + ' ' + (/^(RPC |HTTP )/.test(e.message) ? e.message : e.name))
        await sleep(1000 * 2 ** attempt)
      }
    }
  }
}
