// 演示书封面：用 @napi-rs/canvas 画一张像样的书封面（书名、作者、配色、简单版式）。
import { createCanvas } from '@napi-rs/canvas'

const W = 600, H = 800
const FONTS = {
  zh: '"STKaiti", "KaiTi", "Microsoft YaHei", serif',
  zhSans: '"Microsoft YaHei", sans-serif',
  en: 'Georgia, "Times New Roman", serif',
}

/** spec: { title, subtitle?, author, lang: 'zh'|'en', bg, bg2?, fg, accent, layout: 'vertical'|'center'|'band' } */
export function drawCover(spec) {
  const c = createCanvas(W, H), g = c.getContext('2d')
  const grad = g.createLinearGradient(0, 0, W, H)
  grad.addColorStop(0, spec.bg); grad.addColorStop(1, spec.bg2 ?? spec.bg)
  g.fillStyle = grad; g.fillRect(0, 0, W, H)
  // 纸纹：极淡的横线
  g.globalAlpha = 0.05; g.fillStyle = '#000'
  for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1)
  g.globalAlpha = 1
  // 双线边框
  g.strokeStyle = spec.accent; g.lineWidth = 3; g.strokeRect(34, 34, W - 68, H - 68)
  g.lineWidth = 1; g.strokeRect(44, 44, W - 88, H - 88)
  const zh = spec.lang === 'zh'
  g.fillStyle = spec.fg; g.textAlign = 'center'; g.textBaseline = 'middle'
  if (spec.layout === 'vertical' && zh) {
    // 竖排书名：每字一行，右侧作者、左侧小字
    const chars = [...spec.title]
    const size = chars.length > 4 ? 84 : 104
    g.font = `bold ${size}px ${FONTS.zh}`
    const top = H / 2 - (chars.length * size * 1.12) / 2 + size / 2 - 20
    chars.forEach((ch, i) => g.fillText(ch, W / 2 + 20, top + i * size * 1.12))
    g.font = `34px ${FONTS.zh}`; g.fillStyle = spec.accent
    const au = [...spec.author]
    au.forEach((ch, i) => g.fillText(ch, W - 110, 150 + i * 44))
    if (spec.subtitle) { g.font = `26px ${FONTS.zh}`; g.fillStyle = spec.fg; g.globalAlpha = .75; [...spec.subtitle].forEach((ch, i) => g.fillText(ch, 110, 150 + i * 34)); g.globalAlpha = 1 }
  } else if (spec.layout === 'band') {
    g.fillStyle = spec.accent; g.fillRect(44, 250, W - 88, 250)
    g.fillStyle = spec.bg
    wrap(g, spec.title, W / 2, 375, W - 160, zh ? 76 : 64, zh ? FONTS.zh : FONTS.en, true)
    g.fillStyle = spec.fg; g.font = zh ? `32px ${FONTS.zh}` : `italic 30px ${FONTS.en}`
    g.fillText(spec.author, W / 2, 640)
    if (spec.subtitle) { g.font = zh ? `24px ${FONTS.zh}` : `italic 24px ${FONTS.en}`; g.globalAlpha = .8; g.fillText(spec.subtitle, W / 2, 140); g.globalAlpha = 1 }
  } else {
    wrap(g, spec.title, W / 2, 330, W - 140, zh ? 80 : 66, zh ? FONTS.zh : FONTS.en, true)
    g.strokeStyle = spec.accent; g.lineWidth = 2
    g.beginPath(); g.moveTo(W / 2 - 60, 520); g.lineTo(W / 2 + 60, 520); g.stroke()
    g.fillStyle = spec.fg; g.font = zh ? `34px ${FONTS.zh}` : `italic 32px ${FONTS.en}`
    g.fillText(spec.author, W / 2, 580)
    if (spec.subtitle) { g.font = zh ? `24px ${FONTS.zh}` : `italic 24px ${FONTS.en}`; g.globalAlpha = .8; g.fillText(spec.subtitle, W / 2, 160); g.globalAlpha = 1 }
  }
  // 底部小圆点装饰
  g.fillStyle = spec.accent
  for (let i = -1; i <= 1; i++) { g.beginPath(); g.arc(W / 2 + i * 22, H - 80, 4, 0, 7); g.fill() }
  return c.toBuffer('image/png')
}

function wrap(g, text, x, y, maxW, size, family, bold) {
  g.font = `${bold ? 'bold ' : ''}${size}px ${family}`
  const lines = []
  if (/[\u4e00-\u9fff]/.test(text)) {
    const per = Math.max(1, Math.floor(maxW / size)); const cs = [...text]
    for (let i = 0; i < cs.length; i += per) lines.push(cs.slice(i, i + per).join(''))
  } else {
    let cur = ''
    for (const w of text.split(' ')) {
      if (cur && g.measureText(cur + ' ' + w).width > maxW) { lines.push(cur); cur = w } else cur = cur ? cur + ' ' + w : w
    }
    lines.push(cur)
  }
  const lh = size * 1.25
  lines.forEach((l, i) => g.fillText(l, x, y + (i - (lines.length - 1) / 2) * lh))
}
