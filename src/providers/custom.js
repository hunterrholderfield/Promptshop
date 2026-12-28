import { ProviderError } from './errors.js'
import { request, download, imageFromBase64, MINUTE } from './http.js'
import { fitSize } from './sizes.js'
import { niceName } from './models.js'
import { chatCompletions } from './chat.js'

const name = 'Your server'
const DEFAULT = 'default' // stands for "whatever the server has loaded"

function isPrivateHost(host) {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.internal')) return true
  if (h.includes(':')) return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h)
  if (!h.includes('.')) return true
  const p = h.split('.').map(Number)
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false
  const [a, b] = p
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
}

/** Accepts what people paste: with or without http, /v1, or a full endpoint path. */
export function cleanBaseUrl(input) {
  const bad = (message) => new ProviderError('unsupported', message)
  let text = String(input ?? '').trim()
  if (!text) throw bad('Enter the address of your server, such as http://localhost:1234/v1.')
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(text)) {
    let host = ''
    try { host = new URL(`http://${text}`).hostname } catch {}
    text = `${isPrivateHost(host) ? 'http' : 'https'}://${text}`
  }
  let u
  try { u = new URL(text) } catch { throw bad('That address does not look right. It should look like http://localhost:1234/v1.') }
  if (u.username || u.password) throw bad('Put the key in the key box, not in the address.')
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw bad('The address must start with http or https.')
  if (u.protocol === 'http:' && !isPrivateHost(u.hostname)) throw bad('Use an https address for a server on the internet. Plain http only works for this computer or your home network.')
  const path = u.pathname.replace(/\/+$/, '').replace(/\/(models|images\/generations|chat\/completions)$/, '')
  return u.origin + (path || '/v1')
}

function setup(creds, signal) {
  const base = cleanBaseUrl(creds.baseUrl)
  return {
    base,
    options: {
      name, billing: 'your server', signal, secrets: [creds.key], headers: creds.key ? { authorization: `Bearer ${creds.key}` } : {},
      onError: (status, detail) => (status === 401 && !creds.key ? new ProviderError('auth', 'Your server asks for a key. Add it, then connect again.', { status, detail }) : undefined),
    },
    host: new URL(base).host,
  }
}
const reachable = (e, host) => (e.code === 'network' && e.detail?.code === 'network' ? new ProviderError('network', `Could not reach ${host}. Check that the server is running and the address is right.`) : e)

export const custom = {
  id: 'custom',
  name: 'Your own server',
  tagline: 'Connects to any OpenAI-compatible server, on this computer or elsewhere.',
  auth: 'endpoint',
  keyUrl: null,
  keyHint: 'Key, if your server needs one',
  can: { direct: true, paint: true },

  async verify(creds, { signal } = {}) {
    const { base, options, host } = setup(creds, signal)
    let ids = []
    try {
      const res = await request(`${base}/models`, { ...options, timeout: 15_000 })
      const list = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : res?.models
      ids = (Array.isArray(list) ? list : []).map((m) => (typeof m === 'string' ? m : m?.id ?? m?.name)).filter(Boolean)
    } catch (e) {
      if (![404, 405, 501].includes(e.status)) throw e.detail?.code === 'not_json' ? new ProviderError('unsupported', `${host} answered, but not like an OpenAI-compatible server. Check the address, including any /v1 at the end.`) : reachable(e, host)
    }
    const models = ids.length ? [...new Set(ids)].map((id) => ({ id, name: niceName(id) })) : [{ id: DEFAULT, name: 'Whatever the server has loaded' }]
    return { directModels: models, paintModels: models }
  },

  async direct(creds, { model, system, user, signal }) {
    const { base, options, host } = setup(creds, signal)
    try {
      return await chatCompletions(base, { ...options, model: model === DEFAULT ? undefined : model, system, user, timeout: 15 * MINUTE, tries: 1 })
    } catch (e) {
      if (e.status === 404 || e.status === 405) throw new ProviderError('unsupported', 'Your server could not write with this model. Choose another model for writing, or turn writing off.')
      throw reachable(e, host)
    }
  },

  async paint(creds, { model, prompt, source, width, height, signal, onStatus }) {
    const { base, options, host } = setup(creds, signal)
    onStatus?.(`Your server is ${source ? 'changing' : 'making'} the picture. On a home computer this can take a while.`)
    // Most self-hosted models are trained near one megapixel and fall apart, or run out of memory, far above it.
    const s = fitSize(width, height, { multiple: 64, maxPixels: 1_600_000 })
    const standard = width > height * 1.15 ? '1536x1024' : height > width * 1.15 ? '1024x1536' : '1024x1024'
    const fields = { ...(model === DEFAULT ? {} : { model }), prompt, n: 1, size: `${s.width}x${s.height}`, response_format: 'b64_json', output_format: 'png' }
    // Edits go as a form with a file, the original shape of this call and the one self-hosted servers know.
    const body = () => {
      if (!source) return { json: fields }
      const upload = new FormData()
      for (const [key, value] of Object.entries(fields)) upload.set(key, String(value))
      upload.set('image', new Blob([source.data], { type: source.mime }), 'picture.jpg')
      return { upload }
    }
    let res
    for (let tries = 0; ; tries++) {
      try {
        res = await request(`${base}/images/${source ? 'edits' : 'generations'}`, { ...options, method: 'POST', ...body(), timeout: 45 * MINUTE })
        break
      } catch (e) {
        if (e.status === 404 || e.status === 405 || e.status === 501) throw new ProviderError('unsupported', source
          ? 'Your server cannot change an existing picture with this model. Choose another model for pictures.'
          : 'Your server cannot make pictures with this model. Choose another model, or connect one that makes pictures.')
        // A 400 means nothing was made. Drop or simplify whatever the server says it does not know.
        const said = `${e.detail?.param} ${e.detail?.text}`
        const field = [400, 422].includes(e.status) && e.code !== 'blocked' && tries < 4 && ['response_format', 'output_format', 'size'].find((f) => f in fields && said.includes(f))
        if (!field) throw reachable(e, host)
        if (field === 'size' && fields.size !== standard) fields.size = standard
        else delete fields[field]
      }
    }
    const image = res.data?.[0] ?? res.images?.[0]
    if (image?.b64_json) return imageFromBase64(image.b64_json, name)
    if (typeof image?.url !== 'string') throw new ProviderError('failed', 'Your server answered without a picture. Check its log, then try again.')
    if (image.url.startsWith('data:')) return imageFromBase64(image.url, name)
    const url = new URL(image.url, base + '/')
    const safe = url.protocol === 'https:' || (url.protocol === 'http:' && isPrivateHost(url.hostname) && isPrivateHost(new URL(base).hostname))
    if (!safe) throw new ProviderError('failed', 'Your server sent a picture address this app does not trust. Try again, or check its settings.')
    return download(url.href, { name, signal, redirect: 'error' })
  },
}
