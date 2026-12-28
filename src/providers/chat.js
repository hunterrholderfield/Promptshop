import { ProviderError } from './errors.js'
import { request, MINUTE } from './http.js'

export const declinedText = (name) => `${name} declined to write about this. Try describing it differently.`

export function needText(text, name) {
  const t = String(text ?? '').replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim()
  if (!t) throw new ProviderError('failed', `${name} sent an empty answer. Try again, or choose another model.`)
  return t
}

/** The /chat/completions shape shared by OpenRouter, xAI and most local servers. */
export async function chatCompletions(base, { model, system, user, ...options }) {
  const { name } = options
  const res = await request(`${base}/chat/completions`, {
    timeout: 4 * MINUTE, ...options, method: 'POST', retry: 'safe',
    json: { ...(model ? { model } : {}), messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: user }], stream: false },
  })
  const choice = res?.choices?.[0]
  if (choice?.finish_reason === 'content_filter' || choice?.message?.refusal) throw new ProviderError('blocked', declinedText(name))
  const c = choice?.message?.content
  return needText(Array.isArray(c) ? c.map((p) => p?.text ?? '').join('') : c, name)
}
