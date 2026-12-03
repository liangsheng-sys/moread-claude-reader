// Public-domain English books used for the demo library. Only short excerpts.
export const books = [
  {
    key: 'pride', dir: 'Literature', file: 'Pride and Prejudice.epub', title: 'Pride and Prejudice', author: 'Jane Austen', lang: 'en',
    cover: { title: 'Pride and Prejudice', subtitle: 'A Novel', author: 'Jane Austen', lang: 'en', bg: '#e8d9d6', bg2: '#d7bfbb', fg: '#3a2326', accent: '#8d3b45', layout: 'center' },
    chapters: [
      { title: 'Chapter 1', paras: [
        'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.',
        'However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one or other of their daughters.',
        '"""My dear Mr. Bennet,""" said his lady to him one day, """have you heard that Netherfield Park is let at last?"""',
        'Mr. Bennet replied that he had not.',
        '"""But it is,""" returned she; """for Mrs. Long has just been here, and she told me all about it."""',
        'Mr. Bennet made no answer.',
        '"""Do you not want to know who has taken it?""" cried his wife impatiently.',
        '"""You want to tell me, and I have no objection to hearing it."""',
        'This was invitation enough.',
      ] },
      { title: 'Chapter 3', paras: [
        'Mr. Darcy soon drew the attention of the room by his fine, tall person, handsome features, noble mien, and the report which was in general circulation within five minutes after his entrance, of his having ten thousand a year. The gentlemen pronounced him to be a fine figure of a man, the ladies declared he was much handsomer than Mr. Bingley, and he was looked at with great admiration for about half the evening, till his manners gave a disgust which turned the tide of his popularity; for he was discovered to be proud; to be above his company, and above being pleased; and not all his large estate in Derbyshire could then save him from having a most forbidding countenance, and being unworthy to be compared with his friend.',
      ] },
      { title: 'Chapter 34', paras: [
        'He sat down for a few moments, and then getting up, walked about the room. Elizabeth was surprised, but said not a word. After a silence of several minutes, he came towards her in an agitated manner, and thus began:',
        '"""In vain have I struggled. It will not do. My feelings will not be repressed. You must allow me to tell you how ardently I admire and love you."""',
        'Elizabeth\'s astonishment was beyond expression. She stared, coloured, doubted, and was silent.',
      ] },
    ],
  },
  {
    key: 'alice', dir: 'Literature', file: 'Alice in Wonderland.epub', title: 'Alice\'s Adventures in Wonderland', author: 'Lewis Carroll', lang: 'en',
    cover: { title: 'Alice\'s Adventures in Wonderland', subtitle: 'Lewis Carroll', author: 'Illustrated Edition', lang: 'en', bg: '#cfe3df', bg2: '#a9cbc6', fg: '#1d3b3a', accent: '#b8442f', layout: 'center' },
    chapters: [
      { title: 'Chapter I. Down the Rabbit-Hole', paras: [
        'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it, """and what is the use of a book,""" thought Alice """without pictures or conversations?"""',
        'So she was considering in her own mind (as well as she could, for the hot day made her feel very sleepy and stupid), whether the pleasure of making a daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly a White Rabbit with pink eyes ran close by her.',
        'There was nothing so very remarkable in that; nor did Alice think it so very much out of the way to hear the Rabbit say to itself, """Oh dear! Oh dear! I shall be late!""" (when she thought it over afterwards, it occurred to her that she ought to have wondered at this, but at the time it all seemed quite natural); but when the Rabbit actually took a watch out of its waistcoat-pocket, and looked at it, and then hurried on, Alice started to her feet, for it flashed across her mind that she had never before seen a rabbit with either a waistcoat-pocket, or a watch to take out of it, and burning with curiosity, she ran across the field after it, and fortunately was just in time to see it pop down a large rabbit-hole under the hedge.',
        'In another moment down went Alice after it, never once considering how in the world she was to get out again.',
      ] },
      { title: 'Chapter V. Advice from a Caterpillar', paras: [
        '"""Who are you?""" said the Caterpillar.',
        'This was not an encouraging opening for a conversation. Alice replied, rather shyly, """I""�I hardly know, sir, just at present""�at least I know who I was when I got up this morning, but I think I must have been changed several times since then."""',
      ] },
      { title: 'Chapter VI. Pig and Pepper', paras: [
        '"""But I don\'t want to go among mad people,""" Alice remarked.',
        '"""Oh, you can\'t help that,""" said the Cat: """we\'re all mad here. I\'m mad. You\'re mad."""',
        '"""How do you know I\'m mad?""" said Alice.',
        '"""You must be,""" said the Cat, """or you wouldn\'t have come here."""',
      ] },
      { title: 'Chapter VII. A Mad Tea-Party', paras: [
        'There was a table set out under a tree in front of the house, and the March Hare and the Hatter were having tea at it: a Dormouse was sitting between them, fast asleep, and the other two were using it as a cushion, resting their elbows on it, and talking over its head. """Very uncomfortable for the Dormouse,""" thought Alice; """only, as it\'s asleep, I suppose it doesn\'t mind."""',
      ] },
    ],
  },
  {
    key: 'war', dir: 'Philosophy', file: 'The Art of War.epub', title: 'The Art of War', author: 'Sun Tzu (trans. Lionel Giles)', lang: 'en',
    cover: { title: 'The Art of War', subtitle: 'Sun Tzu', author: 'Translated by Lionel Giles', lang: 'en', bg: '#262a33', bg2: '#15171d', fg: '#efe6d2', accent: '#c8553d', layout: 'center' },
    chapters: [
      { title: 'I. Laying Plans', paras: [
        'Sun Tzu said: The art of war is of vital importance to the State.',
        'It is a matter of life and death, a road either to safety or to ruin. Hence it is a subject of inquiry which can on no account be neglected.',
        'All warfare is based on deception. Hence, when we are able to attack, we must seem unable; when using our forces, we must seem inactive; when we are near, we must make the enemy believe we are far away; when far away, we must make him believe we are near.',
        'The general who wins a battle makes many calculations in his temple ere the battle is fought. The general who loses a battle makes but few calculations beforehand. Thus do many calculations lead to victory, and few calculations to defeat: how much more no calculation at all!',
      ] },
      { title: 'III. Attack by Stratagem', paras: [
        'To fight and conquer in all your battles is not supreme excellence; supreme excellence consists in breaking the enemy\'s resistance without fighting.',
        'Thus the highest form of generalship is to balk the enemy\'s plans; the next best is to prevent the junction of the enemy\'s forces; the next in order is to attack the enemy\'s army in the field; and the worst policy of all is to besiege walled cities.',
        'Hence the saying: If you know the enemy and know yourself, you need not fear the result of a hundred battles. If you know yourself but not the enemy, for every victory gained you will also suffer a defeat. If you know neither the enemy nor yourself, you will succumb in every battle.',
      ] },
      { title: 'VI. Weak Points and Strong', paras: [
        'Military tactics are like unto water; for water in its natural course runs away from high places and hastens downwards. So in war, the way is to avoid what is strong and to strike at what is weak.',
        'Water shapes its course according to the nature of the ground over which it flows; the soldier works out his victory in relation to the foe whom he is facing. Therefore, just as water retains no constant shape, so in warfare there are no constant conditions.',
      ] },
      { title: 'VII. Maneuvering', paras: [
        'Let your plans be dark and impenetrable as night, and when you move, fall like a thunderbolt.',
      ] },
    ],
  },
  {
    key: 'med', dir: 'Philosophy', file: 'Meditations.epub', title: 'Meditations', author: 'Marcus Aurelius (trans. George Long)', lang: 'en',
    cover: { title: 'Meditations', subtitle: 'Marcus Aurelius', author: 'Translated by George Long', lang: 'en', bg: '#33405a', bg2: '#202a3d', fg: '#f1ead8', accent: '#d6b266', layout: 'band' },
    chapters: [
      { title: 'Book II', paras: [
        'Begin the morning by saying to thyself, I shall meet with the busy-body, the ungrateful, arrogant, deceitful, envious, unsocial. All these things happen to them by reason of their ignorance of what is good and evil.',
      ] },
      { title: 'Book IV', paras: [
        'Men seek retreats for themselves, houses in the country, sea-shores, and mountains; and thou too art wont to desire such things very much. But this is altogether a mark of the most common sort of men, for it is in thy power whenever thou shalt choose to retire into thyself. For nowhere either with more quiet or more freedom from trouble does a man retire than into his own soul.',
        'Take away thy opinion, and then there is taken away the complaint, """I have been harmed.""" Take away the complaint, """I have been harmed,""" and the harm is taken away.',
      ] },
      { title: 'Book V', paras: [
        'In the morning when thou risest unwillingly, let this thought be present""�I am rising to the work of a human being. Why then am I dissatisfied if I am going to do the things for which I exist and for which I was brought into the world? Or have I been made for this, to lie in the bed-clothes and keep myself warm?',
      ] },
      { title: 'Book VI', paras: [
        'The best way of avenging thyself is not to become like the wrong doer.',
      ] },
      { title: 'Book XII', paras: [
        'If it is not right do not do it: if it is not true do not say it.',
      ] },
    ],
  },
]
