import { ProviderError, redact, tidy } from './errors.js'

export const MINUTE = 60_000
export const PAINT_TIMEOUT = 12 * MINUTE

let chosenFetch
/**
 * Inside Electron, use Chromium's network stack: it follows the system proxy and certificates, and it has no
 * 300 second limit on waiting for response headers (Node's fetch has one, and big pictures can take longer).
 */
export async function appFetch(url, init) {
  if (!chosenFetch) {
    chosenFetch = globalThis.fetch
    if (process.versions.electron) {
      const { net } = await import('electron')
      if (net?.fetch) chosenFetch = (u, i) => net.fetch(typeof u === 'string' ? u : String(u.url ?? u), { credentials: 'omit', ...i })
    }
  }
  return chosenFetch(url, init)
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(stopped())
    const onAbort = () => { clearTimeout(timer); reject(stopped()) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export const badKey = (name) => new ProviderError('auth', `That ${name} key has characters a key cannot have. Copy it again and paste only the key.`)
export const stopped = () => new ProviderError('aborted', 'Stopped.')

/** Waits for a promise, but gives up waiting (without cancelling it) when the user stops. */
export function abortable(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) { promise.catch(() => {}); return Promise.reject(stopped()) }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(stopped())
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

// Failures where the request never reached the server, so sending it again cannot be charged twice.
const NEVER_SENT = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED|ERR_ADDRESS_UNREACHABLE/
const neverSent = (e) => NEVER_SENT.test([e?.message, e?.cause?.code, e?.cause?.message, ...(e?.cause?.errors ?? []).map((x) => x.code)].join(' '))

/** Pulls { text, code, param } out of the many shapes error bodies come in. */
export function errorDetail(raw) {
  let b = raw
  if (typeof raw === 'string') { try { b = JSON.parse(raw) } catch { return { text: raw, code: '', param: '' } } }
  if (Array.isArray(b)) b = b[0]
  const e = b?.error ?? b?.detail ?? b ?? {}
  if (typeof e === 'string') return { text: b.message && b.message !== e ? `${e}: ${b.message}` : e, code: String(b.code ?? ''), param: '' }
  if (Array.isArray(e)) {
    return { text: e.map((d) => d?.msg ?? '').filter(Boolean).join('. '), code: String(e[0]?.type ?? ''), param: (e[0]?.loc ?? []).join('.') }
  }
  const reasons = (e.details ?? []).map?.((d) => d?.reason).filter(Boolean) ?? []
  return {
    text: String(e.message ?? b?.message ?? ''),
    code: [e.code, e.type, e.status, ...reasons].filter((x) => typeof x === 'string').join(' '),
    param: String(e.param ?? ''),
  }
}

/** Turns an HTTP failure into something a person can act on. `billing` names where credit is added. */
export function explain({ name, status, detail, billing }) {
  const said = tidy(detail.text)
  const all = `${detail.code} ${detail.text}`
  const make = (code, message) => new ProviderError(code, message, { status, detail: { ...detail, text: said } })
  if (/moderation|content_policy|content.?filter|safety (system|filter|policy)|prohibited_content|content_blocked|sensitive_content/i.test(all) && status < 500) return make('blocked', blockedText(name))
  if (status !== 401 && (status === 402 || /insufficient_(quota|credits|balance)|billing_hard_limit|spend_limit|exhausted balance|credit balance|insufficient (credits|balance|funds)|run out of credits/i.test(all))) {
    return make('quota', `Your ${name} account is out of credit or has reached its spending limit. Add credit at ${billing}, then try again.`)
  }
  if (status === 401 || /invalid_api_key|API_KEY_INVALID|api key not valid|(incorrect|invalid) api key/i.test(all)) {
    return make('auth', `${name} did not accept this key. Check that it was copied in full, or make a new one, then connect again.`)
  }
  if (status === 403) return make('auth', `${name} says this key is not allowed to do that. ${said || 'Check the permissions of the key, or make a new one.'}`)
  if (status === 404) return make('unsupported', `${name} could not find that model for your account. Choose another model.`)
  if (status === 429) return make('quota', `${name} is limiting how often you can ask. Wait a minute, then try again.`)
  if (status >= 500) return make('failed', `${name} is having trouble right now. Try again in a few minutes.`)
  return make('failed', `${name} could not do that. ${said || 'Try again, or choose another model.'}`)
}

export const blockedText = (name) => `${name} declined this picture under its content rules. Try describing it differently.`

/**
 * One HTTP exchange with a time limit, user stop, safe retries and plain errors.
 * retry 'safe'     read-only or free to repeat: also retries 5xx and dropped connections
 * retry 'unsent'   may cost money: retries only when the server refused it (429) or never got it
 * upload           a FormData body, for the few services that take files
 * read             async (response) => value; defaults to JSON
 */
export async function request(url, {
  name, billing, method = 'GET', headers = {}, json, form, upload, secrets = [], signal, timeout = 30_000, retry = method === 'GET' ? 'safe' : 'unsent',
  read, onError, redirect = 'error', tries = 3,
}) {
  if (Object.values(headers).some((v) => /[^\x20-\x7e]/.test(v))) throw badKey(name)
  const body = json !== undefined ? JSON.stringify(json) : form ? new URLSearchParams(form).toString() : upload
  const type = json !== undefined ? 'application/json' : form ? 'application/x-www-form-urlencoded' : undefined
  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw stopped()
    const limit = AbortSignal.timeout(timeout)
    let failure, wait = 0, again = false
    try {
      const res = await appFetch(url, {
        method, body, redirect, signal: signal ? AbortSignal.any([signal, limit]) : limit,
        headers: { ...(read ? {} : { accept: 'application/json' }), ...(type ? { 'content-type': type } : {}), ...headers },
      })
      if (res.ok) {
        if (read) return await read(res)
        const text = await res.text()
        try { return JSON.parse(text) } catch { throw new ProviderError('failed', `${name} sent an answer this app could not read. Try again in a few minutes.`, { status: res.status, detail: { text: 'not json', code: 'not_json', param: '' } }) }
      }
      const detail = errorDetail(await res.text())
      detail.text = redact(detail.text, secrets)
      failure = onError?.(res.status, detail) ?? explain({ name, status: res.status, detail, billing })
      const quotaGone = failure.code === 'quota' && /credit|limit reached|spending|plan/i.test(failure.message)
      again = (res.status === 429 && !quotaGone) || (retry === 'safe' && res.status >= 500)
      const after = Number(res.headers.get('retry-after'))
      if (after > 0) { wait = after * 1000; if (after > 30) again = false }
    } catch (e) {
      if (signal?.aborted) throw stopped()
      if (e instanceof ProviderError) throw e
      if (limit.aborted) throw new ProviderError('network', `${name} took too long to answer. Try again.`)
      again = retry === 'safe' || neverSent(e)
      failure = new ProviderError('network', `Could not reach ${name}. Check your internet connection, then try again.`, { detail: { text: redact(e?.message, secrets), code: 'network', param: '' } })
    }
    if (!again || attempt >= tries) throw failure
    await sleep(wait || Math.min(8000, 600 * 2 ** (attempt - 1)) * (0.75 + Math.random() / 2), signal)
  }
}

/** Checks the real file type by its first bytes; what the server claims is not trusted. */
export function asImage(data, name) {
  const b = Buffer.isBuffer(data) ? data : Buffer.from(data)
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return { data: b, mime: 'image/png' }
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { data: b, mime: 'image/jpeg' }
  throw new ProviderError('unsupported', `${name} sent a picture in a format this app cannot use. Choose another model.`)
}

/** A picture to edit, as text that fits in a JSON request. */
export const dataUrl = (picture) => `data:${picture.mime};base64,${picture.data.toString('base64')}`

export function imageFromBase64(b64, name) {
  return asImage(Buffer.from(String(b64).replace(/^data:[^,]*,/, ''), 'base64'), name)
}

/** Downloads a finished picture. No key is sent: these are signed links. */
export function download(url, { name, signal, redirect = 'follow' }) {
  return request(url, { name, signal, redirect, timeout: 5 * MINUTE, read: async (r) => asImage(Buffer.from(await r.arrayBuffer()), name) })
}
