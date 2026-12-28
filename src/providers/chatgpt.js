import { createHash, createPublicKey, randomBytes, randomUUID, verify as verifySignature } from 'node:crypto'
import { createServer } from 'node:http'
import { ProviderError, tidy } from './errors.js'
import { endpoints } from './endpoints.js'
import { request, abortable, stopped, MINUTE } from './http.js'
import { niceName } from './models.js'
import { declinedText, needText } from './chat.js'

/*
 * "Sign in with ChatGPT": uses the person's ChatGPT plan, for text only.
 * https://developers.openai.com/siwc/token-sharing-open-source/sign-in
 *
 * tokens = { access_token, refresh_token, id_token, expires_at (ms), scope, client_id, host_id, sub, email }
 */
const name = 'ChatGPT'
const billing = 'chatgpt.com'
const FIRST_CLIENT = 'dynamic_agent_client'
const USE_PLAN = 'chatgpt.tokens.use.direct'
const SCOPE = `openid profile email offline_access resource.invoke ${USE_PLAN}`
const RESOURCE = 'https://api.openai.com/v1'
const CALLBACK = '/auth/callback'
const again = 'Your ChatGPT sign-in has ended. Sign in with ChatGPT again.'
const fail = (code, message) => new ProviderError(code, message)
const token64 = (n = 32) => randomBytes(n).toString('base64url')

// ---- identity token ----

let keyCache
async function signingKey(kid, signal) {
  const find = () => keyCache?.find((k) => k.kid === kid && k.kty === 'RSA' && (!k.use || k.use === 'sig'))
  if (!find()) keyCache = (await request(endpoints.openaiJwks, { name, signal })).keys ?? []
  return find()
}

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))

/** Full check of an ID token: signature, issuer, audience, expiry and, when given, nonce. Returns its claims. */
export async function checkIdToken(jwt, { clientId, nonce, signal, now = Date.now() }) {
  const bad = () => fail('auth', 'The ChatGPT sign-in could not be verified, so it was not used. Try signing in again.')
  const parts = String(jwt ?? '').split('.')
  if (parts.length !== 3) throw bad()
  let header, claims
  try { header = decode(parts[0]); claims = decode(parts[1]) } catch { throw bad() }
  if (header?.alg !== 'RS256' || !claims) throw bad()
  const jwk = await signingKey(header.kid, signal)
  if (!jwk) throw bad()
  let genuine = false
  try { genuine = verifySignature('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url')) } catch {}
  const audience = [].concat(claims.aud ?? [])
  const skew = 60_000
  if (!genuine || claims.iss !== endpoints.openaiIssuer || !audience.includes(clientId)
    || (audience.length > 1 && claims.azp !== clientId) || typeof claims.exp !== 'number' || claims.exp * 1000 + skew < now
    || (typeof claims.nbf === 'number' && claims.nbf * 1000 - skew > now) || (nonce !== undefined && claims.nonce !== nonce)
    || typeof claims.sub !== 'string' || !claims.sub) throw bad()
  return claims
}

// ---- tokens ----

function tokenRequest(form, signal) {
  return request(`${endpoints.openaiAuth}/oauth/token`, {
    name, signal, method: 'POST', form, secrets: [form.code, form.code_verifier, form.refresh_token],
    onError(status, detail) {
      if (/invalid_grant|invalid_refresh_token|token_expired|refresh_token_(expired|invalidated|reused)/.test(`${detail.code} ${detail.text}`)) return new ProviderError('auth', again, { status, detail })
      if (status < 500 && status !== 429) return new ProviderError('auth', `ChatGPT could not complete the sign-in. ${tidy(detail.text) || 'Try signing in again.'}`, { status, detail })
    },
  })
}

function scopesOf(res) {
  if (typeof res.scope === 'string') return res.scope
  try { const c = decode(res.access_token.split('.')[1]); return [].concat(c.scope ?? c.scp ?? []).join(' ') } catch { return '' }
}

