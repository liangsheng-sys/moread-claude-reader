// 扫描页 OCR 阅读顺序的自检。node scripts/test-ocr-layout.mjs
// 版式取自一本真书的图文混排页（右栏正文、左边图上散落英文装饰字、左下图注），文字换成了占位字。
import assert from 'node:assert/strict'
import { autoBlocks, layoutPage, remapForOrder, remapQuote, OCR_LAYOUT } from '../server/ocr-layout.js'

const L = (t, x0, y0, x1, y1, s = 0.99) => ({ t, b: [x0, y0, x1, y1], s })

// ---- 图文混排：识别结果原样的顺序（大体按 y），右栏正文被图上的字插队 ----
const mixed = [
  L('甲一甲一甲一甲一甲一甲一甲', 0.539, 0.182, 0.869, 0.202),
  L('甲二甲二甲二甲二甲二甲二甲', 0.539, 0.221, 0.871, 0.242),
  L('OUTER', 0.375, 0.251, 0.451, 0.273),
  L('甲三甲三甲三甲三甲三甲三甲', 0.540, 0.260, 0.872, 0.280),
  L('SPIRAL', 0.377, 0.268, 0.463, 0.287),
  L('甲四甲四甲四甲四甲四甲四甲', 0.540, 0.297, 0.871, 0.318),
  L('甲五甲五甲五甲五甲五甲五甲', 0.540, 0.337, 0.872, 0.358),
  L('甲六甲六甲六甲六甲六甲六甲', 0.542, 0.376, 0.872, 0.396),
  L('K', 0.323, 0.382, 0.349, 0.399, 0.63),
  L('戊一戊一戊一戊一戊一戊一戊', 0.541, 0.414, 0.873, 0.436),
  L('戊二戊二戊二戊二戊二戊二戊', 0.543, 0.454, 0.873, 0.473),
  L('戊三戊三戊三戊三戊三戊三戊', 0.543, 0.493, 0.873, 0.513),
  L('甲七甲七甲七。就此看到一个', 0.544, 0.531, 0.873, 0.551),
  L('UNIFORM', 0.369, 0.548, 0.470, 0.571),
  L('COMMUNICATION', 0.040, 0.568, 0.172, 0.594),
  L('很重要的地方：乙乙乙乙乙等', 0.543, 0.569, 0.875, 0.591),
  L('CROWDFUNDING', 0.368, 0.597, 0.523, 0.625),
  L('运动，丙丙丙丙丙丙丙丙丙不', 0.544, 0.609, 0.875, 0.629),
  L('相同。', 0.539, 0.645, 0.615, 0.671),
  L('丁一丁一丁一丁一丁一', 0.595, 0.685, 0.875, 0.707),
  L('图注标题', 0.087, 0.698, 0.258, 0.715),
  L('图注第一行图注第一行图注', 0.088, 0.720, 0.421, 0.736),
  L('丁二丁二丁二丁二丁二丁二丁', 0.547, 0.726, 0.877, 0.744),
  L('图注第二行图注第二行图注', 0.087, 0.740, 0.432, 0.756),
  L('丁三丁三丁三丁三丁三丁三丁', 0.546, 0.762, 0.877, 0.783),
  L('丁四丁四丁四丁四丁四丁四丁', 0.546, 0.802, 0.877, 0.823),
]
const { text, lines } = layoutPage(mixed)
const paras = text.split('\n')
// 正文整栏连着读，句子中间不再插进装饰字
assert.ok(paras.includes('甲一甲一甲一甲一甲一甲一甲甲二甲二甲二甲二甲二甲二甲甲三甲三甲三甲三甲三甲三甲甲四甲四甲四甲四甲四甲四甲甲五甲五甲五甲五甲五甲五甲甲六甲六甲六甲六甲六甲六甲戊一戊一戊一戊一戊一戊一戊戊二戊二戊二戊二戊二戊二戊戊三戊三戊三戊三戊三戊三戊甲七甲七甲七。就此看到一个很重要的地方：乙乙乙乙乙等运动，丙丙丙丙丙丙丙丙丙不相同。'), text)
assert.ok(paras.includes('丁一丁一丁一丁一丁一丁二丁二丁二丁二丁二丁二丁丁三丁三丁三丁三丁三丁三丁丁四丁四丁四丁四丁四丁四丁'), text)
// 装饰字各自成段
for (const w of ['UNIFORM', 'COMMUNICATION', 'CROWDFUNDING']) assert.ok(paras.includes(w), `${w} 独立成段：\n${text}`)
// 图注不和正文混在一起
assert.ok(paras.every(p => !(p.includes('图注') && p.includes('甲'))), text)
// 文字层的行序和正文逐字一致（划线、Claude 的引文才对得上）
assert.equal(lines.map(l => l.t).join(''), text.replace(/\s/g, ''))

