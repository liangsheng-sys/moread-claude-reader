// Demo data (English set). Quotes must be verbatim from books-en.mjs (make-demo checks this).
// s = index into sessions; timestamps are derived from it.
export const story = {
  lang: 'en',
  uiLang: 'en',
  books: {
    war: {
      status: 'reading', section: 1, fraction: 0.4, tags: ['strategy', 'classics'],
      sessions: [
        { ago: 6, hour: 21, min: 10, active: 24, from: 0, to: 0, rounds: 4 },
        { ago: 3, hour: 22, min: 5, active: 31, from: 0, to: 1, rounds: 6 },
        { ago: 0, hour: -1, min: 0, active: 26, from: 1, to: 1, rounds: 6 },
      ],
      annotations: [
        { who: 'me', s: 0, section: 0, quote: 'All warfare is based on deception.', note: 'Reminds me of poker more than war.', style: 'highlight', color: 'yellow' },
        { who: 'claude', s: 0, section: 0, quote: 'The general who wins a battle makes many calculations in his temple ere the battle is fought.', note: 'The battle is won in the planning room. Notice the "temple": in Sun Tzu\'s time this was where the ruler consulted omens and charts, so even the preparation had a ritual weight.', style: 'underline', color: 'blue' },
        { who: 'me', s: 1, section: 1, quote: 'supreme excellence consists in breaking the enemy\'s resistance without fighting', note: 'Best fight is the one you never have to have.', style: 'highlight', color: 'green' },
        { who: 'claude', s: 1, section: 1, quote: 'If you know the enemy and know yourself, you need not fear the result of a hundred battles.', note: 'Most people quote the first half and forget the next two sentences: knowing only yourself means one defeat per victory, and knowing neither means defeat every time. Which of the three describes your last big decision?', style: 'wavy', color: 'purple',
          replies: [['me', 2, 'Honestly, the second one. I knew my side well but never checked the other.'], ['claude', 2, 'That is the most common case. The fix is cheap: before you commit, write down what the other side wants, in their words, not yours.'], ['me', 2, 'And if I can\'t know the enemy at all?'], ['claude', 2, 'Then the text says to expect a loss for every win, so budget for it. It is less a warning than an accounting rule.']] },
        { who: 'claude', s: 2, section: 1, quote: 'the worst policy of all is to besiege walled cities', note: 'The ranking runs from "balk the plans" to "besiege cities": the more the fight depends on brute force, the worse the option. A useful filter for any plan.', style: 'highlight', color: 'yellow' },
        { who: 'me', s: 2, section: 1, quote: 'the highest form of generalship is to balk the enemy\'s plans', note: '', style: 'underline', color: 'blue' },
        { who: 'claude', s: 2, section: 1, quote: 'is not supreme excellence', note: 'Read this one together with chapter I: if every war is deception, then winning without a fight is deception at its most refined.', style: 'wavy', color: 'purple' },
      ],
      messages: [
        { who: 'me', s: 2, section: 1, quote: 'If you know the enemy and know yourself', text: 'Is this really about war, or about decisions in general?' },
        { who: 'claude', s: 2, section: 1, text: 'Both, and that is why it has survived. Giles translates for generals, but the structure is simply information on both sides of the table: what you can do, and what they can do.\n\nIn "Attack by Stratagem" the order matters too: first plans, then alliances, then armies, last cities.' },
        { who: 'me', s: 2, section: 1, text: 'So "breaking resistance without fighting" is the same idea?' },
        { who: 'claude', s: 2, section: 1, text: 'Same family, different angle. Knowing yourself and the enemy is the **input**; winning without fighting is the **goal** it serves. If you really understand them, you can often change the situation so the fight never needs to happen.\n\nIt connects to the "deception" line you highlighted in chapter I.' },
        { who: 'me', s: 2, section: 1, text: 'I used to think this was a book about aggression. It reads more like a book about restraint.' },
        { who: 'claude', s: 2, section: 1, text: 'That is a sharp reading, and I think it is the right one. You have been at it for about twenty-five minutes today, a good time to pause on that thought. Want to move on to "Weak Points and Strong" next?' },
      ],
      notes: [
        { s: 1, title: 'Chapter I: Laying Plans, key points', content: '## Chapter I: Laying Plans\n\n- **War is serious**: "a matter of life and death", so planning comes before everything else.\n- **Deception**: all warfare is based on deception; show weakness where you are strong, distance where you are near.\n- **Calculation**: victory goes to the side that calculated more before the battle began.\n\n### Easy to confuse\n\n- "Temple" here is the ruler\'s council room, not a place of worship in the modern sense.\n- Deception is about the enemy\'s perception, not lying to your own side.\n\n### Self-check\n\n1. Why does Sun Tzu open with the cost of war rather than tactics?\n2. What are the "many calculations" supposed to cover?' },
      ],
      summary: '[Progress] Reading chapter III, "Attack by Stratagem". Chapters I and III annotated.\n[Covered] Deception as the base of war; planning before the battle; "know the enemy and yourself" and the three cases; the ranking from balking plans to besieging cities.\n[Interests and open questions] Thinks of the book as about restraint, not aggression. Admitted to the "know yourself but not the enemy" case in a past decision.\n[Next time] "Weak Points and Strong" and the water metaphor; how deception and restraint fit together.',
    },
    pride: {
      status: 'reading', section: 1, fraction: 0.45, tags: ['novel', 'classics'],
      sessions: [
        { ago: 9, hour: 22, min: 20, active: 18, from: 0, to: 0, rounds: 4 },
        { ago: 1, hour: 21, min: 40, active: 22, from: 1, to: 1, rounds: 6 },
      ],
      annotations: [
        { who: 'me', s: 0, section: 0, quote: 'It is a truth universally acknowledged', note: 'Best opening line, hands down.', style: 'highlight', color: 'green' },
        { who: 'claude', s: 0, section: 0, quote: '"""You want to tell me, and I have no objection to hearing it."""', note: 'Mr. Bennet is teasing. He knows exactly what she wants to say and makes her ask for it. Watch how often the dialogue does the characterization.', style: 'underline', color: 'blue' },
        { who: 'me', s: 1, section: 1, quote: 'he was discovered to be proud', note: 'First impressions in this book never survive.', style: 'highlight', color: 'yellow' },
      ],
      messages: [],
      notes: [],
    },
    alice: {
      status: 'finished', section: 3, fraction: 1, tags: ['novel', 'fantasy'],
      sessions: [
        { ago: 26, hour: 22, min: 0, active: 20, from: 0, to: 0, rounds: 6 },
        { ago: 24, hour: 21, min: 30, active: 22, from: 1, to: 1, rounds: 8 },
        { ago: 21, hour: 8, min: 10, active: 18, from: 2, to: 2, rounds: 5 },
        { ago: 14, hour: 22, min: 15, active: 25, from: 3, to: 3, rounds: 6 },
      ],
      finishedSession: 3,
      annotations: [
        { who: 'claude', s: 0, section: 0, quote: 'and what is the use of a book,""" thought Alice """without pictures or conversations?', note: 'A book about a bored reader who wants pictures and conversations, and then gets nothing but both. Carroll is telling you how to read the rest.', style: 'wavy', color: 'purple' },
        { who: 'me', s: 0, section: 0, quote: 'In another moment down went Alice after it', note: 'No hesitation at all. I love that.', style: 'highlight', color: 'pink' },
        { who: 'claude', s: 1, section: 1, quote: 'I hardly know, sir, just at present', note: 'The Caterpillar asks the biggest question in the book, and Alice answers like a real person: she does not know. Change is the whole book\'s subject.', style: 'highlight', color: 'yellow' },
        { who: 'me', s: 2, section: 2, quote: 'we\'re all mad here', note: 'Funny and a little sad.', style: 'wavy', color: 'purple' },
        { who: 'claude', s: 2, section: 2, quote: '"""You must be,""" said the Cat, """or you wouldn\'t have come here."""', note: 'Look at the logic: it proves nothing, but it sounds airtight. Carroll was a logician, and this is a parody of the very style of argument he taught.', style: 'wavy', color: 'purple',
          replies: [['me', 2, 'So the madness is the argument itself?'], ['claude', 2, 'Close: the argument is perfectly formed and perfectly empty. That is why it works as a joke, and why it is a little unsettling.']] },
        { who: 'claude', s: 3, section: 3, quote: 'Very uncomfortable for the Dormouse', note: 'The tea party is about polite cruelty: everyone is kind in form, and no one listens.', style: 'underline', color: 'blue' },
        { who: 'me', s: 3, section: 3, quote: 'as it\'s asleep, I suppose it doesn\'t mind', note: 'Alice is polite even about the dormouse.', style: 'highlight', color: 'yellow' },
      ],
      messages: [
        { who: 'me', s: 1, section: 1, text: 'Why does the Caterpillar keep asking who she is?' },
        { who: 'claude', s: 1, section: 1, text: 'Because she has just changed size several times, so the old answer no longer fits. It is a children\'s story about identity: who you are when the rules around you keep changing.\n\nWhat did you make of her answer?' },
        { who: 'me', s: 3, section: 3, text: 'Finished. The tea party was my favourite.' },
        { who: 'claude', s: 3, section: 3, text: 'Congratulations on finishing the book. The tea party works because it keeps the form of conversation and drops the point of it. Want me to write up a short note that ties the chapters together?' },
      ],
      notes: [
        { s: 3, title: 'Wonderland: what the madness is doing', content: '## Wonderland: what the madness is doing\n\n- **Chapter I**: a bored reader wants pictures and conversations; the book delivers both, and then breaks the rules of each.\n- **Chapter V**: "I hardly know" is a plain, honest answer to a question that is bigger than it looks.\n- **Chapter VI**: the Cat\'s argument is valid in form and empty in content.\n- **Chapter VII**: polite words with no listening; the tea party is a parody of manners.\n\n### Link between chapters\n\nEach scene takes a normal rule (manners, logic, identity) and keeps its shape while removing its meaning.\n\n### Self-check\n\n1. Why does the Cat\'s argument sound convincing?\n2. What is the Dormouse doing in the tea party scene?' },
      ],
      summary: '[Progress] Finished the excerpts: chapters I, V, VI and VII.\n[Covered] The opening complaint about books without pictures; the Caterpillar\'s question about identity; the Cat\'s empty-but-airtight logic; the tea party as polite cruelty.\n[Interests and open questions] Notices tone and logic in dialogue; picked up on Alice\'s politeness without prompting.\n[Next time] Other nonsense in Carroll, such as the Jabberwocky, and the Queen of Hearts.',
    },
    med: { status: 'unread', tags: ['philosophy'] },
  },
  memories: [
    { global: true, kind: 'habit', ago: 9, text: 'The user likes to read for half an hour before bed, and prefers to form their own view before looking at Claude\'s margin notes.' },
    { global: true, kind: 'interest', ago: 6, text: 'The user likes to find the structure behind a famous line, and often asks "why does it say it this way?"' },
    { book: 'alice', kind: 'insight', ago: 21, text: 'While reading Alice, the user spotted the polite tone of the dialogue on their own, which shows a good ear for voice.' },
    { book: 'war', kind: 'struggle', ago: 3, text: 'The user first read "know the enemy and know yourself" as a slogan and missed the three cases that follow; after discussion, they used it to review their own past decision.' },
    { book: 'alice', kind: 'milestone', ago: 14, text: 'Finished the Alice excerpts, the first novel the user has completed in CC Reader.' },
  ],
  list: {
    name: 'Classics for a slow year',
    description: 'Start with the shortest, most readable classics, then move to longer novels and finally the heavier philosophy.',
    items: [
      { book: 'war', note: 'Start here: short chapters, each one stands alone. Decide after chapter III whether to keep going.' },
      { book: 'med', note: 'Read after The Art of War: compare how two ancient authors treat restraint and effort.' },
      { book: 'pride', note: 'Read alongside: one chapter per evening is a good pace for a first read.' },
      { book: 'alice', note: 'A light counterweight: read for tone and logic, not for plot.' },
      { title: 'The Prince', author: 'Niccolò Machiavelli', note: 'Read after The Art of War, to see how a later author turns strategy into politics.' },
      { title: 'Walden', author: 'Henry David Thoreau', note: 'A quiet finish: pairs well with the "retire into thyself" passage in Meditations.' },
    ],
  },
}