function requirePlan(scope) {
  if (!scope.split(/\s+/).includes(USE_PLAN)) throw fail('auth', 'You signed in, but did not allow this app to use your ChatGPT plan. Sign in again and approve it, or connect an OpenAI key instead.')
}

// Refresh tokens work once. Everyone holding the same old token shares one refresh and its result.
const refreshes = new Map()

async function doRefresh(old, onTokens) {
  // Deliberately not tied to the user's Stop: a half-finished refresh would lose the sign-in.
  const res = await tokenRequest({ grant_type: 'refresh_token', client_id: old.client_id, refresh_token: old.refresh_token, resource: RESOURCE })
  if (!res.access_token) throw fail('failed', 'ChatGPT did not renew the sign-in. Try again in a few minutes.')
  const next = {
    ...old, access_token: res.access_token, refresh_token: res.refresh_token || old.refresh_token,
    expires_at: Date.now() + (Number(res.expires_in) || 3600) * 1000, scope: scopesOf(res) || old.scope,
  }
  await onTokens?.(next) // save before anything else can go wrong: the old refresh token is already spent
  if (res.id_token) {
    const claims = await checkIdToken(res.id_token, { clientId: old.client_id }).catch(() => null)
    if (claims && claims.sub !== old.sub) throw fail('auth', again)
    if (claims) { next.id_token = res.id_token; await onTokens?.(next) }
  }
  return next
}

function refresh(tokens, onTokens) {
  const key = tokens.refresh_token
  if (!refreshes.has(key)) {
    const work = doRefresh(tokens, onTokens)
    refreshes.set(key, work)
    work.catch(() => refreshes.delete(key))
  }
  return refreshes.get(key)
}

async function usableTokens(creds, signal, { force } = {}) {
  let tokens = creds.tokens
  if (!tokens?.access_token) throw fail('auth', 'Sign in with ChatGPT first.')
  for (let i = 0; i < 5 && (force || !(tokens.expires_at > Date.now() + 2 * MINUTE)); i++) {
    if (!tokens.refresh_token) throw fail('auth', again)
    tokens = await abortable(refresh(tokens, creds.onTokens), signal)
    force = false
  }
  creds.tokens = tokens
  requirePlan(tokens.scope ?? '')
  return tokens
}

// ---- requests on the person's plan ----

const planMessages = [
  [/usage_limit_exceeded/, 'quota', 'You have reached the usage limit of your ChatGPT plan. Check your usage in ChatGPT settings, or choose another writing model for now.'],
  [/user_not_eligible/, 'unsupported', 'This ChatGPT account cannot share its plan with other apps. A workspace rule may block it. Connect an OpenAI key instead.'],
  [/usage_unavailable|user_unavailable/, 'failed', 'ChatGPT cannot check your plan right now. Try again in a few minutes.'],
  [/unsupported_capability|route_not_supported|chatpass_v2/, 'unsupported', 'ChatGPT does not allow this request on your plan. Choose another ChatGPT model, or connect an OpenAI key.'],
]
const planError = (status, detail) => {
  const hit = planMessages.find(([p]) => p.test(detail.code) || p.test(detail.text))
  if (hit) return new ProviderError(hit[1], hit[2], { status, detail })
  if (status === 401) return new ProviderError('auth', again, { status, detail })
  if (status === 403) return new ProviderError('auth', `ChatGPT did not allow this for your account. ${tidy(detail.text) || 'Connect an OpenAI key instead.'}`, { status, detail })
}

/** Runs a request with a fresh token. If the token is refused, renews it once and repeats. */
async function onPlan(creds, signal, path, extra) {
  const send = (t) => request(`${endpoints.openai}${path}`, { name, billing, signal, onError: planError, secrets: [t.access_token, t.refresh_token], ...extra, headers: { authorization: `Bearer ${t.access_token}` } })
  const tokens = await usableTokens(creds, signal)
  try { return await send(tokens) } catch (e) {
    if (e.status !== 401) throw e
    return send(await usableTokens(creds, signal, { force: true }))
  }
}

