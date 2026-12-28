import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { chatgpt, checkIdToken } from '../src/providers/chatgpt.js'
import { ProviderError } from '../src/providers/errors.js'
import { endpoints } from '../src/providers/endpoints.js'

const PLAN = 'openid email chatgpt.tokens.use.direct'
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
function jwt(claims, { key = privateKey, header = { alg: 'RS256', kid: 'k1' } } = {}) {
  const body = `${enc(header)}.${enc({ iss: 'https://issuer.test', aud: 'oaiapp_1', sub: 'user-1', email: 'a@b.test', exp: Date.now() / 1000 + 600, ...claims })}`
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`
}

let routes = {}, seen = []
const server = createServer(async (req, res) => {
  let raw = ''
  for await (const c of req) raw += c
  const call = { path: req.url, headers: req.headers, raw, form: new URLSearchParams(raw) }
  seen.push(call)
  let a = routes[`${req.method} ${req.url}`] ?? [404, {}]
  if (typeof a === 'function') a = await a(call, seen.filter((s) => s.path === req.url).length)
  const [status, body] = Array.isArray(a) ? a : [200, a]
  res.writeHead(status).end(typeof body === 'string' ? body : JSON.stringify(body))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
Object.assign(endpoints, { openai: `${base}/v1`, openaiAuth: `${base}/auth`, openaiIssuer: 'https://issuer.test', openaiJwks: `${base}/jwks` })
after(() => { server.closeAllConnections(); server.close() })
beforeEach(() => { seen = []; routes = { 'GET /jwks': { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] } } })

const of = (path) => seen.filter((s) => s.path === path)
async function fails(p, code, pattern) {
  const e = await p.then(() => assert.fail('should have failed'), (x) => x)
  assert.ok(e instanceof ProviderError, String(e.stack))
  assert.equal(e.code, code, e.message)
  if (pattern) assert.match(e.message, pattern)
  assert.doesNotMatch(e.message, /[\u2013\u2014]|refresh-|access-/)
}

/** Plays the browser: checks the address, then follows the redirect back. */
function browser({ params = {}, tokens = {}, claims = {}, jwtOptions, wrongStateFirst } = {}) {
  const b = { }
  b.open = async (address) => {
    b.query = new URL(address).searchParams
    const q = b.query
    routes['POST /auth/oauth/token'] = (c) => {
      assert.equal(createHash('sha256').update(c.form.get('code_verifier')).digest('base64url'), q.get('code_challenge'))
      b.exchange = Object.fromEntries(c.form)
      return { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, scope: PLAN, id_token: jwt({ nonce: q.get('nonce'), ...claims }, jwtOptions), ...tokens }
    }
    const go = (over) => fetch(`${q.get('redirect_uri')}?${new URLSearchParams({ state: q.get('state'), code: 'code-1', client_id: 'oaiapp_1', ...params, ...over })}`)
    if (wrongStateFirst) assert.equal((await go({ state: 'forged' })).status, 400)
    setTimeout(async () => { const r = await go().catch(() => null); b.page = await r?.text() }, 0)
  }
  return b
}
const signIn = (b, more) => chatgpt.signIn({ openExternal: b.open, port: 0, previous: null, ...more })

test('first sign-in registers this app and checks everything', async () => {
  const b = browser({ wrongStateFirst: true })
  const { tokens, account } = await signIn(b)
  const q = b.query
  assert.equal(q.get('client_id'), 'dynamic_agent_client')
  assert.equal(q.get('agent_name_hint'), 'Background Generator')
  assert.match(q.get('ext_agent_host_id'), /^urn:uuid:/)
  assert.match(q.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/)
  assert.equal(q.get('scope'), 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct')
  assert.equal(q.get('resource'), 'https://api.openai.com/v1')
  assert.equal(q.get('code_challenge_method'), 'S256')
  assert.equal(b.exchange.client_id, 'oaiapp_1')
  assert.equal(b.exchange.redirect_uri, q.get('redirect_uri'))
  assert.equal(b.exchange.grant_type, 'authorization_code')
  assert.deepEqual(account, { email: 'a@b.test' })
  assert.equal(tokens.client_id, 'oaiapp_1')
  assert.equal(tokens.host_id, q.get('ext_agent_host_id'))

  const back = browser({ params: { client_id: '' } })
  const second = await signIn(back, { previous: tokens })
  assert.equal(back.query.get('client_id'), 'oaiapp_1')
  assert.equal(back.query.get('ext_agent_host_id'), tokens.host_id)
  assert.equal(back.query.get('id_token_hint'), tokens.id_token)
  assert.equal(back.query.has('agent_name_hint'), false)
  assert.equal(second.tokens.client_id, 'oaiapp_1')
})

test('sign-in refuses bad identity, missing permission, denial', async () => {
  await fails(signIn(browser({ claims: { nonce: 'other' } })), 'auth', /verified/)
  await fails(signIn(browser({ claims: { aud: 'someone-else' } })), 'auth', /verified/)
  await fails(signIn(browser({ jwtOptions: { key: other } })), 'auth', /verified/)
  await fails(signIn(browser({ tokens: { scope: 'openid email' } })), 'auth', /did not allow/)
  await fails(signIn(browser({ params: { error: 'access_denied' } })), 'aborted', /did not approve/)
  const stop = new AbortController()
  await fails(signIn({ open: async () => { setTimeout(() => stop.abort(), 5) } }, { signal: stop.signal }), 'aborted')
})

test('id token checks', async () => {
  const check = (claims, o) => checkIdToken(jwt(claims, o), { clientId: 'oaiapp_1' })
  assert.equal((await check({})).sub, 'user-1')
  assert.equal((await check({ aud: ['oaiapp_1'] })).sub, 'user-1')
  await fails(check({ exp: Date.now() / 1000 - 3600 }), 'auth')
  await fails(check({ iss: 'https://evil.test' }), 'auth')
  await fails(check({ aud: ['oaiapp_1', 'x'] }), 'auth')
  await fails(check({ sub: undefined }), 'auth')
  await fails(check({}, { header: { alg: 'none', kid: 'k1' } }), 'auth')
  await fails(check({}, { header: { alg: 'RS256', kid: 'unknown' } }), 'auth')
  await fails(checkIdToken('junk', { clientId: 'oaiapp_1' }), 'auth')
})

const creds = (over = {}, onTokens) => ({ onTokens, tokens: { access_token: 'access-0', refresh_token: `refresh-${Math.random()}`, expires_at: Date.now() + 3.6e6, scope: PLAN, client_id: 'oaiapp_1', host_id: 'h', sub: 'user-1', ...over } })
const sse = (...list) => list.map((e) => `event: ${e.type}\r\ndata: ${JSON.stringify(e)}\r\n\r\n`).join('')
const DONE = sse({ type: 'response.output_text.delta', delta: 'Mist ' }, { type: 'response.output_text.delta', delta: 'rises.' }, { type: 'response.completed', response: { status: 'completed' } })
const ask = (c, more) => chatgpt.direct(c, { model: 'gpt-6.2-sol', system: 'S', user: 'U', ...more })

test('verify lists the models meant to be shown, in order', async () => {
  routes['GET /v1/models'] = { models: [{ slug: 'b', display_name: 'B', visibility: 'list' }, { slug: 'x', visibility: 'hide' }, { slug: 'a', visibility: 'list' }] }
  assert.deepEqual(await chatgpt.verify(creds()), { directModels: [{ id: 'b', name: 'B' }, { id: 'a', name: 'A' }], paintModels: [] })
})

test('writing streams, and only response.completed counts', async () => {
  const at = 'POST /v1/responses'
  routes[at] = DONE
  assert.equal(await ask(creds()), 'Mist rises.')
  assert.deepEqual(JSON.parse(seen[0].raw), { model: 'gpt-6.2-sol', instructions: 'S', input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'U' }] }], store: false, stream: true })
  routes[at] = sse({ type: 'response.output_text.delta', delta: 'Mist' })
  await fails(ask(creds()), 'network')
  routes[at] = sse({ type: 'response.incomplete', response: {} })
  await fails(ask(creds()), 'failed')
  routes[at] = sse({ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'x' } } })
  await fails(ask(creds()), 'quota', /usage limit/)
  seen = []
  routes[at] = [429, { error: { code: 'subscription_sharing_usage_limit_exceeded' } }]
  await fails(ask(creds()), 'quota', /usage limit/)
  assert.equal(seen.length, 1)
  routes[at] = [403, { error: { code: 'subscription_sharing_user_not_eligible' } }]
  await fails(ask(creds()), 'unsupported')
  routes[at] = [403, { detail: 'region' }]
  await fails(ask(creds()), 'auth', /region/)
})

test('an expired token is renewed once, however many requests wait for it', async () => {
  const saved = []
  const c = creds({ expires_at: 0 }, (t) => { saved.push({ ...t }) })
  const stale = { ...c, tokens: { ...c.tokens } }
  routes['POST /auth/oauth/token'] = async () => { await new Promise((r) => setTimeout(r, 20)); return { access_token: 'access-new', refresh_token: 'refresh-new', expires_in: 3600, scope: PLAN } }
  routes['POST /v1/responses'] = DONE
  await Promise.all([ask(c), ask(c), ask(stale)])
  await ask(stale)
  assert.equal(of('/auth/oauth/token').length, 1)
  assert.equal(of('/auth/oauth/token')[0].form.get('grant_type'), 'refresh_token')
  assert.equal(of('/auth/oauth/token')[0].form.get('client_id'), 'oaiapp_1')
  assert.equal(saved.length, 1)
  assert.equal(saved[0].refresh_token, 'refresh-new')
  assert.equal(saved[0].host_id, 'h')
  assert.ok(of('/v1/responses').every((s) => s.headers.authorization === 'Bearer access-new'))
})

test('stopping does not lose a renewed token', async () => {
  const saved = [], stop = new AbortController()
  routes['POST /auth/oauth/token'] = async () => { stop.abort(); await new Promise((r) => setTimeout(r, 20)); return { access_token: 'access-n', refresh_token: 'refresh-n', expires_in: 3600 } }
  await fails(ask(creds({ expires_at: 0 }, (t) => saved.push(t)), { signal: stop.signal }), 'aborted')
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(saved[0].refresh_token, 'refresh-n')
  assert.equal(saved[0].scope, PLAN)
})

test('a refused token is renewed once; a dead sign-in says so', async () => {
  routes['POST /v1/responses'] = (c) => (c.headers.authorization === 'Bearer access-2' ? DONE : [401, { detail: 'nope' }])
  routes['POST /auth/oauth/token'] = { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600, scope: PLAN }
  assert.equal(await ask(creds()), 'Mist rises.')
  routes['POST /auth/oauth/token'] = [400, { error: 'invalid_grant' }]
  await fails(ask(creds()), 'auth', /Sign in with ChatGPT again/)
  routes['POST /auth/oauth/token'] = [503, 'x']
  await fails(ask(creds({ expires_at: 0 })), 'failed', /few minutes/)
})

test('sign out revokes the refresh token', async () => {
  routes['POST /auth/oauth/revoke'] = ''
  assert.equal(await chatgpt.signOut(creds({ refresh_token: 'refresh-z' })), true)
  assert.equal(seen[0].form.get('token'), 'refresh-z')
  assert.equal(seen[0].form.get('token_type_hint'), 'refresh_token')
})
