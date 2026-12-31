// 坐标始终指向原图（左上角为 0,0）。支持格号、OCR 行和直接坐标，缩放和换算在这里做。
export const isComic = meta => ['cbz', 'cbr'].includes(meta?.sourceFormat)

const size = 8
const letters = 'ABCDEFGH'
export function comicTarget(cell, lines = []) {
  if (/^L[1-9]\d{0,3}$/.test(cell)) {
    const line = lines[Number(cell.slice(1)) - 1]
    if (!line) return null
    const [l,t,r,b] = line.b
    return { x: (l+r)/2, y: (t+b)/2, span: Math.max(r-l,b-t), line: true }
  }
  if (!/^[A-H][1-8](?:\.[A-H][1-8]){0,2}$/.test(cell)) return null
  let x = 0, y = 0, span = 1
  for (const part of cell.split('.')) {
    span /= size
    x += letters.indexOf(part[0]) * span
    y += (Number(part[1])-1) * span
  }
  return { x:x+span/2, y:y+span/2, span }
}

export function validPin(pin) {
  return pin && [pin.x,pin.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
}

// 整页 → 一格内细分 → 落点确认。确认图保留邻近分镜，避免放大后失去参照。
export async function drawComicMap(bytes, cell, target) {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas')
  const im = await loadImage(bytes)
  const end = target && (target.line || target.direct || cell.split('.').length === 3)
  const span = end ? Math.min(1, Math.max(.16, target.span*1.5)) : target?.span ?? 1
  const origin = n => Math.max(0, Math.min(1-span,n-span/2))
  const left = origin(target?.x ?? .5), top = origin(target?.y ?? .5)
  const width = im.width * span, height = im.height * span
  // 小图细分后也要给八个标号留出可辨认的间距。
  const scale = Math.min(1440 / Math.max(width,height), Math.max(target ? 8 : 2, 320 / Math.min(width,height)))
  const w = Math.max(1, Math.round(width*scale)), h = Math.max(1, Math.round(height*scale))
  const pad = 34
  const canvas = createCanvas(w+pad*2,h+pad*2), c = canvas.getContext('2d')
  c.fillStyle = '#132332'
  c.fillRect(0,0,canvas.width,canvas.height)
  c.translate(pad,pad)
  c.drawImage(im,left*im.width,top*im.height,width,height,0,0,w,h)
  if (!end) {
    c.fillStyle = 'white'
    c.font = 'bold 21px sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    for (let i=0; i<size; i++) {
      const x = (i+.5)*w/size, y = (i+.5)*h/size
      for (const dy of [-17,h+17]) c.fillText(letters[i],x,dy)
      for (const dx of [-17,w+17]) c.fillText(String(i+1),dx,y)
      if (!i) continue
      c.beginPath()
      c.moveTo(w*i/size,0); c.lineTo(w*i/size,h)
      c.moveTo(0,h*i/size); c.lineTo(w,h*i/size)
      c.strokeStyle = '#031c3188'; c.lineWidth = 2; c.stroke()
      c.strokeStyle = '#75ecff'; c.lineWidth = 1; c.setLineDash([5,5]); c.stroke(); c.setLineDash([])
    }
  }
  if (target) {
    c.beginPath()
    c.arc((target.x-left)*w/span,(target.y-top)*h/span,12,0,Math.PI*2)
    c.strokeStyle = 'white'; c.lineWidth = 6; c.stroke()
    c.strokeStyle = '#e31c46'; c.lineWidth = 3; c.stroke()
  }
  return { type:'image', mimeType:'image/jpeg', data:(await canvas.encode('jpeg',90)).toString('base64') }
}
