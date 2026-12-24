const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image()
  img.onload = () => resolve(img)
  img.onerror = reject
  img.src = src
})

function hasTransparency(ctx, w, h) {
  const { data } = ctx.getImageData(0, 0, w, h)
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true
  return false
}

/**
 * EPUB 용 이미지 압축. 긴 변을 maxSide 로 줄이고 JPEG 로, 투명 영역이 있으면 PNG 로 저장.
 * 움직이는 이미지·벡터(GIF/SVG)와 압축해도 작아지지 않는 이미지는 원본을 그대로 반환.
 */
export async function optimizeEpubImage(src, maxSide, quality = 0.82) {
  if (!/^data:image\/(png|jpeg|webp|bmp);base64,/.test(src)) return src
  try {
    const img = await loadImage(src)
    const scale = Math.min(maxSide / Math.max(img.naturalWidth, img.naturalHeight), 1)
    const w = Math.max(1, Math.round(img.naturalWidth * scale))
    const h = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, w, h)
    const out = hasTransparency(ctx, w, h) ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', quality)
    return out.length < src.length ? out : src
  } catch {
    return src // 읽지 못하는 이미지는 원본 유지
  }
}
