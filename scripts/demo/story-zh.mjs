// 演示数据（中文套）：谁在什么时候读了什么、划了什么、聊了什么。
// quote 必须逐字取自 books-zh.mjs 里的原文（make-demo 会校验）。s＝第几段阅读（sessions 的下标），时间由它推出。
export const story = {
  lang: 'zh-CN',
  uiLang: 'zh-CN',
  // 书库书的顺序决定「继续阅读」卡片的先后：最后一个 session 最新的排前面
  books: {
    lunyu: {
      status: 'reading', section: 1, fraction: 0.34, tags: ['国学', '入门'],
      sessions: [
        { ago: 6, hour: 21, min: 10, active: 24, from: 0, to: 0, rounds: 4 },
        { ago: 3, hour: 22, min: 5, active: 31, from: 0, to: 1, rounds: 6 },
        { ago: 0, hour: -1, min: 0, active: 26, from: 1, to: 1, rounds: 6 },
      ],
      annotations: [
        { who: 'me', s: 0, section: 0, quote: '学而时习之，不亦说乎', note: '“说”通“悦”。以前背过很多遍，现在才觉得它说的是“练习本身的快乐”。', style: 'highlight', color: 'yellow' },
        { who: 'claude', s: 0, section: 0, quote: '为人谋而不忠乎？与朋友交而不信乎？传不习乎？', note: '三问里，前两问向外（对人），最后一问向内（对学）。“传不习”是在问：老师教我的东西，我复习了吗？把学习放进每日自省的清单，挺有意思。', style: 'underline', color: 'blue' },
        { who: 'me', s: 1, section: 1, quote: '温故而知新，可以为师矣', note: '期末复习的理由，终于找到了。', style: 'highlight', color: 'green' },
        { who: 'claude', s: 1, section: 1, quote: '吾十有五而志于学，三十而立，四十而不惑，五十而知天命，六十而耳顺，七十而从心所欲，不逾矩', note: '这是孔子给自己写的一份“年谱”。有意思的是，“志于学”之后他再没说过“学成了”——每十年都是一个新状态。读到“不惑”时，想想你现在在哪一格？', style: 'wavy', color: 'purple',
          replies: [['me', 2, '我大概在“三十而立”的前半段，还没站稳。'], ['claude', 2, '很诚实的回答。这里的“立”不只是立业，更接近“立身”：有了自己判断事情的标准。不用急着对号入座，孔子自己也是用了十五年才走到这一格。'], ['me', 2, '那“耳顺”是什么？听什么都顺耳吗？'], ['claude', 2, '不是逆来顺受，更像是听得懂各种声音背后的意思，不再被刺耳的话激怒。我觉得这比“不惑”还难。']] },
        { who: 'claude', s: 2, section: 1, quote: '知之为知之，不知为不知，是知也', note: '金句。最后一个“知”读 zhì，通“智”：承认自己不知道，本身就是一种智慧。', style: 'highlight', color: 'yellow' },
        { who: 'me', s: 2, section: 1, quote: '君子不器', note: '', style: 'underline', color: 'blue' },
        { who: 'claude', s: 2, section: 1, quote: '学而不思则罔，思而不学则殆', note: '和第一篇的“学而时习之”放在一起读：学、习、思，是一个循环，不是三个步骤。', style: 'wavy', color: 'purple' },
      ],
      messages: [
        { who: 'me', s: 2, section: 1, quote: '学而不思则罔，思而不学则殆', text: '“罔”和“殆”到底各是什么意思？是说学和思要平衡吗？' },
        { who: 'claude', s: 2, section: 1, text: '对，是平衡。“罔”是迷惘：只吸收不琢磨，东西堆在脑子里却没有条理；“殆”是疑惑、危险：只凭自己琢磨、不去读书，容易钻牛角尖。\n\n看《为政》这一节，孔子把“学”放在前面——先有材料，思才有东西可想。' },
        { who: 'me', s: 2, section: 1, text: '那“温故而知新”是不是也是这一类意思？' },
        { who: 'claude', s: 2, section: 1, text: '有关系，但侧重点不同：“温故知新”讲的是**时间**上的积累，旧知识回头看，会读出新东西；“学思”讲的是**方法**上的配合。\n\n你前面划的“吾十有五而志于学”其实是同一条线：每一格新状态，都是回头温故之后才有的。' },
        { who: 'me', s: 2, section: 1, text: '懂了。我以前总觉得孔子在说教，现在感觉他更像在讲学习方法。' },
        { who: 'claude', s: 2, section: 1, text: '这个感觉很准。《论语》里的“子曰”多半是对话里的临场回答，不是提前写好的教条。顺便说一句，你今天已经读了二十多分钟，状态不错，要不要接着翻到《里仁》？' },
      ],
      notes: [
        { s: 1, title: '学而第一：要点', content: '## 学而第一：要点\n\n- **学习的乐趣**：学而时习之，不亦说乎？重点在“时习”，不是“学”本身。\n- **自省三问**：为人谋是否尽心，与朋友交是否守信，老师传的东西有没有复习。\n- **根本**：君子务本，本立而道生。\n\n### 易混点\n\n- “说”读 yuè，通“悦”。\n- “传不习乎”是“有没有温习老师传授的”，不是“有没有传授给别人”。\n\n### 自测\n\n1. “三省”问的是哪三件事？\n2. 为什么说“学而时习”里，“时”比“学”更关键？' },
      ],
      summary: '【进度】读到《为政第二》。已读完《学而》。\n【已掌握 / 讨论过】“学而时习之”的“时习”；“三省”里的“传不习”；“学”与“思”的关系（罔 / 殆）；“吾十有五”那一串年龄刻度。\n【疑问与兴趣】对“耳顺”的含义很好奇；觉得自己在“三十而立”的前半段，会借此反观自己的学习状态。\n【下次可以接着聊】《里仁》里的“朝闻道，夕死可矣”；“君子不器”和今天的“专业化”是不是冲突。',
    },
    guwen: {
      status: 'reading', section: 1, fraction: 0.4, tags: ['国学', '散文'],
      sessions: [
        { ago: 9, hour: 22, min: 20, active: 18, from: 0, to: 0, rounds: 4 },
        { ago: 1, hour: 21, min: 40, active: 22, from: 1, to: 1, rounds: 6 },
      ],
      annotations: [
        { who: 'me', s: 0, section: 0, quote: '复行数十步，豁然开朗', note: '“豁然开朗”就是从这儿来的。', style: 'highlight', color: 'green' },
        { who: 'me', s: 1, section: 1, quote: '闻道有先后，术业有专攻', note: '这句可以当座右铭。', style: 'highlight', color: 'yellow' },
        { who: 'claude', s: 1, section: 1, quote: '师者，所以传道受业解惑也', note: '“传道”排在“受业”前面。韩愈把老师的第一职责放在价值而不是技能上，是对当时只教章句的风气的反击。', style: 'underline', color: 'blue' },
      ],
      messages: [],
      notes: [],
    },
    nahan: {
      status: 'finished', section: 4, fraction: 1, tags: ['小说', '鲁迅'],
      sessions: [
        { ago: 26, hour: 22, min: 0, active: 20, from: 0, to: 1, rounds: 5 },
        { ago: 24, hour: 21, min: 30, active: 28, from: 1, to: 2, rounds: 7 },
        { ago: 21, hour: 8, min: 10, active: 15, from: 2, to: 2, rounds: 4 },
        { ago: 17, hour: 20, min: 45, active: 22, from: 3, to: 3, rounds: 4 },
        { ago: 14, hour: 22, min: 15, active: 35, from: 4, to: 4, rounds: 6 },
      ],
      finishedSession: 4,
      annotations: [
        { who: 'claude', s: 0, section: 0, quote: '所谓回忆者，虽说可以使人欢欣，有时也不免使人寂寞', note: '这是整本书的底色：不是慷慨激昂的“呐喊”，而是一个不能完全忘却的人，在寂寞里开口。', style: 'wavy', color: 'purple' },
        { who: 'me', s: 1, section: 1, quote: '才从字缝里看出字来，满本都写着两个字是“吃人”！', note: '读到这里后背发凉。', style: 'highlight', color: 'pink' },
        { who: 'claude', s: 1, section: 1, quote: '没有吃过人的孩子，或者还有？', note: '全篇疯话里，这句反而是最清醒的一句：他把希望压在最没有被污染的人身上。注意那个“或者”，他自己也不敢肯定。', style: 'highlight', color: 'yellow' },
        { who: 'me', s: 2, section: 2, quote: '窃书不能算偷……窃书！……读书人的事，能算偷么？', note: '又好笑又心酸。', style: 'wavy', color: 'purple' },
        { who: 'claude', s: 2, section: 2, quote: '孔乙己是站着喝酒而穿长衫的唯一的人', note: '一句话画出他的处境：身份是长衫，生活是站着。', style: 'underline', color: 'blue' },
        { who: 'claude', s: 2, section: 2, quote: '大约孔乙己的确死了', note: '“大约”和“的确”放在一起，是不是有点别扭？你怎么理解这个矛盾？', style: 'wavy', color: 'purple',
          replies: [['me', 2, '我觉得是叙述者不敢确认，又不得不确认。'], ['claude', 2, '我也这样读：“大约”是说他没亲眼见到，“的确”是说他心里已经知道了。一个旁观者的冷漠与不安，都压在这五个字里。']] },
        { who: 'claude', s: 3, section: 3, quote: '这一件小事，却总是浮在我眼前，有时反更分明，教我惭愧，催我自新', note: '和《孔乙己》里的“我”对照读：同一个叙述者，这次终于从旁观走到了自省。', style: 'wavy', color: 'purple' },
        { who: 'me', s: 4, section: 4, quote: '其实地上本没有路，走的人多了，也便成了路', note: '这句想抄在笔记本第一页。', style: 'highlight', color: 'yellow' },
        { who: 'claude', s: 4, section: 4, quote: '我想：希望本是无所谓有，无所谓无的', note: '全书最亮的一句，却说得很克制：希望不是“有”，而是“走出来的”。', style: 'wavy', color: 'purple' },
      ],
      messages: [
        { who: 'me', s: 1, section: 1, text: '《狂人日记》是不是在说，所有人都是“吃人”的？' },
        { who: 'claude', s: 1, section: 1, text: '更准确地说，是“礼教”在吃人，而每个人都在不知不觉里充当了帮凶，包括那个“我”：他在文末才发现自己也许吃过妹妹。\n\n你读到“仁义道德”那段时有什么感觉？' },
        { who: 'me', s: 4, section: 4, text: '读完了。《故乡》让我想了很久。' },
        { who: 'claude', s: 4, section: 4, text: '恭喜读完《呐喊》这几篇。《故乡》的结尾我也很喜欢：它没有给答案，只给了一个动作，“走”。要不要我把这几篇串起来，给你写一份读书笔记？' },
      ],
      notes: [
        { s: 4, title: '《孔乙己》：长衫与站着', content: '## 《孔乙己》：长衫与站着\n\n- **核心意象**：长衫是读书人的身份，站着喝酒是现实的处境，两者放在一起，就是孔乙己的全部悲剧。\n- **叙述者**：酒店小伙计“我”，是冷眼旁观的人。“笑”是全篇的关键词：众人以笑取乐，孔乙己的尊严就在笑声里一点点被消解。\n- **结尾**：“大约孔乙己的确死了”——没有亲见，却已经知道。\n\n### 和别篇的联系\n\n- 《狂人日记》里“吃人”的是礼教；《孔乙己》里，“吃人”的是众人的笑。\n- 《一件小事》里的“我”，终于从旁观者变成自省者。\n\n### 自测\n\n1. 为什么说“笑”是《孔乙己》的关键词？\n2. “大约”和“的确”放在一起，表达了叙述者怎样的心情？' },
      ],
      summary: '【进度】已读完《呐喊》选篇：《自序》《狂人日记》《孔乙己》《一件小事》《故乡》。\n【已掌握 / 讨论过】“吃人”的所指（礼教，而非某个人）；《孔乙己》里“笑”的作用与叙述者的冷眼；《一件小事》与《孔乙己》叙述者的对照；《故乡》结尾“路”的比喻。\n【疑问与兴趣】对叙述视角很敏感，读《孔乙己》时自己注意到了“我”的旁观位置。\n【下次可以接着聊】《药》《阿Q正传》；鲁迅小说里“看客”这个群像。',
    },
    daode: { status: 'unread', tags: ['国学', '哲学'] },
  },
  memories: [
    { global: true, kind: 'habit', ago: 9, text: '用户习惯在睡前读半小时，喜欢先自己读原文、再看 Claude 的批注。' },
    { global: true, kind: 'interest', ago: 6, text: '用户对字词的本义和古今用法差异很感兴趣，常追问“为什么这么说”。' },
    { book: 'nahan', kind: 'insight', ago: 21, text: '读《孔乙己》时，用户自己注意到叙述者“我”的旁观位置，对叙事视角很敏感。' },
    { book: 'lunyu', kind: 'struggle', ago: 3, text: '用户起初把“不惑”“知天命”当成年龄刻度死记，没有看出“志于学”才是主线；聊过之后开始用它对照自己的学习状态。' },
    { book: 'nahan', kind: 'milestone', ago: 14, text: '读完《呐喊》选篇，这是用户在 CC伴读 里读完的第一本小说。' },
  ],
  list: {
    name: '国学入门路线',
    description: '从最短、最好读的原典开始，再进入散文和小说，最后回头读更艰深的老庄与史书。',
    items: [
      { book: 'lunyu', note: '先读：语录体，每章独立，容易上手。读到《为政》再决定要不要继续。' },
      { book: 'daode', note: '读完《论语》再读：对照儒道两家对“学”和“无为”的不同态度。' },
      { book: 'guwen', note: '穿插着读：一次一篇，体会不同时代的文章笔法。' },
      { book: 'nahan', note: '作为现代对照：看白话文学如何处理同一批主题。' },
      { title: '庄子', author: '庄周', note: '读完《道德经》后再读，会更容易抓住“逍遥”与“无为”的关系。' },
      { title: '世说新语', author: '刘义庆', note: '轻松收尾：魏晋人物的小品，当作古文的休闲读物。' },
    ],
  },
}