async function* events(res) {
  const decoder = new TextDecoder()
  let buffer = ''
  const parse = (block) => {
    const data = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n')
    if (!data || data === '[DONE]') return
    try { return JSON.parse(data) } catch {}
  }
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true })
    for (let m; (m = buffer.match(/\r?\n\r?\n/));) {
      const event = parse(buffer.slice(0, m.index))
      buffer = buffer.slice(m.index + m[0].length)
      if (event) yield event
    }
  }
  const last = parse(buffer)
  if (last) yield last
}

async function readAnswer(res) {
  let text = '', refused = false
  for await (const e of events(res)) {
    if (e.type === 'response.output_text.delta') text += e.delta ?? ''
    else if (e.type === 'response.refusal.delta' || e.type === 'response.refusal.done') refused = true
    else if (e.type === 'response.completed') {
      if (refused) throw fail('blocked', declinedText(name))
      const full = (e.response?.output ?? []).flatMap((o) => o.content ?? []).filter((c) => c.type === 'output_text').map((c) => c.text).join('')
      return needText(full || text, name)
    } else if (e.type === 'response.failed' || e.type === 'error') {
      const err = e.response?.error ?? e.error ?? e
      const detail = { code: String(err.code ?? ''), text: String(err.message ?? ''), param: '' }
      const known = planError(200, detail)
      if (known) throw known
      if (/content_filter|policy|moderation/.test(detail.code)) throw fail('blocked', declinedText(name))
      throw fail('failed', `ChatGPT stopped with a problem. ${tidy(detail.text) || 'Try again.'}`)
    } else if (e.type === 'response.incomplete') {
      if (e.response?.incomplete_details?.reason === 'content_filter') throw fail('blocked', declinedText(name))
      throw fail('failed', 'ChatGPT stopped before it finished writing. Try again.')
    }
  }
  throw fail('network', 'The connection to ChatGPT ended early. Try again.')
}

// ---- sign in ----

const page = (title, text) => `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>${title}</title><body style="font:16px/1.5 system-ui,sans-serif;display:grid;place-content:center;min-height:90vh;text-align:center"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p>`

/** Listens on this computer only, for the one redirect that carries our state value. */
async function listen(state, port) {
  let settle
  const result = new Promise((resolve) => { settle = resolve })
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const reply = (status, title, text) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' }).end(page(title, text))
    if (req.method !== 'GET' || url.pathname !== CALLBACK) return reply(404, 'Nothing here', 'You can close this tab.')
    if (url.searchParams.get('state') !== state) return reply(400, 'This sign-in link is not valid', 'Go back to Background Generator and start again.')
    const ok = url.searchParams.has('code') && !url.searchParams.has('error')
    reply(200, ok ? 'Almost done' : 'Sign-in was not finished', 'You can close this tab and go back to Background Generator.')
    settle(url.searchParams)
  })
  const open = (p) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(p, '127.0.0.1', () => { server.off('error', reject); resolve() }) })
  try { await open(port) } catch (e) {
    if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e
    await open(0) // OpenAI allows any port on 127.0.0.1
  }
  return { result, redirect: `http://127.0.0.1:${server.address().port}${CALLBACK}`, close: () => { server.close(); server.closeAllConnections() } }
}

let remembered // the last registration, so signing out and in again within one run reuses it

