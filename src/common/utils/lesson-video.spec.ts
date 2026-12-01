import { parseYoutubeId, sanitizeChapters } from './lesson-video';

describe('parseYoutubeId', () => {
  const ID = 'dQw4w9WgXcQ';
  it.each([
    [`https://www.youtube.com/watch?v=${ID}`],
    [`https://youtube.com/watch?v=${ID}&t=42s`],
    [`https://m.youtube.com/watch?v=${ID}`],
    [`https://youtu.be/${ID}?si=abc`],
    [`https://www.youtube.com/shorts/${ID}`],
    [`https://www.youtube.com/embed/${ID}`],
    [`https://www.youtube.com/live/${ID}`],
    [`youtube.com/watch?v=${ID}`],
    [ID],
  ])('%s', (url) => expect(parseYoutubeId(url)).toBe(ID));

  it.each([[''], ['https://vimeo.com/123'], ['https://youtube.com/watch?v=short'], ['salom']])(
    'rad etadi: %s',
    (url) => expect(parseYoutubeId(url)).toBeNull(),
  );
});

describe('sanitizeChapters', () => {
  it('tartiblaydi va bo\'shlarini tashlaydi', () => {
    expect(
      sanitizeChapters([{ t: 90, label: 'Qoida' }, { t: 0, label: 'Kirish' }, { t: 5, label: '  ' }, { t: 'x', label: 'a' }]),
    ).toEqual([{ t: 0, label: 'Kirish' }, { t: 90, label: 'Qoida' }]);
  });
  it('massiv bo\'lmasa null', () => expect(sanitizeChapters(null)).toBeNull());
});
