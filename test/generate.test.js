import { test } from 'node:test'
import assert from 'node:assert/strict'
import { edit } from '../src/generate.js'

const item = { brief: 'Real photograph of a lake at noon.', look: 'photo', width: 2560, height: 1600 }
const image = {
  forEditing: (b) => ({ data: b, mime: 'image/jpeg' }),
  fitToScreen: (data, width, height) => { assert.deepEqual([width, height], [2560, 1600]); return { data } },
  thumbnail: () => Buffer.from('thumb'),
}
async function run({ redraws, director, change = 'Add snow.' }) {
  const asked = [], steps = []
  const made = await edit({
    item, picture: Buffer.from('old'), change, image, signal: new AbortController().signal, onProgress: (p) => steps.push(p.stage),
    director: director && { model: 'w', creds: {}, def: { direct: async (_c, o) => { asked.push(o); return director } } },
    painter: { model: 'p', creds: {}, def: { redraws, paint: async (_c, o) => { asked.push(o); return { data: Buffer.from('new') } } } },
  })
  return { made, asked, steps }
}

test('an edit sends the picture and the change, and keeps the description up to date', async () => {
  const { made, asked, steps } = await run({})
  assert.equal(asked.length, 1)
  assert.equal(asked[0].source.data.toString(), 'old')
  assert.match(asked[0].prompt, /The change: Add snow\.\n/)
  assert.match(asked[0].prompt, /Everything else stays/)
  assert.equal(made.brief, 'Add snow. Real photograph of a lake at noon.')
  assert.equal(made.data.toString(), 'new')
  assert.equal(steps.at(-1), 'finishing')
})

test('a painter that redraws gets the whole scene, rewritten when a chat model is connected', async () => {
  const alone = await run({ redraws: true })
  assert.equal(alone.asked[0].prompt, 'Add snow. Real photograph of a lake at noon.')
  const both = await run({ redraws: true, director: 'Real photograph of a snowy lake.' })
  assert.match(both.asked[0].user, /lake at noon[\s\S]*Add snow/)
  assert.equal(both.asked[1].prompt, 'Real photograph of a snowy lake.')
  assert.equal(both.made.brief, 'Real photograph of a snowy lake.')
})
