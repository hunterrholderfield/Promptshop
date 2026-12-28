import { ProviderError } from './errors.js'
import { endpoints } from './endpoints.js'
import { request, imageFromBase64, blockedText, PAINT_TIMEOUT, MINUTE } from './http.js'
import { nearestAspect } from './sizes.js'
import { rank } from './models.js'
import { declinedText, needText } from './chat.js'

const name = 'Google Gemini'
const billing = 'aistudio.google.com'
const ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']
const PAINT = ['gemini-3-pro-image', /^gemini-nano-banana-[\d.]+$/, 'gemini-3.1-flash-image']
const DIRECT = [/^gemini-[\d.]+-flash$/, /^gemini-[\d.]+-[a-z]+$/, /^gemini-[\d.]+-flash-lite$/]
const BLOCKED = /SAFETY|PROHIBITED|BLOCKLIST|RECITATION|SPII/

const options = (creds, signal) => ({ name, billing, signal, secrets: [creds.key], headers: { 'x-goog-api-key': creds.key } })
const generate = (creds, model, json, signal, more) => request(`${endpoints.gemini}/models/${encodeURIComponent(model)}:generateContent`, { ...options(creds, signal), method: 'POST', json, ...more })

function partsOf(res, declined) {
  const c = res.candidates?.[0]
  if (res.promptFeedback?.blockReason || BLOCKED.test(c?.finishReason ?? '')) throw new ProviderError('blocked', declined)
  return (c?.content?.parts ?? []).filter((p) => !p.thought)
}

export const gemini = {
  id: 'gemini',
  name,
  tagline: 'Makes sharp 4K pictures and can write the scene for them, using your Google AI Studio key.',
  auth: 'key',
  keyUrl: 'https://aistudio.google.com/apikey',
  keyHint: 'AIza...',
  can: { direct: true, paint: true },

  async verify(creds, { signal } = {}) {
    const res = await request(`${endpoints.gemini}/models?pageSize=1000`, options(creds, signal))
    const names = new Map((res.models ?? []).map((m) => [String(m.name).replace(/^models\//, ''), m.displayName]))
    const ids = [...names.keys()]
    const list = (match, order) => rank(ids.filter(match), order).map((id) => ({ id, name: names.get(id) || id }))
    return {
      paintModels: list((id) => /^gemini-(nano-banana-[\d.]+|[\d.]+-(pro|flash)-image)$/.test(id), PAINT),
      directModels: list((id) => /^gemini-[\d.]+-[a-z]+(-lite)?$/.test(id) && !/image|tts|live|audio|embedding|robotics/.test(id), DIRECT),
    }
  },

  async direct(creds, { model, system, user, signal }) {
    const res = await generate(creds, model, { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }] }, signal, { retry: 'safe', timeout: 4 * MINUTE })
    return needText(partsOf(res, declinedText(name)).map((p) => p.text ?? '').join(''), name)
  },

  async paint(creds, { model, prompt, source, width, height, signal, onStatus }) {
    onStatus?.(`Gemini is ${source ? 'changing' : 'making'} your picture. This can take a minute or two.`)
    const base64 = source?.data.toString('base64')
    const aspect = nearestAspect(width, height, ASPECTS)
    const paid = { timeout: PAINT_TIMEOUT }
    let b64
    if (/nano-banana/.test(model)) {
      // Google documents these models on the newer Interactions API.
      const res = await request(`${endpoints.gemini}/interactions`, {
        ...options(creds, signal), ...paid, method: 'POST',
        json: { model, input: source ? [{ type: 'text', text: prompt }, { type: 'image', mime_type: source.mime, data: base64 }] : prompt, store: false, response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: aspect, image_size: '4K' } },
      })
      const images = (res.steps ?? []).filter((s) => s.type === 'model_output').flatMap((s) => s.content ?? []).filter((c) => c.type === 'image' && c.data)
      b64 = images.at(-1)?.data ?? res.output_image?.data
    } else {
      const image = { aspectRatio: aspect, ...(/^gemini-2/.test(model) ? {} : { imageSize: '4K' }) } // 2.5 has one fixed size
      const res = await generate(creds, model, {
        contents: [{ role: 'user', parts: [{ text: prompt }, ...(source ? [{ inlineData: { mimeType: source.mime, data: base64 } }] : [])] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], responseFormat: { image } },
      }, signal, paid)
      const images = partsOf(res, blockedText(name)).map((p) => p.inlineData ?? p.inline_data).filter((d) => d?.data)
      b64 = images.at(-1)?.data
    }
    if (!b64) throw new ProviderError('failed', 'Gemini answered without a picture. Try again, or describe the scene a little differently.')
    return imageFromBase64(b64, name)
  },
}
