import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const load = file => import(pathToFileURL(join(resolve(process.argv[2]), file)))
const { gateway } = await load('gateway.js')
const { configuration } = await load('protocol.js')
const cfg = configuration({
  ...process.env, EPAY_DB: '/unused.sqlite', EPAY_TREASURY: '0x' + '2'.repeat(40),
  EPAY_RETURN_URL: 'https://shop.example.org/user/api/stapleport/back'
})
cfg.database = ':memory:'
let notification = ''
const app = gateway(cfg, {
  async createOrder({ channel, amount }) {
    return { id: 'fixture', address: '0x' + '1'.repeat(40), network: cfg.network,
      symbol: cfg.type.toUpperCase(), amount, channel, treasury: cfg.treasury, expiresAt: Date.now() + 600000 }
  },
  async checkOrder() { return { paid: true, status: 'paid' } }
}, {
  async deliver(url) {
    notification = url.pathname + url.search
    return true
  }
})
app.server.listen(0, '127.0.0.1')
await once(app.server, 'listening')
const base = 'http://127.0.0.1:' + app.server.address().port
for await (const line of createInterface({ input: process.stdin })) {
  const { path, fields } = JSON.parse(line)
  if (path === 'checkout') {
    const page = await (await fetch(base + new URL(fields.url).pathname)).text()
    const link = page.match(/href="([^"]+)">Return to store/)
    const url = link && new URL(link[1].replaceAll('&amp;', '&'))
    console.log(JSON.stringify({ back: url ? url.pathname + url.search : '' }))
  } else if (path === 'tick') {
    await app.tick()
    console.log(JSON.stringify({ notification }))
  } else {
    const response = await fetch(base + path, { method: 'POST', body: new URLSearchParams(fields), redirect: 'error' })
    console.log(JSON.stringify(await response.json()))
  }
}
await app.close()
