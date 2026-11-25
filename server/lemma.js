// 词形还原：给查词用的候选原形。只做英文常见规则（复数、过去式、进行时、比较级、所有格）加一张不规则词表；
// 其他语言原样查，词典自己有变形词条的话会直接命中。候选按可信度排序，调用方依次去词典里试。

const IRREGULAR_VERBS = `be:am,is,are,was,were,been,being;have:has,had,having;do:does,did,done,doing;go:goes,went,gone,going;
say:said;make:made;take:took,taken;come:came;see:saw,seen;know:knew,known;get:got,gotten;give:gave,given;find:found;think:thought;
tell:told;become:became;show:shown;leave:left;feel:felt;put:putting;bring:brought;begin:began,begun;keep:kept;hold:held;write:wrote,written;
stand:stood;hear:heard;let:letting;mean:meant;set:setting;meet:met;run:ran,running;pay:paid;sit:sat;speak:spoke,spoken;lie:lay,lain,lying;
lead:led;read:reading;grow:grew,grown;lose:lost;fall:fell,fallen;send:sent;build:built;understand:understood;draw:drew,drawn;break:broke,broken;
spend:spent;cut:cutting;rise:rose,risen;drive:drove,driven;buy:bought;wear:wore,worn;choose:chose,chosen;seek:sought;throw:threw,thrown;
catch:caught;deal:dealt;win:won,winning;forget:forgot,forgotten;lay:laid;sell:sold;fight:fought;teach:taught;eat:ate,eaten;
sing:sang,sung;swim:swam,swum;drink:drank,drunk;ring:rang,rung;hide:hid,hidden;bear:bore,born,borne;beat:beaten;bite:bit,bitten;
blow:blew,blown;fly:flew,flown;freeze:froze,frozen;hang:hung;hit:hitting;hurt:hurting;kneel:knelt;lend:lent;light:lit;ride:rode,ridden;
shake:shook,shaken;shoot:shot;shut:shutting;sleep:slept;slide:slid;steal:stole,stolen;stick:stuck;strike:struck;swear:swore,sworn;
sweep:swept;tear:tore,torn;wake:woke,woken;weave:wove,woven;weep:wept;wind:wound;bind:bound;bleed:bled;breed:bred;burst:bursting;
cast:casting;cling:clung;creep:crept;dig:dug,digging;feed:fed;flee:fled;forgive:forgave,forgiven;get:getting;lean:leant;leap:leapt;
learn:learnt;mistake:mistook,mistaken;overcome:overcame;prove:proven;quit:quitting;rid:ridding;seek:sought;sew:sewn;shed:shedding;
shine:shone;slay:slew,slain;spin:spun;split:splitting;spread:spreading;spring:sprang,sprung;sting:stung;stride:strode;strive:strove,striven;
swing:swung;undergo:underwent,undergone;withdraw:withdrew,withdrawn;wring:wrung`
const IRREGULAR_NOUNS = 'man:men;woman:women;child:children;foot:feet;tooth:teeth;goose:geese;mouse:mice;person:people;ox:oxen;' +
  'life:lives;wife:wives;knife:knives;leaf:leaves;wolf:wolves;half:halves;shelf:shelves;self:selves;thief:thieves;loaf:loaves;' +
  'analysis:analyses;crisis:crises;thesis:theses;phenomenon:phenomena;criterion:criteria;datum:data;medium:media;bacterium:bacteria;' +
  'cactus:cacti;fungus:fungi;nucleus:nuclei;radius:radii;stimulus:stimuli;index:indices;matrix:matrices;appendix:appendices;formula:formulae'
const IRREGULAR_ADJ = 'good:better,best;well:better,best;bad:worse,worst;far:farther,farthest,further,furthest;little:less,least;much:more,most;many:more,most;old:elder,eldest'
const PRONOUN = { me: 'I', my: 'I', mine: 'I', him: 'he', his: 'he', her: 'she', hers: 'she', us: 'we', our: 'we', ours: 'we', them: 'they', their: 'they', theirs: 'they', "n't": 'not' }

const irregular = new Map() // 变形 -> [原形...]
for (const table of [IRREGULAR_VERBS, IRREGULAR_NOUNS, IRREGULAR_ADJ]) {
  for (const entry of table.replace(/\n/g, '').split(';')) {
    const [base, forms] = entry.split(':')
    if (!forms) continue
    for (const f of forms.split(',')) {
      const list = irregular.get(f) ?? []
      if (!list.includes(base)) list.push(base)
      irregular.set(f, list)
    }
  }
}

