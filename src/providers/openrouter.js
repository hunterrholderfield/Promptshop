import { ProviderError } from './errors.js'
import { endpoints } from './endpoints.js'
import { request, dataUrl, imageFromBase64, blockedText, PAINT_TIMEOUT } from './http.js'
import { nearestAspect } from './sizes.js'
import { rank, niceName } from './models.js'
import { chatCompletions } from './chat.js'

const name = 'OpenRouter'
const billing = 'openrouter.ai/settings/credits'
const PAINT = [
  'openai/gpt-image-2.6-sunburst', /^google\/gemini-[\d.]+-pro-image(-preview)?$/, /^black-forest-labs\/flux-3[\d.]*-image$/,
  /^bytedance-seed\/seedream-\d+-\d+$/, 'openai/gpt-image-2.5-sunburst', /^google\/gemini-nano-banana-[\d.]+$/,
  /^black-forest-labs\/flux\.2-(max|pro)$/, /^x-ai\/grok-imagine-image-[\d.]+$/, /^google\/gemini-[\d.]+-flash-image$/, /^openai\/gpt-image-/,
]
const DIRECT = [/^anthropic\/claude-opus-[\d.]+$/, /^openai\/gpt-[\d.]+-sol$/, /^google\/gemini-[\d.]+-flash$/, /^anthropic\/claude-sonnet-[\d.]+$/, /^x-ai\/grok-[\d.]+$/]
const ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']
const TIERS = ['4K', '2K', '1.5K', '1K']

const options = (creds, signal) => ({ name, billing, signal, secrets: [creds.key], headers: { authorization: `Bearer ${creds.key}`, 'x-title': 'Promptshop' } })
let abilities = new Map() // model id -> supported_parameters

async function imageModels(creds, signal) {
  const list = (await request(`${endpoints.openrouter}/images/models`, options(creds, signal))).data ?? []
  abilities = new Map(list.map((m) => [m.id, m.supported_parameters ?? {}]))
  return list
}

export const openrouter = {
  id: 'openrouter',
  name,
  tagline: 'One key for many image and writing models from different companies.',
  auth: 'key',
  keyUrl: 'https://openrouter.ai/settings/keys',
  keyHint: 'sk-or-...',
  can: { direct: true, paint: true },

  async verify(creds, { signal } = {}) {
    await request(`${endpoints.openrouter}/key`, options(creds, signal)) // the model lists are public, this one checks the key
    const [images, chat] = await Promise.all([
      imageModels(creds, signal),
      request(`${endpoints.openrouter}/models`, options(creds, signal)).then((r) => r.data ?? []),
    ])
    const list = (models, order) => {
      const names = new Map(models.map((m) => [m.id, m.name || niceName(m.id)]))
      return rank([...names.keys()], order).map((id) => ({ id, name: names.get(id) }))
    }
    const makesText = (m) => { const out = m.architecture?.output_modalities ?? ['text']; return out.includes('text') && !out.includes('image') && !/:free$|guard|embed/.test(m.id) }
    return { paintModels: list(images.filter((m) => !/vector|svg/i.test(m.id)), PAINT), directModels: list(chat.filter(makesText), DIRECT).slice(0, 40) }
  },

  direct(creds, { model, system, user, signal }) {
    return chatCompletions(endpoints.openrouter, { ...options(creds, signal), model, system, user })
  },

  async paint(creds, { model, prompt, source, width, height, signal, onStatus }) {
    if (!abilities.has(model)) await imageModels(creds, signal)
    const can = abilities.get(model) ?? {}
    if (source && !can.input_references) throw new ProviderError('unsupported', 'This model cannot change an existing picture. Choose another model for pictures, such as GPT Image, Gemini or FLUX.')
    const allowed = (key) => can[key]?.values
    const tier = allowed('resolution') ? TIERS.find((t) => allowed('resolution').includes(t)) : undefined
    const format = ['png', 'jpeg'].find((f) => (allowed('output_format') ?? []).includes(f))
    onStatus?.(`OpenRouter is ${source ? 'changing' : 'making'} your picture. This can take a few minutes.`)
    const res = await request(`${endpoints.openrouter}/images`, {
      ...options(creds, signal), method: 'POST', timeout: PAINT_TIMEOUT,
      json: {
        model, prompt, aspect_ratio: nearestAspect(width, height, allowed('aspect_ratio') ?? ASPECTS) ?? '16:9',
        ...(source ? { input_references: [{ type: 'image_url', image_url: { url: dataUrl(source) } }] } : {}),
        ...(tier ? { resolution: tier } : {}), ...(format ? { output_format: format } : {}),
      },
    })
    const b64 = res.data?.[0]?.b64_json
    if (!b64) throw new ProviderError('blocked', blockedText(name))
    return imageFromBase64(b64, name)
  },
}
