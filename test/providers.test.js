import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { providers, ProviderError } from '../src/providers/index.js'
import { endpoints, trusted } from '../src/providers/endpoints.js'
import { fitSize, nearestAspect } from '../src/providers/sizes.js'
import { rank } from '../src/providers/models.js'
import { redact, tidy } from '../src/providers/errors.js'
import { cleanBaseUrl } from '../src/providers/custom.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const B64 = PNG.toString('base64')
const KEY = 'sk-test-SECRET1234567890'
const SCREENS = [[3840, 2160], [3440, 1440], [2560, 1600], [1080, 1920]]

let seen = [], routes = {}
const server = createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const raw = Buffer.concat(chunks).toString('latin1')
  const path = req.url.split('?')[0]
  const call = { method: req.method, url: req.url, path, headers: req.headers, body: !raw ? undefined : /^multipart/.test(req.headers['content-type']) ? raw : JSON.parse(raw) }
  seen.push(call)
  let answer = routes[`${req.method} ${path}`]
  if (typeof answer === 'function') answer = await answer(call, seen.filter((s) => s.path === path).length)
  if (answer === undefined) answer = [404, { error: { message: 'no route' } }]
  if (answer === 'drop') return req.socket.destroy()
  if (answer === 'hang') return
  const [status, body, headers] = Array.isArray(answer) ? answer : [200, answer]
  res.writeHead(status, { 'content-type': Buffer.isBuffer(body) ? 'image/png' : 'application/json', ...headers }).end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
for (const id of ['openai', 'claude', 'gemini', 'openrouter', 'xai', 'bfl', 'fal', 'falPlatform']) endpoints[id] = `${base}/${id}`
after(() => { server.closeAllConnections(); server.close() })
beforeEach(() => { seen = []; routes = {} })

const get = (id) => providers.find((p) => p.id === id)
const paint = (id, more = {}) => get(id).paint({ key: KEY, baseUrl: `${base}/custom` }, { model: 'm', prompt: 'a quiet lake', width: 3840, height: 2160, pollEvery: 1, ...more })
const calls = (path) => seen.filter((s) => s.path === path)
async function fails(promise, code, pattern) {
  const e = await promise.then(() => assert.fail('should have failed'), (x) => x)
  assert.ok(e instanceof ProviderError, String(e.stack))
  assert.equal(e.code, code, e.message)
  if (pattern) assert.match(e.message, pattern)
  assert.ok(!e.message.includes(KEY) && !e.message.includes('SECRET'), 'leaks the key')
  assert.doesNotMatch(e.message, /[\u2013\u2014]/)
  return e
}

test('registry follows the contract', () => {
  assert.deepEqual(providers.map((p) => p.id).sort(), ['bfl', 'chatgpt', 'claude', 'custom', 'fal', 'gemini', 'local', 'openai', 'openrouter', 'xai'])
  for (const p of providers) {
    assert.ok(p.name && p.tagline && ['key', 'oauth', 'endpoint', 'local'].includes(p.auth))
    assert.equal(typeof p.verify, 'function')
    assert.equal(typeof p.direct === 'function', p.can.direct, p.id)
    assert.equal(typeof p.paint === 'function', p.can.paint, p.id)
    assert.doesNotMatch(p.tagline + p.name + (p.keyHint ?? ''), /[\u2013\u2014]/)
  }
})

test('sizes fill the limits and keep the shape', () => {
  for (const [w, h] of SCREENS) {
    for (const limits of [{ multiple: 16, maxEdge: 3840, maxRatio: 3, maxPixels: 8294400 }, { multiple: 16, maxPixels: 4e6 }, { multiple: 64, maxPixels: 1.6e6 }]) {
      const s = fitSize(w, h, limits)
      assert.equal(s.width % limits.multiple + s.height % limits.multiple, 0)
      assert.ok(s.width * s.height <= limits.maxPixels && Math.max(s.width, s.height) <= (limits.maxEdge ?? Infinity))
      assert.ok(Math.abs(Math.log(s.width / s.height / (w / h))) < 0.05, `${w}x${h} gave ${s.width}x${s.height}`)
      assert.ok(s.width * s.height > limits.maxPixels * 0.7, `${w}x${h} gave ${s.width}x${s.height}`)
    }
  }
  const wide = fitSize(5120, 1440, { multiple: 16, maxEdge: 3840, maxRatio: 3, maxPixels: 8294400 })
  assert.ok(wide.width / wide.height <= 3)
  assert.equal(nearestAspect(2560, 1600, ['16:9', '3:2', '4:3']), '3:2')
})

