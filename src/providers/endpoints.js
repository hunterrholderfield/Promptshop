/** Where each service lives. Tests point these at local servers. */
export const endpoints = {
  openai: 'https://api.openai.com/v1',
  openaiAuth: 'https://auth.openai.com/api/accounts',
  openaiIssuer: 'https://auth.openai.com',
  openaiJwks: 'https://auth.openai.com/.well-known/jwks.json',
  claude: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openrouter: 'https://openrouter.ai/api/v1',
  xai: 'https://api.grok.com/v1',
  bfl: 'https://api.bfl.ai/v1',
  fal: 'https://queue.fal.run',
  falPlatform: 'https://api.fal.ai/v1',
}

/** True when a URL a service handed us is safe to follow: https on its own domain, or its configured origin. */
export function trusted(url, base, domain) {
  let u
  try { u = new URL(url) } catch { return false }
  if (u.username || u.password) return false
  if (u.origin === new URL(base).origin) return true
  return u.protocol === 'https:' && (u.hostname === domain || u.hostname.endsWith('.' + domain))
}
