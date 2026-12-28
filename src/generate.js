// One picture, start to finish: words -> brief -> picture -> exact screen size.
import { ProviderError } from './providers/errors.js'
import { cleanBrief, editInstruction, plainBrief, plainRevision, reviseSystem, reviseUser, system } from './director.js'

/**
 * director, painter: { def, model, creds } (director may be null)
 * -> { brief, data: PNG Buffer, thumb: JPEG Buffer }
 */
export async function generate({ prompt, look, width, height, director, painter, image, signal, onProgress }) {
  let brief
  if (director) {
    onProgress({ stage: 'directing', message: 'Planning the shot' })
    const text = await director.def.direct(director.creds, { model: director.model, system: system(look, width, height), user: prompt, signal })
    alive(signal)
    brief = cleanBrief(text)
  }
  brief ||= plainBrief(prompt, look, width, height)
  return paint({ prompt: brief, brief, message: 'Making the picture', width, height, painter, image, signal, onProgress })
}

/**
 * Changes a finished picture. `item` is its record and `picture` its file. The result keeps the size of the original.
 * Most picture makers follow an instruction. One that redraws gets the picture and a new description of all of it.
 */
export async function edit({ item, picture, change, director, painter, image, signal, onProgress }) {
  const { look, width, height } = item
  let brief = plainRevision(item.brief, change)
  if (painter.def.redraws && director) {
    onProgress({ stage: 'directing', message: 'Planning the change' })
    const text = await director.def.direct(director.creds, { model: director.model, system: reviseSystem, user: reviseUser(item.brief, change), signal })
    alive(signal)
    brief = cleanBrief(text) || brief
  }
  onProgress({ stage: 'painting', message: 'Changing the picture' })
  await pause()
  const source = image.forEditing(picture)
  const prompt = painter.def.redraws ? brief : editInstruction(change, look)
  return paint({ prompt, brief, source, message: 'Changing the picture', width, height, painter, image, signal, onProgress })
}

const alive = (signal) => { if (signal.aborted) throw new ProviderError('aborted', 'Stopped.') }
const pause = () => new Promise((r) => setTimeout(r, 30)) // lets the window show the last message before image work

async function paint({ prompt, brief, source, message, width, height, painter, image, signal, onProgress }) {
  onProgress({ stage: 'painting', message, brief })
  const picture = await painter.def.paint(painter.creds, {
    model: painter.model, prompt, source, width, height, signal,
    onStatus: (text) => { if (!signal.aborted) onProgress({ stage: 'painting', message: text, brief }) },
  })
  alive(signal)
  onProgress({ stage: 'finishing', message: 'Fitting it to your screen', brief })
  await pause()
  const { data } = image.fitToScreen(picture.data, width, height)
  return { brief, data, thumb: image.thumbnail(data, 480) }
}