test('ranking puts the newest version first', () => {
  assert.deepEqual(rank(['gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.10-sol', 'gpt-6-luna'], [/-sol$/]), ['gpt-6.10-sol', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-luna'])
})

test('redaction and trusted hosts', () => {
  assert.doesNotMatch(redact(`bad ${KEY} and Bearer abcdefghijklmnop AIzaSyABCDEFGHIJK`, [KEY]), /SECRET|abcdefgh|AIza/)
  assert.equal(tidy('it broke \u2014 badly'), 'it broke, badly.')
  assert.ok(trusted('https://delivery.eu.bfl.ai/x', 'https://api.bfl.ai/v1', 'bfl.ai'))
  for (const u of ['http://api.bfl.ai/x', 'https://bfl.ai.evil.com/x', 'https://evilbfl.ai/', 'https://a:b@api.bfl.ai/', undefined]) assert.ok(!trusted(u, 'https://api.bfl.ai/v1', 'bfl.ai'))
})

// ---- OpenAI ----

test('openai: lists and orders models', async () => {
  routes['GET /openai/models'] = { data: ['gpt-image-2', 'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'gpt-6-sol', 'gpt-6.2-sol', 'gpt-6-luna', 'gpt-realtime', 'text-embedding-3', 'gpt-image-2-2026-04-21'].map((id) => ({ id })) }
  const r = await get('openai').verify({ key: KEY }, {})
  assert.deepEqual(r.paintModels.map((m) => m.id), ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2'])
  assert.deepEqual(r.directModels.map((m) => m.id), ['gpt-6.2-sol', 'gpt-6-sol', 'gpt-6-luna'])
  assert.equal(seen[0].headers.authorization, `Bearer ${KEY}`)
})

test('openai: size per screen', async () => {
  routes['POST /openai/images/generations'] = { data: [{ b64_json: B64 }] }
  const want = ['3840x2160', '3824x1600', /^36\d\dx22\d\d$/, '2160x3840']
  for (const [i, [width, height]] of SCREENS.entries()) {
    const out = await paint('openai', { width, height })
    assert.equal(out.mime, 'image/png')
    assert.deepEqual(out.data, PNG)
    const { size, ...rest } = seen.at(-1).body
    typeof want[i] === 'string' ? assert.equal(size, want[i]) : assert.match(size, want[i])
    assert.deepEqual(rest, { model: 'm', prompt: 'a quiet lake', quality: 'high', output_format: 'png' })
  }
})

test('openai: a rejected size is tried once more, smaller', async () => {
  routes['POST /openai/images/generations'] = (c, n) => (n === 1 ? [400, { error: { message: 'Invalid size', param: 'size', code: 'invalid_value' } }] : { data: [{ b64_json: B64 }] })
  await paint('openai')
  assert.equal(seen[1].body.size, '2560x1440')
  seen = []
  routes['POST /openai/images/generations'] = [400, { error: { message: 'Invalid size', param: 'size' } }]
  await fails(paint('openai'), 'failed', /Invalid size/)
  assert.equal(seen.length, 2)
})

test('openai: errors', async () => {
  const at = 'POST /openai/images/generations'
  const cases = [
    [403, { message: 'Your organization must be verified to use the model `gpt-image-2`.' }, 'auth', /Verify Organization/],
    [403, { message: 'Nope', code: 'organization_verification_required' }, 'auth', /Verify Organization/],
    [401, { message: `Incorrect API key provided: ${KEY}`, code: 'invalid_api_key' }, 'auth', /did not accept this key/],
    [400, { message: 'rejected by the safety system', code: 'moderation_blocked' }, 'blocked', /content rules/],
    [429, { message: 'You exceeded your current quota', code: 'insufficient_quota' }, 'quota', /Add credit/],
    [400, { message: 'Billing hard limit has been reached', code: 'billing_hard_limit_reached' }, 'quota', /Add credit/],
    [404, { message: 'model not found' }, 'unsupported', /another model/],
    [500, { message: 'oops' }, 'failed', /trouble/],
    [400, { message: `Bad thing near ${KEY}` }, 'failed', /hidden/],
  ]
  for (const [status, error, code, pattern] of cases) {
    seen = []
    routes[at] = [status, { error }]
    await fails(paint('openai'), code, pattern)
    assert.equal(seen.length, 1, `${status} must not be repeated: it could be charged twice`)
  }
})

test('a paid request is repeated only when it was refused', async () => {
  const at = 'POST /openai/images/generations'
  routes[at] = (c, n) => (n === 1 ? [429, { error: { message: 'slow down' } }] : { data: [{ b64_json: B64 }] })
  await paint('openai')
  assert.equal(seen.length, 2)
  seen = []
  routes[at] = 'drop'
  await fails(paint('openai'), 'network', /internet connection/)
  assert.equal(seen.length, 1)
})

test('reads are repeated after server errors', async () => {
  routes['GET /openai/models'] = (c, n) => (n === 1 ? [503, 'busy'] : { data: [] })
  await get('openai').verify({ key: KEY })
  assert.equal(seen.length, 2)
})

test('stop works during a request', async () => {
  const stop = new AbortController()
  routes['POST /openai/images/generations'] = () => { setTimeout(() => stop.abort(), 5); return 'hang' }
  await fails(paint('openai', { signal: stop.signal }), 'aborted')
  await fails(paint('openai', { signal: stop.signal }), 'aborted')
  assert.equal(seen.length, 1)
})

test('webp is refused, jpeg is recognised', async () => {
  const at = 'POST /openai/images/generations'
  routes[at] = { data: [{ b64_json: Buffer.from('RIFF0000WEBPVP8 ').toString('base64') }] }
  await fails(paint('openai'), 'unsupported')
  routes[at] = { data: [{ b64_json: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]).toString('base64') }] }
  assert.equal((await paint('openai')).mime, 'image/jpeg')
})

test('openai: writes through the Responses API', async () => {
  const at = 'POST /openai/responses'
  routes[at] = { status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: 'A lake.' }] }] }
  const ask = () => get('openai').direct({ key: KEY }, { model: 'gpt-6.2-sol', system: 'S', user: 'U' })
  assert.equal(await ask(), 'A lake.')
  assert.deepEqual(seen[0].body, { model: 'gpt-6.2-sol', instructions: 'S', input: 'U', store: false, reasoning: { effort: 'low' } })
  routes[at] = { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }
  await fails(ask(), 'blocked')
  routes[at] = { status: 'incomplete', output: [] }
  await fails(ask(), 'failed')
  routes[at] = (c) => (c.body.reasoning ? [400, { error: { message: 'Unsupported', param: 'reasoning.effort' } }] : { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }] })
  assert.equal(await ask(), 'ok')
})

