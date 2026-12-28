/**
 * Largest width and height within the limits that keeps the screen's shape (the app crops the last few pixels).
 * Shape matters more than the last bit of area.
 */
export function fitSize(width, height, { multiple = 16, maxPixels, maxEdge = Infinity, minEdge = 256, maxRatio = 8 }) {
  const ratio = Math.min(maxRatio, Math.max(1 / maxRatio, width / height))
  const topW = Math.floor(Math.min(maxEdge, maxEdge * ratio, Math.sqrt(maxPixels * ratio)) / multiple) * multiple
  let best = null
  for (let w = topW; w >= Math.max(multiple, topW * 0.9); w -= multiple) {
    for (const round of [Math.floor, Math.ceil]) {
      const h = round(w / ratio / multiple) * multiple
      if (h < multiple || h > maxEdge || w * h > maxPixels || w / h > maxRatio || h / w > maxRatio) continue
      const cost = 6 * Math.abs(Math.log(w / h / ratio)) + (1 - (w * h) / maxPixels)
      if (!best || cost < best.cost) best = { width: w, height: h, cost }
    }
  }
  return { width: Math.max(minEdge, best?.width ?? topW), height: Math.max(minEdge, best?.height ?? topW) }
}

/** The listed "W:H" whose shape is closest to the screen's. */
export function nearestAspect(width, height, list) {
  const off = (a) => { const [w, h] = a.split(':').map(Number); return Math.abs(Math.log(w / h / (width / height))) }
  return list.filter((a) => /^[\d.]+:[\d.]+$/.test(a)).reduce((best, a) => (best === undefined || off(a) < off(best) ? a : best), undefined)
}