// 旧文字层（原样顺序）上划的线：换成新顺序下连着的那段正文
const oldQuote = '就此看到一个UNIFORM COMMUNICATION很重要的地方：乙乙乙乙乙等CROWDFUNDING运动，丙丙丙丙丙丙丙丙丙不相同。'
assert.equal(remapQuote(mixed, oldQuote, 1), '就此看到一个很重要的地方：乙乙乙乙乙等运动，丙丙丙丙丙丙丙丙丙不相同。')
// 新顺序里本来就找得到的引文不动
assert.equal(remapQuote(mixed, '甲五甲五甲五', 1), null)

// ---- 普通单栏页：和以前（整页按 y 排）完全一样 ----
const single = [
  L('12', 0.10, 0.04, 0.13, 0.055),
  L('第一章 标题', 0.40, 0.08, 0.60, 0.11),
  ...Array.from({ length: 12 }, (_, i) => L(`第${i}行正文正文正文正文正文正文正文正文正文正文${i === 5 ? '。' : ''}`, i === 6 ? 0.14 : 0.10, 0.15 + i * 0.04, i === 5 ? 0.5 : 0.90, 0.17 + i * 0.04)),
]
const s1 = layoutPage(single)
assert.equal(s1.lines.map(l => l.t).join('|'), single.map(l => l.t).join('|'))
assert.ok(s1.text.startsWith('12\n第一章 标题\n第0行'), s1.text)

// ---- 目录：页码一列和标题一列逐行对齐，按行读 ----
const toc = Array.from({ length: 8 }, (_, i) => [L(String(100 + i * 7), 0.12, 0.2 + i * 0.05, 0.17, 0.22 + i * 0.05), L(`第${i}节 标题`, 0.25, 0.2 + i * 0.05, 0.6, 0.22 + i * 0.05)]).flat()
assert.equal(layoutPage(toc).lines.map(l => l.t).join('|'), toc.map(l => l.t).join('|'))

// ---- 手动顺序：右栏正文在前、图注在后，图上的装饰字不算正文 ----
const blocks = autoBlocks(mixed)
assert.equal(blocks.flat().length, mixed.filter(l => l.s >= 0.5).length)
const has = (b, t) => b.some(i => mixed[i].t.includes(t))
const body = blocks.find(b => has(b, '甲一'))
const caption = blocks.find(b => has(b, '图注标题'))
const manual = { blocks: [body, caption], aside: blocks.filter(b => b !== body && b !== caption).flat() }
const m = layoutPage(mixed, manual)
assert.ok(m.text.startsWith('甲一甲一'), m.text)
assert.ok(m.text.trimEnd().endsWith('图注第二行图注第二行图注'), m.text)
assert.ok(!/UNIFORM|SPIRAL/.test(m.text), m.text)
assert.deepEqual(m.aside.map(l => l.t).sort(), ['COMMUNICATION', 'CROWDFUNDING', 'K', 'OUTER', 'SPIRAL', 'UNIFORM'])
assert.equal(m.lines.map(l => l.t).join(''), m.text.replace(/\s/g, ''))
// 划线跟着换：原样还在 / 跨块被拆开 / 只剩零星几个字
const auto = layoutPage(mixed)
assert.equal(remapForOrder(auto, m, '甲五甲五甲五').status, 'same')
assert.equal(remapForOrder(auto, m, 'UNIFORM').status, 'same')                 // 装饰字留在文字层末尾，还能对上
const cross = remapForOrder(auto, m, '丁四丁四丁四丁四丁四丁四丁')
assert.equal(cross.status, 'same')
const cut = remapForOrder({ lines: [...m.lines.slice(-3), ...m.lines.slice(0, -3)], aside: [] }, m, '图注第二行图注甲一甲一')
assert.equal(cut.status, 'shortened')
assert.equal(cut.quote, '图注第二行图注')
assert.equal(remapForOrder(auto, m, '不在这一页').status, 'absent')

assert.equal(OCR_LAYOUT, 2)
console.log('ok')