const VOWELS = /[aeiou]/
const add = (list, w) => { if (w && w.length >= 2 && !list.includes(w)) list.push(w) }

/** 英文候选原形（不含原词本身） */
export function englishLemmas(word) {
  const w = word.toLowerCase().replace(/’/g, "'")
  const out = []
  for (const b of irregular.get(w) ?? []) add(out, b)
  if (PRONOUN[w]) add(out, PRONOUN[w])
  let s = w
  // 缩写与所有格：don't → do / dont? 只处理 's / s' / n't
  if (/'s$/.test(s)) { add(out, s.slice(0, -2)); s = s.slice(0, -2) }
  else if (/s'$/.test(s)) { add(out, s.slice(0, -1)); s = s.slice(0, -1) }
  if (/n't$/.test(s)) { add(out, s.slice(0, -3)); if (s === "can't") add(out, 'can'); if (s === "won't") add(out, 'will') }
  s = s.replace(/'.*$/, '')
  if (s !== w) add(out, s)
  if (s.length < 3) return out
  // 复数 / 第三人称
  if (/ies$/.test(s)) add(out, s.slice(0, -3) + 'y')
  if (/ves$/.test(s)) { add(out, s.slice(0, -3) + 'f'); add(out, s.slice(0, -3) + 'fe'); add(out, s.slice(0, -1)) }
  if (/(s|x|z|ch|sh|o)es$/.test(s)) add(out, s.slice(0, -2))
  if (/s$/.test(s) && !/ss$/.test(s)) add(out, s.slice(0, -1))
  // 过去式 / 过去分词
  if (/ied$/.test(s)) add(out, s.slice(0, -3) + 'y')
  if (/ed$/.test(s)) {
    const stem = s.slice(0, -2)
    add(out, stem); add(out, stem + 'e') // jumped→jump, liked→like
    if (/(.)\1$/.test(stem)) add(out, stem.slice(0, -1)) // stopped→stop
  }
  // 进行时 / 动名词
  if (/ying$/.test(s) && s.length > 5) add(out, s.slice(0, -4) + 'ie') // dying→die
  if (/ing$/.test(s)) {
    const stem = s.slice(0, -3)
    if (VOWELS.test(stem)) {
      add(out, stem); add(out, stem + 'e') // making→make
      if (/(.)\1$/.test(stem)) add(out, stem.slice(0, -1)) // running→run
    }
  }
  // 比较级 / 最高级 / 副词
  if (/ier$|iest$/.test(s)) add(out, s.replace(/ier$|iest$/, 'y'))
  if (/er$/.test(s)) { const st = s.slice(0, -2); add(out, st); add(out, st + 'e'); if (/(.)\1$/.test(st)) add(out, st.slice(0, -1)) }
  if (/est$/.test(s)) { const st = s.slice(0, -3); add(out, st); add(out, st + 'e'); if (/(.)\1$/.test(st)) add(out, st.slice(0, -1)) }
  if (/ily$/.test(s)) add(out, s.slice(0, -3) + 'y')
  if (/ly$/.test(s)) { add(out, s.slice(0, -2)); if (/ally$/.test(s)) add(out, s.slice(0, -4)) }
  if (/ness$/.test(s)) add(out, s.slice(0, -4))
  return out.filter(x => x !== w)
}

/** 查词候选：原词、小写、去标点、原形。language 为空或非英文时只做大小写与首尾标点处理。 */
export function lookupCandidates(raw, language = 'en') {
  const word = String(raw ?? '').normalize('NFC').replace(/[’‘]/g, "'").trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  if (!word) return []
  const out = []
  const push = w => { if (w && !out.includes(w)) out.push(w) }
  push(word)
  push(word.toLowerCase())
  if (word.includes(' ') || word.includes('-')) { push(word.replace(/[-\s]+/g, ' ').toLowerCase()); push(word.replace(/[-\s]+/g, '').toLowerCase()) }
  if ((language === 'en' || !language) && /^[A-Za-z'\-]+$/.test(word)) for (const l of englishLemmas(word)) push(l)
  return out
}
