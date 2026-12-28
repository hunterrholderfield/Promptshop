// Run by desktop.test.js inside Electron.
import { app, nativeImage } from 'electron'
import assert from 'node:assert/strict'
import { fitToScreen, thumbnail, coverCrop } from '../../src/desktop/image.js'

// Left third red, middle green, right third blue.
function stripes(width, height) {
  const pixels = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const third = Math.floor(((i % width) * 3) / width)
    pixels[i * 4 + 2 - third] = 255 // BGRA
    pixels[i * 4 + 3] = 255
  }
  return nativeImage.createFromBitmap(pixels, { width, height })
}
const pngSize = (png) => [png.readUInt32BE(16), png.readUInt32BE(20)]
const pixel = (image, x, y) => [...image.toBitmap().subarray((y * image.getSize().width + x) * 4).subarray(0, 3)]

app.whenReady().then(() => {
  const png = stripes(1536, 1024).toPNG()
  const jpeg = stripes(1536, 1024).toJPEG(95)
  for (const source of [png, jpeg]) {
    for (const [w, h] of [[3840, 2160], [1920, 1200], [3440, 1440], [1080, 1920], [1366, 768], [1536, 1024]]) {
      const fitted = fitToScreen(source, w, h)
      assert.deepEqual([fitted.width, fitted.height], [w, h])
      assert.deepEqual(pngSize(fitted.data), [w, h], `${w}x${h}`)
      const image = nativeImage.createFromBuffer(fitted.data)
      const middle = pixel(image, w >> 1, h >> 1)
      assert.ok(middle[1] > 240 && middle[0] < 15 && middle[2] < 15, `centre stays centred: ${middle}`)
      if (w > h) assert.ok(pixel(image, 2, h >> 1)[2] > 240, 'left edge kept on wide screens')
    }
  }
  assert.deepEqual(coverCrop(1536, 1024, 1920, 1080), { x: 0, y: 80, width: 1536, height: 864 })
  const small = nativeImage.createFromBuffer(thumbnail(png, 320))
  assert.deepEqual(small.getSize(), { width: 320, height: 213 })
  assert.equal(thumbnail(png, 320).readUInt16BE(0), 0xffd8)
  assert.equal(nativeImage.createFromBuffer(thumbnail(png, 9999)).getSize().width, 1536)
  assert.throws(() => fitToScreen(Buffer.from('nonsense'), 100, 100), /could not be read/)
  const start = Date.now()
  fitToScreen(jpeg, 3840, 2160)
  console.log(`image checks passed, 4K in ${Date.now() - start} ms`)
  app.exit(0)
}).catch((error) => { console.error(error); app.exit(1) })
