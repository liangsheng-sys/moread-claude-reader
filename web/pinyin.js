// 拼音首字母，用浏览器自带的中文排序（Intl.Collator 的拼音序）二分到声母区间，不带词库、无第三方依赖。
// 多音字取排序规则里的默认读音（「重」「长」等可能与书里的读法不同），书库搜索够用；非汉字原样保留（小写）。
const collator = new Intl.Collator('zh-Hans-CN')
const BOUNDS = [...'阿八嚓搭蛾发噶哈击喀垃妈拿哦啪期然撒塌挖昔压匝']   // i18n-ignore 拼音首字母分界字
const LETTERS = 'abcdefghjklmnopqrstwxyz'
const cache = new Map()

function initial(ch) {
  const c = ch.codePointAt(0)
  if (c < 0x4e00 || c > 0x9fff) return ch.toLowerCase()
  if (cache.has(ch)) return cache.get(ch)
  let lo = 0, hi = BOUNDS.length - 1, hit = -1
  while (lo <= hi) { // 最后一个不大于 ch 的边界字
    const mid = (lo + hi) >> 1
    if (collator.compare(BOUNDS[mid], ch) <= 0) { hit = mid; lo = mid + 1 } else hi = mid - 1
  }
  const r = hit < 0 ? '' : LETTERS[hit]
  cache.set(ch, r)
  return r
}

/** 「写给大家看的设计书」→「xgdjkdsjs」；字母数字照留，空白标点去掉 */
export const pinyinInitials = s => [...String(s ?? '')].map(initial).join('').replace(/[^a-z0-9]/g, '')
