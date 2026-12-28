// One picture, start to finish: words -> brief -> picture -> exact screen size.
import { ProviderError } from './providers/errors.js'
import { cleanBrief, plainBrief, system } from './director.js'

/**
 * director, painter: { def, model, creds } (director may be null)
 * -> { brief, data: PNG Buffer, thumb: JPEG Buffer }
 */
export async function generate({ prompt, look, width, height, director, painter, image, signal, onProgress }) {
  const alive = () => { if (signal.aborted) throw new ProviderError('aborted', 'Stopped.') }
  let brief
  if (director) {
    onProgress({ stage: 'directing', message: 'Planning the shot' })
    const text = await director.def.direct(director.creds, { model: director.model, system: system(look, width, height), user: prompt, signal })
    alive()
    brief = cleanBrief(text)
  }
  brief ||= plainBrief(prompt, look, width, height)
  onProgress({ stage: 'painting', message: 'Making the picture', brief })
  const picture = await painter.def.paint(painter.creds, {
    model: painter.model, prompt: brief, width, height, signal,
    onStatus: (message) => { if (!signal.aborted) onProgress({ stage: 'painting', message, brief }) },
  })
  alive()
  onProgress({ stage: 'finishing', message: 'Fitting it to your screen', brief })
  await new Promise((r) => setTimeout(r, 30)) // let the window show that before the image work
  const { data } = image.fitToScreen(picture.data, width, height)
  return { brief, data, thumb: image.thumbnail(data, 480) }
}