/** `previous`: saved tokens, or just { client_id, host_id }, so a returning person keeps the same registration. */
async function signIn({ openExternal, signal, previous = remembered, port = 1455 }) {
  if (signal?.aborted) throw stopped()
  const known = previous?.client_id ? previous : null
  const state = token64(), nonce = token64(), verifier = token64(48)
  const hostId = previous?.host_id ?? `urn:uuid:${randomUUID()}`
  let server
  try { server = await listen(state, port) } catch { throw fail('failed', 'This app could not prepare the sign-in on your computer. Restart it and try again.') }
  let timer
  try {
    const query = new URLSearchParams({
      client_id: known?.client_id ?? FIRST_CLIENT,
      ...(known ? { ...(known.id_token ? { id_token_hint: known.id_token } : {}), ...(known.email ? { login_hint: known.email } : {}) } : { agent_name_hint: 'Background Generator' }),
      ext_agent_host_id: hostId, response_type: 'code', redirect_uri: server.redirect, scope: SCOPE, resource: RESOURCE,
      state, nonce, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    })
    await openExternal(`${endpoints.openaiAuth}/authorize?${query}`)
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(fail('aborted', 'The ChatGPT sign-in was not finished in time. Try again when you are ready.')), 10 * MINUTE) })
    const back = await abortable(Promise.race([server.result, late]), signal)
    if (back.get('error') === 'access_denied') throw fail('aborted', 'You did not approve the ChatGPT sign-in. Try again if you change your mind.')
    if (back.get('error') || !back.get('code')) throw fail('auth', `ChatGPT could not complete the sign-in. ${tidy(back.get('error_description')) || 'Try again.'}`)
    const clientId = back.get('client_id') || known?.client_id
    if (!clientId || clientId === FIRST_CLIENT) throw fail('auth', 'ChatGPT did not finish setting up this app. Try signing in again.')

    const res = await tokenRequest({ grant_type: 'authorization_code', client_id: clientId, code: back.get('code'), code_verifier: verifier, redirect_uri: server.redirect, resource: RESOURCE }, signal)
    const claims = await checkIdToken(res.id_token, { clientId, nonce, signal })
    const scope = scopesOf(res) || back.get('scope') || ''
    requirePlan(scope)
    if (!res.access_token) throw fail('auth', 'ChatGPT could not complete the sign-in. Try again.')
    const tokens = {
      access_token: res.access_token, refresh_token: res.refresh_token, id_token: res.id_token,
      expires_at: Date.now() + (Number(res.expires_in) || 3600) * 1000, scope, client_id: clientId, host_id: hostId, sub: claims.sub, email: claims.email,
    }
    remembered = { client_id: clientId, host_id: hostId, email: claims.email }
    return { tokens, account: claims.email ? { email: claims.email } : {} }
  } finally {
    clearTimeout(timer)
    server.close()
  }
}

export const chatgpt = {
  id: 'chatgpt',
  name,
  tagline: 'Uses the ChatGPT plan you already have to write the scene. Another model makes the picture.',
  auth: 'oauth',
  keyUrl: null,
  keyHint: '',
  can: { direct: true, paint: false },
  signIn,

  /** Tells OpenAI to end this sign-in. Never throws: the app forgets the tokens either way. Returns true if confirmed. */
  async signOut(creds) {
    const t = creds.tokens
    if (!t?.refresh_token) return false
    try {
      await request(`${endpoints.openaiAuth}/oauth/revoke`, { name, method: 'POST', retry: 'safe', timeout: 10_000, form: { token: t.refresh_token, token_type_hint: 'refresh_token', client_id: t.client_id }, read: async () => true })
      return true
    } catch { return false }
  },

  async verify(creds, { signal } = {}) {
    const res = await onPlan(creds, signal, '/models')
    const models = (res.models ?? res.data ?? []).filter((m) => m.visibility === 'list' && m.slug)
    if (!models.length) throw fail('unsupported', 'Your ChatGPT account has no models this app can use. Connect an OpenAI key instead.')
    return { directModels: models.map((m) => ({ id: m.slug, name: m.display_name || niceName(m.slug) })), paintModels: [] }
  },

  direct(creds, { model, system, user, signal }) {
    return onPlan(creds, signal, '/responses', {
      method: 'POST', retry: 'safe', timeout: 5 * MINUTE, read: readAnswer,
      json: { model, instructions: system, input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: user }] }], store: false, stream: true },
    })
  },
}
