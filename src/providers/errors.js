/** The only error the app shows as is: plain words, what to do next, never a key. */
export class ProviderError extends Error {
  /** @param {'auth'|'quota'|'blocked'|'network'|'unsupported'|'aborted'|'failed'} code */
  constructor(code, message, { status, detail, cause } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = 'ProviderError'
    this.code = code
    this.status = status
    this.detail = detail // redacted server details { text, code, param }, for adapters and logs
  }
}

/** Removes the given secrets, and anything that looks like a credential, from text. */
export function redact(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('[hidden]')
  return out
    .replace(/\b(Bearer|Key)\s+[\w.~+/:=-]{12,}/gi, '$1 [hidden]')
    .replace(/\b(sk|xai|fal|bfl|key)[-_][\w*.-]{8,}/gi, '[hidden]')
    .replace(/\bAIza[\w-]{10,}/g, '[hidden]')
    .replace(/\beyJ[\w-]{10,}(\.[\w-]+)*/g, '[hidden]')
}

/** One short, safe sentence taken from a server's error text. */
export function tidy(text, secrets) {
  const t = redact(text, secrets).replace(/<[^>]*>/g, ' ').replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/\s+/g, ' ').trim()
  if (!t) return ''
  const cut = t.length > 220 ? t.slice(0, 217).trimEnd() + '...' : t
  return /[.!?]$/.test(cut) ? cut : cut + '.'
}
