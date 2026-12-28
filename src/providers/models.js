/** Orders model ids by a list of preferences (exact id or pattern). Within a pattern, newest version first. */
export function rank(ids, preferences) {
  const place = (id) => { const i = preferences.findIndex((p) => (typeof p === 'string' ? p === id : p.test(id))); return i < 0 ? Infinity : i }
  return [...new Set(ids)].sort((a, b) => cmp(place(a), place(b)) || cmp(version(b), version(a)) || (a < b ? -1 : 1))
}
const cmp = (a, b) => (a === b ? 0 : a < b ? -1 : 1)
const version = (id) => { const m = id.match(/(\d+)(?:[.-](\d{1,2})(?!\d))?/); return m ? Number(m[1]) * 100 + Number(m[2] ?? 0) : 0 }

/** "gpt-image-2.6-sunburst" becomes "GPT Image 2.6 Sunburst". */
export function niceName(id) {
  return id.replace(/^.*\//, '').split(/[-_]/).map((w) => (/^(gpt|flux)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(' ')
}

export const toModels = (ids) => ids.map((id) => ({ id, name: niceName(id) }))
