import { ProviderError } from './errors.js'
import { endpoints } from './endpoints.js'
import { request, dataUrl, imageFromBase64, blockedText, PAINT_TIMEOUT } from './http.js'
import { nearestAspect } from './sizes.js'
import { rank, toModels } from './models.js'
import { chatCompletions } from './chat.js'

const name = 'xAI Grok'
const billing = 'console.x.ai'
const ASPECTS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '2:1', '1:2', '19.5:9', '9:19.5', '20:9', '9:20', '21:9', '5:2']
const options = (creds, signal) => ({ name, billing, signal, secrets: [creds.key], headers: { authorization: `Bearer ${creds.key}` } })

export const xai = {
  id: 'xai',
  name,
  tagline: 'Makes pictures quickly at up to 2K and can write the scene for them, using your xAI key.',
  auth: 'key',
  keyUrl: 'https://console.x.ai',
  keyHint: 'xai-...',
  can: { direct: true, paint: true },

  async verify(creds, { signal } = {}) {
    const get = (path) => request(`${endpoints.xai}/${path}`, options(creds, signal)).then((r) => (r.models ?? r.data ?? []).map((m) => m.id))
    const images = await get('image-generation-models')
    const chats = await get('language-models')
    const direct = [/^grok-\d+(\.\d+)?$/]
    return {
      paintModels: toModels(rank(images.filter((id) => !/-low$/.test(id)), ['grok-imagine-image-2.0', /^grok-imagine-image-\d/])),
      directModels: toModels(rank(chats.filter((id) => !/image|video|code/.test(id)), direct)),
    }
  },

  direct(creds, { model, system, user, signal }) {
    return chatCompletions(endpoints.xai, { ...options(creds, signal), model, system, user })
  },

  async paint(creds, { model, prompt, source, width, height, signal, onStatus }) {
    onStatus?.(`Grok is ${source ? 'changing' : 'making'} your picture.`)
    const res = await request(`${endpoints.xai}/images/${source ? 'edits' : 'generations'}`, {
      ...options(creds, signal), method: 'POST', timeout: PAINT_TIMEOUT,
      json: {
        model, prompt, n: 1, aspect_ratio: nearestAspect(width, height, ASPECTS), resolution: '2k', response_format: 'b64_json',
        ...(source ? { image: { type: 'image_url', url: dataUrl(source) } } : {}),
        ...(!source && /^grok-imagine-image-2/.test(model) ? { quality: 'medium' } : {}), // its best setting; other models and edits do not take it
      },
    })
    const image = res.data?.[0]
    if (!image?.b64_json || image.respect_moderation === false) throw new ProviderError('blocked', blockedText(name))
    return imageFromBase64(image.b64_json, name)
  },
}