// ---- Claude ----

test('claude: verify, request shape, refusal and errors', async () => {
  const claude = get('claude'), creds = { key: KEY }
  routes['GET /claude/v1/models'] = { data: ['claude-haiku-5-5', 'claude-opus-5-6', 'claude-opus-4-8', 'claude-sonnet-5-6'].map((id) => ({ id, display_name: id.toUpperCase(), type: 'model' })), has_more: false }
  const v = await claude.verify(creds)
  assert.deepEqual(v.directModels.map((m) => m.id), ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'])
  assert.deepEqual(v.paintModels, [])
  assert.equal(seen[0].headers.authorization, `Bearer ${KEY}`)

  const at = 'POST /claude/v1/messages'
  const ask = (model = 'claude-opus-5-6') => claude.direct(creds, { model, system: 'S', user: 'U' })
  routes[at] = { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Dawn.' }] }
  assert.equal(await ask(), 'Dawn.')
  const sent = calls('/claude/v1/messages')[0]
  assert.equal(sent.headers['anthropic-beta'], 'server-side-fallback-2026-07-01')
  assert.deepEqual(sent.body, { model: 'claude-opus-5-6', max_tokens: 16000, system: 'S', messages: [{ role: 'user', content: 'U' }], thinking: { type: 'adaptive' }, output_config: { effort: 'low' }, fallbacks: 'default' })
  await ask('claude-haiku-5-5')
  assert.equal(seen.at(-1).body.fallbacks, undefined)

  routes[at] = { stop_reason: 'refusal', content: [] }
  await fails(ask(), 'blocked')
  routes[at] = [401, { type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${KEY}` } }]
  await fails(ask(), 'auth', /did not accept/)
  routes[at] = [400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }]
  await fails(ask(), 'quota', /Add credit/)
  await fails(claude.verify({ key: 'bad\nkey' }), 'auth', /characters/)
  await fails(claude.direct(creds, { model: 'm', system: '', user: 'u', signal: AbortSignal.abort() }), 'aborted')
})

// ---- Gemini ----

test('gemini: models, request shapes and thought parts', async () => {
  routes['GET /gemini/models'] = { models: ['gemini-3-pro-image', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-4-argon', 'gemini-embedding-2', 'veo-4'].map((n) => ({ name: `models/${n}`, displayName: n })) }
  const v = await get('gemini').verify({ key: KEY })
  assert.deepEqual(v.paintModels.map((m) => m.id), ['gemini-3-pro-image', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image'])
  assert.deepEqual(v.directModels.map((m) => m.id), ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-4-argon'])

  const at = 'POST /gemini/models/gemini-3-pro-image:generateContent'
  const draft = Buffer.from('draft').toString('base64')
  routes[at] = { candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, inlineData: { data: draft } }, { text: 'Here' }, { inlineData: { mimeType: 'image/png', data: B64 } }] } }] }
  const want = ['16:9', '21:9', '3:2', '9:16']
  for (const [i, [width, height]] of SCREENS.entries()) {
    assert.deepEqual((await paint('gemini', { model: 'gemini-3-pro-image', width, height })).data, PNG)
    assert.deepEqual(seen.at(-1).body.generationConfig.responseFormat.image, { aspectRatio: want[i], imageSize: '4K' })
  }
  routes['POST /gemini/interactions'] = { steps: [{ type: 'thought', content: [{ type: 'image', data: draft }] }, { type: 'model_output', content: [{ type: 'text', text: 'x' }, { type: 'image', data: B64 }] }] }
  await paint('gemini', { model: 'gemini-nano-banana-2.1' })
  assert.deepEqual(seen.at(-1).body, { model: 'gemini-nano-banana-2.1', input: 'a quiet lake', store: false, response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: '16:9', image_size: '4K' } })
  for (const s of seen) { assert.equal(s.headers['x-goog-api-key'], KEY); assert.ok(!s.url.includes(KEY)) }

  for (const blocked of [{ promptFeedback: { blockReason: 'SAFETY' } }, { candidates: [{ finishReason: 'IMAGE_SAFETY' }] }]) {
    routes[at] = blocked
    await fails(paint('gemini', { model: 'gemini-3-pro-image' }), 'blocked')
  }
  routes[at] = [400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } }]
  await fails(paint('gemini', { model: 'gemini-3-pro-image' }), 'auth')
})

// ---- OpenRouter ----

test('openrouter: checks the key, prefers photoreal models, respects abilities', async () => {
  const cap = (extra) => ({ resolution: { type: 'enum', values: ['1K', '2K', '4K'] }, ...extra })
  routes['GET /openrouter/key'] = { data: {} }
  routes['GET /openrouter/images/models'] = { data: [
    { id: 'recraft/v4-vector', name: 'V' }, { id: 'other/model', name: 'O', supported_parameters: {} },
    { id: 'google/gemini-3-pro-image', name: 'G', supported_parameters: cap({ aspect_ratio: { type: 'enum', values: ['1:1', '16:9'] } }) },
    { id: 'openai/gpt-image-2.6-sunburst', name: 'S', supported_parameters: cap({ output_format: { type: 'enum', values: ['webp', 'jpeg'] } }) },
  ] }
  routes['GET /openrouter/models'] = { data: [{ id: 'z/z' }, { id: 'anthropic/claude-opus-5.6', name: 'Claude' }, { id: 'anthropic/claude-opus-5.5' }, { id: 'g/img', architecture: { output_modalities: ['image', 'text'] } }] }
  const v = await get('openrouter').verify({ key: KEY })
  assert.deepEqual(v.paintModels.map((m) => m.id), ['openai/gpt-image-2.6-sunburst', 'google/gemini-3-pro-image', 'other/model'])
  assert.deepEqual(v.directModels.map((m) => m.id), ['anthropic/claude-opus-5.6', 'anthropic/claude-opus-5.5', 'z/z'])

  routes['POST /openrouter/images'] = { data: [{ b64_json: B64, media_type: 'image/png' }] }
  await paint('openrouter', { model: 'openai/gpt-image-2.6-sunburst', width: 3440, height: 1440 })
  assert.deepEqual(seen.at(-1).body, { model: 'openai/gpt-image-2.6-sunburst', prompt: 'a quiet lake', aspect_ratio: '21:9', resolution: '4K', output_format: 'jpeg' })
  await paint('openrouter', { model: 'google/gemini-3-pro-image', width: 3440, height: 1440 })
  assert.equal(seen.at(-1).body.aspect_ratio, '16:9')
  await paint('openrouter', { model: 'other/model' })
  assert.deepEqual(Object.keys(seen.at(-1).body), ['model', 'prompt', 'aspect_ratio'])

  routes['POST /openrouter/images'] = [402, { error: { code: 402, message: 'Insufficient credits' } }]
  await fails(paint('openrouter', { model: 'other/model' }), 'quota')
  routes['GET /openrouter/key'] = [401, { error: { code: 401, message: 'No auth' } }]
  await fails(get('openrouter').verify({ key: KEY }), 'auth')
  routes['POST /openrouter/chat/completions'] = { choices: [{ message: { content: ' Fog. ' } }] }
  assert.equal(await get('openrouter').direct({ key: KEY }, { model: 'z/z', system: 'S', user: 'U' }), 'Fog.')
  assert.deepEqual(seen.at(-1).body.messages, [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }])
})

// ---- xAI ----

test('xai: models, request shape, errors', async () => {
  routes['GET /xai/image-generation-models'] = { models: [{ id: 'grok-imagine-image' }, { id: 'grok-imagine-image-2.0' }, { id: 'grok-imagine-image-2.0-low' }] }
  routes['GET /xai/language-models'] = { models: [{ id: 'grok-4.5' }, { id: 'grok-4.7' }] }
  const v = await get('xai').verify({ key: KEY })
  assert.deepEqual(v.paintModels.map((m) => m.id), ['grok-imagine-image-2.0', 'grok-imagine-image'])
  assert.deepEqual(v.directModels.map((m) => m.id), ['grok-4.7', 'grok-4.5'])
  const at = 'POST /xai/images/generations'
  routes[at] = { data: [{ b64_json: B64 }] }
  for (const [i, want] of ['16:9', '21:9', '3:2', '9:16'].entries()) {
    await paint('xai', { model: 'grok-imagine-image-2.0', width: SCREENS[i][0], height: SCREENS[i][1] })
    assert.deepEqual(seen.at(-1).body, { model: 'grok-imagine-image-2.0', prompt: 'a quiet lake', n: 1, aspect_ratio: want, resolution: '2k', response_format: 'b64_json', quality: 'medium' })
  }
  routes[at] = [400, { code: 'invalid', error: `Incorrect API key provided: ${KEY}` }]
  await fails(paint('xai'), 'auth')
  routes[at] = { data: [{ respect_moderation: false }] }
  await fails(paint('xai'), 'blocked')
})

// ---- BFL ----

test('bfl: submit, poll, download without the key', async () => {
  routes['GET /bfl/credits'] = { credits: 12 }
  assert.equal((await get('bfl').verify({ key: KEY })).paintModels[0].id, 'flux-3.1-image')
  const submit = { id: '1', polling_url: `${base}/bfl/get_result?id=1` }
  routes['POST /bfl/flux-2-max'] = routes['POST /bfl/flux-3.1-image'] = submit
  routes['GET /bfl/get_result'] = (c, n) => (n % 2 ? { status: 'Pending' } : { status: 'Ready', result: { sample: `${base}/bfl/sample.png?sig=1` } })
  routes['GET /bfl/sample.png'] = PNG
  for (const [width, height] of SCREENS) {
    assert.deepEqual((await paint('bfl', { model: 'flux-2-max', width, height })).data, PNG)
    const b = calls('/bfl/flux-2-max').at(-1).body
    assert.ok(b.width * b.height <= 4e6 && b.width % 16 === 0 && b.height % 16 === 0)
    assert.equal(b.output_format, 'png')
  }
  await paint('bfl', { model: 'flux-3.1-image' })
  assert.deepEqual(calls('/bfl/flux-3.1-image')[0].body, { prompt: 'a quiet lake', width: 3840, height: 2160, output_format: 'png' })
  assert.equal(calls('/bfl/get_result')[0].headers['x-key'], KEY)
  assert.equal(calls('/bfl/sample.png')[0].headers['x-key'], undefined)

  routes['GET /bfl/get_result'] = { status: 'Content Moderated' }
  await fails(paint('bfl', { model: 'flux-2-max' }), 'blocked')
  routes['GET /bfl/get_result'] = { status: 'Error', details: 'boom' }
  await fails(paint('bfl', { model: 'flux-2-max' }), 'failed', /boom/)
  routes['POST /bfl/flux-2-max'] = { id: '1', polling_url: 'https://evil.example/x' }
  await fails(paint('bfl', { model: 'flux-2-max' }), 'failed', /unexpected address/)
  routes['POST /bfl/flux-2-max'] = [402, { detail: 'Insufficient credits' }]
  await fails(paint('bfl', { model: 'flux-2-max' }), 'quota')
  routes['GET /bfl/credits'] = [403, { detail: 'Not authenticated' }]
  await fails(get('bfl').verify({ key: KEY }), 'auth', /did not accept/)
})

// ---- fal ----

test('fal: queue, download, errors, cancel', async () => {
  routes['GET /falPlatform/models/pricing'] = { prices: [] }
  assert.equal((await get('fal').verify({ key: KEY })).paintModels[0].id, 'fal-ai/flux-3.1-image')
  assert.equal(seen[0].headers.authorization, `Key ${KEY}`)
  const job = { request_id: '1', status_url: `${base}/fal/r/1/status`, response_url: `${base}/fal/r/1`, cancel_url: `${base}/fal/r/1/cancel` }
  routes['POST /fal/fal-ai/flux-2-max'] = routes['POST /fal/fal-ai/flux-3.1-image'] = job
  routes['GET /fal/r/1/status'] = (c, n) => (n % 2 ? [202, { status: 'IN_QUEUE', queue_position: 2 }] : { status: 'COMPLETED' })
  routes['GET /fal/r/1'] = { images: [{ url: `${base}/fal/file.png` }] }
  routes['GET /fal/file.png'] = PNG
  const said = []
  await paint('fal', { model: 'fal-ai/flux-3.1-image', width: 2560, height: 1600, onStatus: (s) => said.push(s) })
  assert.deepEqual(calls('/fal/fal-ai/flux-3.1-image')[0].body, { prompt: 'a quiet lake', aspect_ratio: '3:2', resolution: '4k', output_format: 'png' })
  assert.ok(said.some((s) => /2 ahead/.test(s)))
  assert.equal(calls('/fal/file.png')[0].headers.authorization, undefined)
  for (const [width, height] of SCREENS) {
    await paint('fal', { model: 'fal-ai/flux-2-max', width, height })
    const { image_size: s } = calls('/fal/fal-ai/flux-2-max').at(-1).body
    assert.ok(s.width * s.height <= 4e6)
  }
  routes['GET /fal/r/1/status'] = { status: 'COMPLETED', error: 'flagged', error_type: 'content_policy_violation' }
  await fails(paint('fal', { model: 'fal-ai/flux-2-max' }), 'blocked')

  const stop = new AbortController()
  routes['GET /fal/r/1/status'] = () => { setTimeout(() => stop.abort(), 5); return { status: 'IN_PROGRESS' } }
  routes['PUT /fal/r/1/cancel'] = {}
  await fails(paint('fal', { model: 'fal-ai/flux-2-max', signal: stop.signal, pollEvery: 20 }), 'aborted')
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(calls('/fal/r/1/cancel').length, 1)

  routes['POST /fal/fal-ai/flux-2-max'] = { ...job, status_url: 'https://fal.run.evil.com/x' }
  await fails(paint('fal', { model: 'fal-ai/flux-2-max' }), 'failed', /unexpected address/)
  routes['POST /fal/fal-ai/flux-2-max'] = [403, { detail: 'User is locked. Reason: Exhausted balance.' }]
  await fails(paint('fal', { model: 'fal-ai/flux-2-max' }), 'quota')
})

// ---- custom ----

test('custom: addresses', () => {
  const ok = { 'localhost:1234': 'http://localhost:1234/v1', 'http://192.168.1.5:8080/v1/': 'http://192.168.1.5:8080/v1', 'example.com': 'https://example.com/v1', 'https://x.com/api/v3/images/generations': 'https://x.com/api/v3', 'http://[::1]:80/v1': 'http://[::1]/v1', 'http://nas.local': 'http://nas.local/v1' }
  for (const [given, want] of Object.entries(ok)) assert.equal(cleanBaseUrl(given), want)
  for (const bad of ['', 'http://example.com', 'http://8.8.8.8/v1', 'ftp://localhost', 'https://a:b@x.com', 'http://172.32.0.1', 'http://10.evil.com', 'http://fd00.com']) assert.throws(() => cleanBaseUrl(bad), ProviderError, bad)
})

test('custom: works like sd-server, and tolerates strict servers', async () => {
  const custom = get('custom'), creds = { baseUrl: `${base}/custom` }
  routes['GET /custom/models'] = { data: [{ id: 'sd-cpp-local' }] }
  const v = await custom.verify(creds)
  assert.deepEqual([v.directModels[0].id, v.paintModels[0].id], ['sd-cpp-local', 'sd-cpp-local'])
  assert.equal(seen[0].headers.authorization, undefined)
  for (const none of [{ data: [] }, [404, 'nope']]) { routes['GET /custom/models'] = none; assert.equal((await custom.verify(creds)).paintModels[0].id, 'default') }
  routes['GET /custom/models'] = '<html>'
  await fails(custom.verify(creds), 'unsupported')
  routes['GET /custom/models'] = [401, { error: 'x' }]
  await fails(custom.verify(creds), 'auth', /asks for a key/)

  const at = 'POST /custom/images/generations'
  routes[at] = { data: [{ b64_json: B64 }] }
  for (const [width, height] of SCREENS) {
    await paint('custom', { model: 'default', width, height })
    const [w, h] = seen.at(-1).body.size.split('x').map(Number)
    assert.ok(w * h <= 1.6e6 && w % 64 === 0 && h % 64 === 0)
    assert.equal('model' in seen.at(-1).body, false)
  }
  seen = []
  routes[at] = (c) => {
    if (c.body.response_format) return [400, { error: { message: "Unknown parameter: 'response_format'", param: 'response_format' } }]
    if (c.body.size !== '1536x1024') return [400, { error: 'size must be one of 1024x1024' }]
    return { data: [{ url: '/custom/out.png' }] }
  }
  routes['GET /custom/out.png'] = [404, 'x']
  routes['GET /out.png'] = PNG
  await fails(paint('custom'), 'unsupported')
  routes['GET /custom/out.png'] = PNG
  assert.deepEqual((await paint('custom')).data, PNG)
  assert.equal(calls('/custom/out.png').at(-1).headers.authorization, undefined)
  routes[at] = [404, 'no']
  await fails(paint('custom'), 'unsupported', /cannot make pictures/)
  routes[at] = [500, { error: 'server_error', message: 'out of memory' }]
  await fails(paint('custom'), 'failed')
  await fails(custom.verify({ baseUrl: 'http://127.0.0.1:9' }), 'network', /server is running/)
  routes['POST /custom/chat/completions'] = { choices: [{ message: { content: '<think>hm</think>Snow.' } }] }
  assert.equal(await custom.direct(creds, { model: 'default', system: 'S', user: 'U' }), 'Snow.')
})

// ---- edits ----

const source = { data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]), mime: 'image/jpeg' }
const S64 = source.data.toString('base64'), SURL = `data:image/jpeg;base64,${S64}`

test('every painter sends the picture along with an edit', async () => {
  const said = []
  const change = (id, more) => paint(id, { source, prompt: 'add snow', onStatus: (t) => said.push(t), ...more })
  const image = { data: [{ b64_json: B64 }] }

  routes['POST /openai/images/edits'] = image
  assert.deepEqual((await change('openai')).data, PNG)
  assert.deepEqual(seen.at(-1).body, { model: 'm', prompt: 'add snow', images: [{ image_url: SURL }], size: '3840x2160', quality: 'high', output_format: 'png' })

  routes['POST /gemini/models/gemini-3-pro-image:generateContent'] = { candidates: [{ content: { parts: [{ inlineData: { data: B64 } }] } }] }
  await change('gemini', { model: 'gemini-3-pro-image' })
  assert.deepEqual(seen.at(-1).body.contents[0].parts, [{ text: 'add snow' }, { inlineData: { mimeType: 'image/jpeg', data: S64 } }])
  routes['POST /gemini/interactions'] = { steps: [{ type: 'model_output', content: [{ type: 'image', data: B64 }] }] }
  await change('gemini', { model: 'gemini-nano-banana-2.1' })
  assert.deepEqual(seen.at(-1).body.input, [{ type: 'text', text: 'add snow' }, { type: 'image', mime_type: 'image/jpeg', data: S64 }])

  routes['POST /xai/images/edits'] = image
  await change('xai', { model: 'grok-imagine-image-2.0' })
  assert.deepEqual(seen.at(-1).body.image, { type: 'image_url', url: SURL })
  assert.equal(seen.at(-1).body.quality, undefined)

  routes['GET /openrouter/images/models'] = { data: [{ id: 'can/edit', supported_parameters: { input_references: { type: 'range', min: 0, max: 4 } } }, { id: 'can/not', supported_parameters: {} }] }
  routes['POST /openrouter/images'] = image
  routes['GET /openrouter/key'] = {}
  routes['GET /openrouter/models'] = { data: [] }
  await get('openrouter').verify({ key: KEY })
  await change('openrouter', { model: 'can/edit' })
  assert.deepEqual(seen.at(-1).body.input_references, [{ type: 'image_url', image_url: { url: SURL } }])
  seen = []
  await fails(change('openrouter', { model: 'can/not' }), 'unsupported', /Choose another model/)
  assert.equal(seen.length, 0)

  routes['POST /bfl/flux-2-max'] = routes['POST /bfl/flux-3.1-image'] = { polling_url: `${base}/bfl/get_result` }
  routes['GET /bfl/get_result'] = { status: 'Ready', result: { sample: `${base}/bfl/sample.png` } }
  routes['GET /bfl/sample.png'] = PNG
  await change('bfl', { model: 'flux-3.1-image' })
  assert.deepEqual(calls('/bfl/flux-3.1-image')[0].body.images, [S64])
  await change('bfl', { model: 'flux-2-max' })
  assert.equal(calls('/bfl/flux-2-max')[0].body.input_image, S64)

  routes['POST /fal/fal-ai/flux-2-max/edit'] = routes['POST /fal/fal-ai/flux-3.1-image/edit'] = { status_url: `${base}/fal/s`, response_url: `${base}/fal/r` }
  routes['GET /fal/s'] = { status: 'COMPLETED' }
  routes['GET /fal/r'] = { images: [{ url: `data:image/png;base64,${B64}` }] }
  for (const model of ['fal-ai/flux-2-max', 'fal-ai/flux-3.1-image']) {
    await change('fal', { model })
    assert.deepEqual(calls(`/fal/${model}/edit`)[0].body.image_urls, [SURL])
  }
  assert.ok(said.length > 6 && !said.some((t) => /making/.test(t)))
})

test('custom: an edit is a form with the picture as a file', async () => {
  const at = 'POST /custom/images/edits'
  routes[at] = (c, n) => (n === 1 ? [400, { error: { message: 'Unknown parameter: response_format' } }] : { data: [{ b64_json: B64 }] })
  assert.deepEqual((await paint('custom', { source, prompt: 'add snow' })).data, PNG)
  assert.match(seen[0].body, /name="response_format"/)
  assert.doesNotMatch(seen[1].body, /name="response_format"/)
  assert.match(seen[1].headers['content-type'], /^multipart\/form-data; boundary=/)
  for (const part of [/name="prompt"\r\n\r\nadd snow/, /name="image"; filename="picture.jpg"\r\nContent-Type: image\/jpeg/, /name="size"\r\n\r\n\d+x\d+/]) assert.match(seen[1].body, part)
  assert.ok(seen[1].body.includes(source.data.toString('latin1')))
  routes[at] = [404, 'no']
  await fails(paint('custom', { source }), 'unsupported', /cannot change an existing picture/)
})
