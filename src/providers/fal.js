import { ProviderError, tidy } from './errors.js'
import { endpoints, trusted } from './endpoints.js'
import { request, dataUrl, download, sleep, imageFromBase64, blockedText, PAINT_TIMEOUT } from './http.js'
import { fitSize, nearestAspect } from './sizes.js'

const name = 'fal'
const billing = 'fal.ai/dashboard/billing'
const ASPECTS = ['21:9', '2:1', '16:9', '3:2', '7:5', '4:3', '5:4', '1:1', '4:5', '3:4', '5:7', '2:3', '9:16', '1:2']
const MODELS = [{ id: 'fal-ai/flux-3.1-image', name: 'FLUX 3.1 Image' }, { id: 'fal-ai/flux-2-max', name: 'FLUX.2 Max' }]
const options = (creds, signal) => ({ name, billing, signal, secrets: [creds.key, ...String(creds.key).split(':')], headers: { authorization: `Key ${creds.key}` } })

function sizeFor(model, width, height) {
  if (/flux-3/.test(model)) return { aspect_ratio: nearestAspect(width, height, ASPECTS), resolution: '4k' }
  return { image_size: fitSize(width, height, { multiple: 16, maxPixels: 4_000_000 }) }
}

function failedJob(res, key) {
  const said = `${res.error_type ?? ''} ${typeof res.error === 'string' ? res.error : JSON.stringify(res.error ?? '')}`
  if (/content_policy|moderat|nsfw|safety/i.test(said)) return new ProviderError('blocked', blockedText(name))
  return new ProviderError('failed', `fal could not finish this picture. ${typeof res.error === 'string' ? tidy(res.error, [key]) : 'Try again.'}`)
}

export const fal = {
  id: 'fal',
  name,
  tagline: 'Runs FLUX image models quickly and bills by the picture, using your fal key.',
  auth: 'key',
  keyUrl: 'https://fal.ai/dashboard/keys',
  keyHint: 'Your fal key',
  can: { direct: false, paint: true },

  async verify(creds, { signal } = {}) {
    // Free, and works with any key type, so a good answer means the key is real.
    await request(`${endpoints.falPlatform}/models/pricing?endpoint_id=fal-ai%2Fflux-2-max`, options(creds, signal))
    return { directModels: [], paintModels: MODELS }
  },

  async paint(creds, { model, prompt, source, width, height, signal, onStatus, pollEvery = 1200 }) {
    onStatus?.('Sending your picture to fal.')
    const job = await request(`${endpoints.fal}/${model}${source ? '/edit' : ''}`, {
      ...options(creds, signal), method: 'POST', timeout: source ? 180_000 : 60_000,
      json: { prompt, ...(source ? { image_urls: [dataUrl(source)] } : {}), ...sizeFor(model, width, height), output_format: 'png' },
    })
    for (const url of [job.status_url, job.response_url]) {
      if (!trusted(url, endpoints.fal, 'fal.run')) throw new ProviderError('failed', 'fal sent an unexpected address, so the app stopped. Try again.')
    }
    try {
      for (const end = Date.now() + PAINT_TIMEOUT; ;) {
        await sleep(pollEvery, signal)
        const res = await request(job.status_url, { ...options(creds, signal), tries: 6 })
        if (res.status === 'COMPLETED') { if (res.error || res.error_type) throw failedJob(res, creds.key); break }
        if (Date.now() > end) throw new ProviderError('network', 'fal took too long to finish this picture. Try again later.')
        onStatus?.(res.status === 'IN_QUEUE' && res.queue_position > 0 ? `Waiting in line at fal, ${res.queue_position} ahead of you.` : `fal is ${source ? 'changing' : 'making'} your picture.`)
      }
      const url = (await request(job.response_url, { ...options(creds, signal), timeout: 120_000 })).images?.[0]?.url
      if (!url) throw new ProviderError('blocked', blockedText(name))
      if (url.startsWith('data:')) return imageFromBase64(url, name)
      if (!url.startsWith('https://') && !trusted(url, endpoints.fal, 'fal.run')) throw new ProviderError('failed', 'fal sent an unexpected address, so the app stopped. Try again.')
      onStatus?.('Downloading your picture.')
      return await download(url, { name, signal })
    } catch (e) {
      // Still running and nobody will collect it: ask fal to drop it so it is not billed needlessly.
      if (e.code === 'aborted' && trusted(job.cancel_url, endpoints.fal, 'fal.run')) request(job.cancel_url, { ...options(creds), method: 'PUT', tries: 1 }).catch(() => {})
      throw e
    }
  },
}
