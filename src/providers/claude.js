import Anthropic from '@anthropic-ai/sdk'
import { ProviderError, redact } from './errors.js'
import { endpoints } from './endpoints.js'
import { appFetch, errorDetail, explain, badKey, stopped, MINUTE } from './http.js'
import { niceName } from './models.js'
import { declinedText, needText } from './chat.js'

const name = 'Claude'
const billing = 'platform.claude.com, under Billing'
const OFFERED = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5']

const client = (creds) => {
  if (!creds.key || /[^\x21-\x7e]/.test(creds.key)) throw badKey(name)
  return new Anthropic({ apiKey: creds.key, authToken: null, baseURL: endpoints.claude, fetch: appFetch, maxRetries: 2, timeout: 4 * MINUTE })
}

function plain(e, creds, signal) {
  if (e instanceof ProviderError) return e
  if (signal?.aborted || e instanceof Anthropic.APIUserAbortError) return stopped()
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError('network', 'Claude took too long to answer. Try again.')
  if (e instanceof Anthropic.APIConnectionError) return new ProviderError('network', 'Could not reach Claude. Check your internet connection, then try again.')
  if (e instanceof Anthropic.APIError && e.status) {
    const detail = errorDetail(e.error ?? e.message)
    return explain({ name, status: e.status, billing, detail: { ...detail, text: redact(detail.text, [creds.key]) } })
  }
  return new ProviderError('failed', 'Something went wrong while asking Claude. Try again.')
}

export const claude = {
  id: 'claude',
  name,
  tagline: 'Writes a rich, precise scene for another model to paint. Claude does not make pictures itself.',
  auth: 'key',
  keyUrl: 'https://platform.claude.com/keys/api-keys',
  keyHint: 'sk-ant-...',
  can: { direct: true, paint: false },

  async verify(creds, { signal } = {}) {
    try {
      const page = await client(creds).models.list({ limit: 1000 }, { signal })
      const live = new Map(page.data.map((m) => [m.id, m.display_name || niceName(m.id)]))
      let ids = OFFERED.filter((id) => live.has(id))
      if (!ids.length) ids = [...live.keys()].slice(0, 5) // the API lists newest first
      return { directModels: ids.map((id) => ({ id, name: live.get(id) })), paintModels: [] }
    } catch (e) { throw plain(e, creds, signal) }
  },

  async direct(creds, { model, system, user, signal }) {
    try {
      // If a safety check declines by mistake, the API retries on a fallback model. Haiku has no such fallback.
      const fallback = /haiku/.test(model) ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }
      const res = await client(creds).beta.messages.create({
        model, max_tokens: 16000, system, messages: [{ role: 'user', content: user }],
        thinking: { type: 'adaptive' }, output_config: { effort: 'low' }, ...fallback,
      }, { signal })
      if (res.stop_reason === 'refusal') throw new ProviderError('blocked', declinedText(name))
      if (res.stop_reason === 'max_tokens') throw new ProviderError('failed', 'Claude stopped before it finished writing. Try again.')
      return needText(res.content.filter((b) => b.type === 'text').map((b) => b.text).join(''), name)
    } catch (e) { throw plain(e, creds, signal) }
  },
}
