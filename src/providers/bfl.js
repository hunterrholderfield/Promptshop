import { ProviderError, tidy } from './errors.js'
import { endpoints, trusted } from './endpoints.js'
import { request, download, sleep, blockedText, PAINT_TIMEOUT } from './http.js'
import { fitSize } from './sizes.js'

const name = 'Black Forest Labs'
const billing = 'dashboard.bfl.ai'
const UHD = 3840 * 2160
const MODELS = [{ id: 'flux-3.1-image', name: 'FLUX 3.1 Image' }, { id: 'flux-2-max', name: 'FLUX.2 Max' }]
const options = (creds, signal) => ({
  name, billing, signal, secrets: [creds.key], headers: { 'x-key': creds.key },
  onError: (status, detail) => (status === 403 && !/credit|balance/i.test(detail.text)
    ? new ProviderError('auth', 'Black Forest Labs did not accept this key. Check that it was copied in full, or make a new one, then connect again.', { status, detail }) : undefined),
})

function sizeFor(model, width, height) {
  // FLUX 3.1 takes any size up to 16.8 megapixels. 4K, or the screen itself when larger, is as much as a background needs.
  if (/^flux-3/.test(model)) return fitSize(width, height, { multiple: 2, maxPixels: Math.min(16_800_000, Math.max(UHD, width * height)) })
  return fitSize(width, height, { multiple: 16, maxPixels: 4_000_000 })
}

export const bfl = {
  id: 'bfl',
  name,
  tagline: 'Makes FLUX pictures, known for natural light and texture, straight from the people who build it.',
  auth: 'key',
  keyUrl: 'https://dashboard.bfl.ai',
  keyHint: 'Your Black Forest Labs key',
  can: { direct: false, paint: true },

  async verify(creds, { signal } = {}) {
    await request(`${endpoints.bfl}/credits`, options(creds, signal))
    return { directModels: [], paintModels: MODELS }
  },

  async paint(creds, { model, prompt, source, width, height, signal, onStatus, pollEvery = 1000 }) {
    onStatus?.(`FLUX is ${source ? 'changing' : 'making'} your picture.`)
    const base64 = source?.data.toString('base64')
    const input = !source ? {} : /^flux-3/.test(model) ? { images: [base64] } : { input_image: base64 }
    const job = await request(`${endpoints.bfl}/${encodeURIComponent(model)}`, {
      ...options(creds, signal), method: 'POST', timeout: source ? 180_000 : 60_000, json: { prompt, ...input, ...sizeFor(model, width, height), output_format: 'png' },
    })
    if (!trusted(job.polling_url, endpoints.bfl, 'bfl.ai')) throw new ProviderError('failed', 'Black Forest Labs sent an unexpected address, so the app stopped. Try again.')
    for (const end = Date.now() + PAINT_TIMEOUT; Date.now() < end;) {
      await sleep(pollEvery, signal)
      const res = await request(job.polling_url, { ...options(creds, signal), tries: 6 })
      if (/moderated/i.test(res.status)) throw new ProviderError('blocked', blockedText(name))
      if (/error|failed|not found/i.test(res.status)) {
        const why = typeof res.details === 'string' ? tidy(res.details, [creds.key]) : ''
        throw new ProviderError('failed', `Black Forest Labs could not finish this picture. ${why || 'Try again.'}`)
      }
      if (res.status !== 'Ready') continue
      if (!trusted(res.result?.sample, endpoints.bfl, 'bfl.ai')) throw new ProviderError('failed', 'Black Forest Labs sent an unexpected address, so the app stopped. Try again.')
      onStatus?.('Downloading your picture.')
      return download(res.result.sample, { name, signal, redirect: 'error' })
    }
    throw new ProviderError('network', 'Black Forest Labs took too long to finish this picture. Try again later.')
  },
}
