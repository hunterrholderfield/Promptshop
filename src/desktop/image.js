// Fits generated pictures to the screen with Electron's own image code. All sizes are physical pixels:
// images made from a buffer have scale factor 1, whatever the display uses.
import { nativeImage } from 'electron'

function read(buffer) {
  const image = nativeImage.createFromBuffer(buffer, { scaleFactor: 1 })
  if (image.isEmpty()) throw new Error('The picture that came back could not be read. Please try again.')
  return image
}

/** Crops the middle of the picture to the wanted shape, then resizes it to exactly width x height. */
export function fitToScreen(buffer, width, height) {
  width = Math.round(width)
  height = Math.round(height)
  if (!(width > 0 && height > 0)) throw new Error('The screen size is not known. Please try again.')

  let image = read(buffer)
  const from = image.getSize()
  const crop = coverCrop(from.width, from.height, width, height)
  if (crop.width !== from.width || crop.height !== from.height) image = image.crop(crop)
  if (crop.width !== width || crop.height !== height) image = image.resize({ width, height, quality: 'best' })
  return { data: image.toPNG({ scaleFactor: 1 }), width, height }
}

/** A copy to send along with an edit: JPEG, and no more pixels than the services look at. */
export function forEditing(buffer, maxPixels = 4_000_000) {
  let image = read(buffer)
  const { width, height } = image.getSize()
  const scale = Math.sqrt(maxPixels / (width * height))
  if (scale < 1) image = image.resize({ width: Math.floor(width * scale), height: Math.floor(height * scale), quality: 'best' })
  return { data: image.toJPEG(93), mime: 'image/jpeg' }
}

/** The largest centred part of the source that has the target's shape. */
export function coverCrop(fromWidth, fromHeight, width, height) {
  const scale = Math.min(fromWidth / width, fromHeight / height)
  const w = Math.min(fromWidth, Math.max(1, Math.round(width * scale)))
  const h = Math.min(fromHeight, Math.max(1, Math.round(height * scale)))
  return { x: Math.floor((fromWidth - w) / 2), y: Math.floor((fromHeight - h) / 2), width: w, height: h }
}

/** A small JPEG for the history strip. Never larger than the original. */
export function thumbnail(buffer, width) {
  const image = read(buffer)
  const target = Math.max(1, Math.round(width))
  return (image.getSize().width > target ? image.resize({ width: target, quality: 'best' }) : image).toJPEG(84)
}
