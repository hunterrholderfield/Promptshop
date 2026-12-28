import { ProviderError } from './errors.js'
import { endpoints } from './endpoints.js'
import { request, dataUrl, imageFromBase64, blockedText, PAINT_TIMEOUT, MINUTE } from './http.js'
import { fitSize } from './sizes.js'
import { rank, toModels } from './models.js'
import { declinedText, needText } from './chat.js'

const name = 'OpenAI'
const billing = 'platform.openai.com/settings/organization/billing'
const PAINT = ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2']
// Sol is OpenAI's everyday tier; the others follow for people who want to pick them.
const DIRECT = [/^gpt-\d+(\.\d+)?-sol$/, /^gpt-\d+(\.\d+)?-terra$/, /^gpt-\d+(\.\d+)?-luna$/, /^gpt-\d+(\.\d+)?-astra$/, /^gpt-[5-9](\.\d+)?(-mini)?$/]

const onError = (status, detail) => {
  if (/verif/i.test(detail.text + detail.code) && /organi[sz]ation/i.test(detail.text + detail.code)) {
    return new ProviderError('auth', 'OpenAI asks for a one-time identity check before it makes pictures. Open platform.openai.com/settings/organization/general, choose Verify Organization, wait about 15 minutes, then try again.', { status, detail })
  }
  if (status === 403 && /scope|permission/i.test(detail.text)) {
    return new ProviderError('auth', 'This OpenAI key is restricted. Give it permission to list models, write responses and create images, or make a key with all permissions.', { status, detail })
  }
}
const options = (creds, signal) => ({ name, billing, signal, onError, secrets: [creds.key], headers: { authorization: `Bearer ${creds.key}` } })
const tooBig = (e) => e instanceof ProviderError && e.status === 400 && e.code !== 'blocked' && (e.detail?.param === 'size' || /\b(size|resolution|dimensions|pixels)\b/i.test(e.detail?.text ?? ''))

export const openai = {
  id: 'openai',
  name,
  tagline: 'Makes very detailed pictures and writes the scene for them, using your OpenAI key.',
  auth: 'key',
  keyUrl: 'https://platform.openai.com/api-keys',
  keyHint: 'sk-...',
  can: { direct: true, paint: true },

  async verify(creds, { signal } = {}) {
    const res = await request(`${endpoints.openai}/models`, options(creds, signal))
    const ids = (res.data ?? []).map((m) => m.id)
    return {
      directModels: toModels(rank(ids.filter((id) => DIRECT.some((p) => p.test(id))), DIRECT)),
      paintModels: toModels(rank(ids.filter((id) => PAINT.includes(id) || /^gpt-image-[3-9](\.\d+)?(-[a-z]+)?$/.test(id)), PAINT)),
    }
  },

  async direct(creds, { model, system, user, signal }) {
    const send = (extra) => request(`${endpoints.openai}/responses`, {
      ...options(creds, signal), method: 'POST', retry: 'safe', timeout: 4 * MINUTE,
      json: { model, instructions: system, input: user, store: false, ...extra },
    })
    let res
    try { res = await send({ reasoning: { effort: 'low' } }) } catch (e) {
      if (e.status !== 400 || !/reasoning|effort/i.test(`${e.detail?.param} ${e.detail?.text}`)) throw e
      res = await send({})
    }
    const parts = (res.output ?? []).flatMap((o) => (o.type === 'message' ? o.content ?? [] : []))
    if (parts.some((p) => p.type === 'refusal') || res.incomplete_details?.reason === 'content_filter') throw new ProviderError('blocked', declinedText(name))
    if (res.status && res.status !== 'completed') throw new ProviderError('failed', 'OpenAI stopped before it finished writing. Try again.')
    return needText(parts.filter((p) => p.type === 'output_text').map((p) => p.text).join(''), name)
  },

  async paint(creds, { model, prompt, source, width, height, signal, onStatus }) {
    const limits = { multiple: 16, maxEdge: 3840, maxRatio: 3 }
    const paintAt = (size) => request(`${endpoints.openai}/images/${source ? 'edits' : 'generations'}`, {
      ...options(creds, signal), method: 'POST', timeout: PAINT_TIMEOUT,
      json: { model, prompt, ...(source ? { images: [{ image_url: dataUrl(source) }] } : {}), size: `${size.width}x${size.height}`, quality: 'high', output_format: 'png' },
    })
    onStatus?.(`OpenAI is ${source ? 'changing' : 'making'} your picture. This can take a few minutes.`)
    let res
    try {
      res = await paintAt(fitSize(width, height, { ...limits, maxPixels: 3840 * 2160 }))
    } catch (e) {
      // Sizes above 2560x1440 are marked experimental. A rejected size was not charged, so ask once more.
      if (!tooBig(e)) throw e
      onStatus?.('That size was not accepted. Trying a smaller one.')
      res = await paintAt(fitSize(width, height, { ...limits, maxPixels: 2560 * 1440, maxEdge: 2560 }))
    }
    const b64 = res.data?.[0]?.b64_json
    if (!b64) throw new ProviderError('blocked', blockedText(name))
    return imageFromBase64(b64, name)
  },
}
