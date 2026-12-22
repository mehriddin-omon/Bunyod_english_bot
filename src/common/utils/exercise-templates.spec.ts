import { gradeTemplateItem, gapAnswersOf, isScoredItem, NO_ERROR_ANSWER, ExerciseSettings, eq } from './exercise-templates';

const S: ExerciseSettings = { v: 1 };
const g = (type: string, item: any, ans: string, settings: ExerciseSettings = S) =>
  gradeTemplateItem(type, settings, { options: null, meta: null, ...item }, ans);

describe('exercise-templates: baholash', () => {
  it('G7 tuzatish: butun gap yoki faqat o\'zgargan qism', () => {
    const item = { itemText: 'The water boils. Can you turn it off?', correctAnswer: 'false', meta: { fixes: ['The water is boiling. Can you turn it off?'] } };
    const T: ExerciseSettings = { v: 1, mode: 'tf_fix' } as ExerciseSettings;
    const a = (fix: string) => JSON.stringify({ v: 'false', fix });
    expect(g('true_false', item, a('The water is boiling. Can you turn it off?'), T)).toBe(true);
    expect(g('true_false', item, a('is boiling'), T)).toBe(true);
    expect(g('true_false', item, a('is'), T)).toBe(false);
    expect(g('true_false', item, a('boils'), T)).toBe(false);
    const part = { itemText: 'Look! That man opens the door.', correctAnswer: 'false', meta: { fixes: ['is opening'] } };
    expect(g('true_false', part, a('Look! That man is opening the door.'), T)).toBe(true);
  });
  it('qisqartmalar to\'liq shaklga teng (aren\'t = are not)', () => {
    expect(eq("aren't", 'are not')).toBe(true);
    expect(eq("I'm", 'I am')).toBe(true);
    expect(eq("'m", 'am')).toBe(true);
    expect(eq("'s", 'is')).toBe(true);
    expect(eq("He's not", 'he is not')).toBe(true);
    expect(eq("doesn't know", 'does not know')).toBe(true);
    expect(eq("can't", 'cannot')).toBe(true);
    expect(eq("won't", 'will not')).toBe(true);
    expect(eq("They're", 'they are')).toBe(true);
    expect(eq("Ali's book", 'Ali is book')).toBe(false);
    expect(eq("isn't", 'is')).toBe(false);
    const gap = { itemText: 'We [are not] in the park.', correctAnswer: 'are not' };
    expect(g('fill_in_blank', gap, '["aren\'t"]')).toBe(true);
  });
  it('1 Variant tanlash — bir nechta to\'g\'ri (multi)', () => {
    const item = {
      itemText: 'Which are countable nouns?',
      correctAnswer: 'apple, chair',
      options: [
        { text: 'apple', isCorrect: true },
        { text: 'water', isCorrect: false },
        { text: 'chair', isCorrect: true },
      ],
    };
    const M: ExerciseSettings = { v: 1, multi: true };
    expect(g('multiple_choice', item, '["apple","chair"]', M)).toBe(true);
    expect(g('multiple_choice', item, '["Chair","apple"]', M)).toBe(true);
    expect(g('multiple_choice', item, '["apple"]', M)).toBe(false);
    expect(g('multiple_choice', item, '["apple","chair","water"]', M)).toBe(false);
    expect(g('multiple_choice', item, '[]', M)).toBe(false);
    expect(g('multiple_choice', item, 'apple', M)).toBe(false);
  });
  it('1 Variant tanlash — matn yoki harf bilan', () => {
    const item = {
      itemText: 'What is the relationship?',
      correctAnswer: 'workman and customer',
      options: [
        { text: 'art teacher and pupil', isCorrect: false },
        { text: 'workman and customer', isCorrect: true },
        { text: 'architect and designer', isCorrect: false },
      ],
    };
    expect(g('multiple_choice', item, 'workman and customer')).toBe(true);
    expect(g('multiple_choice', item, 'B')).toBe(true);
    expect(g('multiple_choice', item, 'A')).toBe(false);
    expect(g('multiple_choice', item, '')).toBe(false);
  });

  it("2 Bo'sh joy — muqobillar, bir nechta bo'sh joy, katta-kichik harf", () => {
    const one = { itemText: 'from Monday to Saturday ____', correctAnswer: 'June 23', meta: { gaps: [['June 23', '23 June']] } };
    expect(g('fill_in_blank', one, '23 june')).toBe(true);
    expect(g('fill_in_blank', one, '["June 23"]')).toBe(true);
    expect(g('fill_in_blank', one, 'June 24')).toBe(false);
    const two = {
      itemText: 'Alice ____ (hurt) herself while she ____ (play) football.',
      correctAnswer: 'hurt',
      meta: { gaps: [['hurt'], ['was playing']] },
    };
    expect(g('fill_in_blank', two, '["hurt","was playing"]')).toBe(true);
    expect(g('fill_in_blank', two, '["hurt","played"]')).toBe(false);
    expect(g('fill_in_blank', two, 'hurt')).toBe(false);
  });

  it("2 Bo'sh joy — eski format (meta yo'q)", () => {
    expect(gapAnswersOf('Ali ____ a student.', 'is', null)).toEqual([['is']]);
    expect(g('fill_in_blank', { itemText: 'Ali ____ a student.', correctAnswer: 'is' }, 'IS')).toBe(true);
  });

  it("3 So'z banki", () => {
    const item = { itemText: 'He always ____ a suit to work.', correctAnswer: 'wears', meta: { gaps: [['wears']] } };
    expect(g('word_bank', item, 'wears')).toBe(true);
    expect(g('word_bank', item, 'wear')).toBe(false);
  });

  it('4 Moslashtirish va 5 Rasmda belgilash — kalit bilan', () => {
    expect(g('matching', { itemText: 'Speaker 1', correctAnswer: 'A' }, 'a')).toBe(true);
    expect(g('matching', { itemText: 'Sophie', correctAnswer: 'she' }, 'she')).toBe(true);
    expect(g('map_labelling', { itemText: 'School', correctAnswer: 'G' }, 'H')).toBe(false);
  });

  it("6 To'g'ri/Noto'g'ri — T/F, T/F/NG va tuzatish", () => {
    expect(g('true_false', { itemText: 'x', correctAnswer: 'true' }, 'true')).toBe(true);
    expect(g('true_false', { itemText: 'x', correctAnswer: 'not_given' }, 'not_given', { v: 1, mode: 'tfng' })).toBe(true);
    expect(g('true_false', { itemText: 'x', correctAnswer: 'false' }, 'not_given', { v: 1, mode: 'tfng' })).toBe(false);
    const fix = { itemText: 'The water boils. Can you turn it off?', correctAnswer: 'false', meta: { fixes: ['is boiling'] } };
    const mode: ExerciseSettings = { v: 1, mode: 'tf_fix' };
    expect(g('true_false', fix, JSON.stringify({ v: 'false', fix: 'is boiling' }), mode)).toBe(true);
    expect(g('true_false', fix, JSON.stringify({ v: 'false', fix: 'The water is boiling.' }), mode)).toBe(true);
    expect(g('true_false', fix, JSON.stringify({ v: 'false', fix: 'boils' }), mode)).toBe(false);
    expect(g('true_false', fix, JSON.stringify({ v: 'false', fix: '' }), mode)).toBe(false);
    expect(g('true_false', fix, 'false', mode)).toBe(false);
  });

  it('Reading R4 — variant tanlash ichida True / False / Not Given', () => {
    const tf = { itemText: 'The museum opens at 9.', correctAnswer: 'not_given', meta: { kind: 'tfng' as const } };
    const st: ExerciseSettings = { v: 1, letters: 4 };
    expect(g('multiple_choice', tf, 'not_given', st)).toBe(true);
    expect(g('multiple_choice', tf, 'false', st)).toBe(false);
    const mc = { itemText: 'Why?', correctAnswer: 'B', options: [{ text: 'A', isCorrect: false }, { text: 'B', isCorrect: true }] };
    expect(g('multiple_choice', mc, 'B', st)).toBe(true);
  });

  it("Reading R5 — variant tanlash ichida matndagi bo'sh joy", () => {
    const gap = { itemText: 'Dinosaurs made ____', correctAnswer: 'noises', meta: { kind: 'gap' as const, gaps: [['noises', 'sounds']] } };
    const st: ExerciseSettings = { v: 1, letters: 4 };
    expect(g('multiple_choice', gap, 'Sounds', st)).toBe(true);
    expect(g('multiple_choice', gap, 'songs', st)).toBe(false);
  });

  it('7 Gap tuzish — asosiy va muqobil tartib', () => {
    const item = {
      itemText: 'they / go / running / every morning',
      correctAnswer: 'they go running every morning',
      meta: { alts: ['every morning they go running'] },
    };
    expect(g('sentence_order', item, 'They go running every morning.')).toBe(true);
    expect(g('sentence_order', item, 'every morning they go running')).toBe(true);
    expect(g('sentence_order', item, 'go they running every morning')).toBe(false);
  });

  it('8 Tarjima — avtomatik rejimda ballga kiradi, qo\'lda — yo\'q', () => {
    const item = { itemText: 'Men har hafta Toshkentga boraman.', correctAnswer: 'I go to Tashkent every week.', meta: { alts: ['Every week I go to Tashkent.'] } };
    expect(g('translation', item, 'every week, I go to Tashkent')).toBe(true);
    expect(isScoredItem('translation', { v: 1, grading: 'auto' }, item)).toBe(true);
    expect(isScoredItem('translation', { v: 1, grading: 'manual' }, item)).toBe(false);
    expect(isScoredItem('fill_in_blank', S, { ...item, meta: { example: true } })).toBe(false);
  });

  it("9 Xatoni tuzating — xato bor / xato yo'q", () => {
    const wrong = { itemText: 'Lucy wash her hair every day.', correctAnswer: 'Lucy washes her hair every day.' };
    expect(g('error_correction', wrong, 'Lucy washes her hair every day')).toBe(true);
    expect(g('error_correction', wrong, NO_ERROR_ANSWER)).toBe(false);
    const ok = { itemText: 'I am visiting my grandparents these days.', correctAnswer: 'I am visiting my grandparents these days.', meta: { noError: true } };
    expect(g('error_correction', ok, NO_ERROR_ANSWER)).toBe(true);
    expect(g('error_correction', ok, 'I visit my grandparents these days.')).toBe(false);
  });
});

describe("exercise-templates: yozma javob normalizatsiyasi (Listening/Reading bo'sh joylar)", () => {
  const gap = (key: string, ans: string) => g('fill_in_blank', { itemText: 'Leave school at: ____', correctAnswer: key }, ans);

  it('vaqt: raqam ichidagi bo\'sh joy, nuqta/ikki nuqta, nol, o\'clock', () => {
    for (const a of ['7:45', '7: 45', '7 :45', ' 7 : 45 ', '7.45', '07:45', '7.45.', '"7:45"']) expect(gap('7:45', a)).toBe(true);
    expect(gap('7:00', "7 o'clock")).toBe(true);
    expect(gap('10.30', '10:30')).toBe(true);
    expect(gap('7:45', '7:54')).toBe(false);
    expect(gap('7:45', '745')).toBe(false);
    expect(gap('7:45', '8:45')).toBe(false);
  });

  it('am/pm: yozilish shakllari; kalitda bo\'lmasa ham qabul; am ≠ pm', () => {
    for (const a of ['7:45 am', '7:45am', '7.45 a.m.', '7:45 AM', '7:45 a. m.']) expect(eq(a, '7:45 a.m.')).toBe(true);
    expect(gap('7:45', '7:45 a.m.')).toBe(true);
    expect(gap('7:45 am', '7:45')).toBe(true);
    expect(eq('7:45 am', '7:45 pm')).toBe(false);
    expect(eq('I am here', 'I here')).toBe(false);
  });

  it('raqam so\'zlari, tartib qo\'shimchasi, minglik ajratgich, valyuta', () => {
    expect(gap('3', 'three')).toBe(true);
    expect(gap('25', 'twenty-five')).toBe(true);
    expect(gap('25', 'twenty five')).toBe(true);
    expect(gap('11 June', '11th June')).toBe(true);
    expect(gap('1500', '1,500')).toBe(true);
    expect(gap('50', '£50')).toBe(true);
    expect(gap('£ 50', '50')).toBe(true);
    expect(gap('3', 'four')).toBe(false);
    expect(gap('1500', '15,00')).toBe(false);
  });

  it("katta harf, ortiqcha bo'sh joy, tinish belgisi, chiziqcha", () => {
    expect(gap('coach', ' Coach. ')).toBe(true);
    expect(gap('part-time', 'part time')).toBe(true);
    expect(gap('Green Street', 'green   street,')).toBe(true);
    expect(gap('water', 'food')).toBe(false);
    expect(gap('videos', 'video')).toBe(false);
  });
});
