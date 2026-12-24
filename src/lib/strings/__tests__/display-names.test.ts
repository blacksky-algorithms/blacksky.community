import {hasVisibleCharacters} from '../display-names'

describe('hasVisibleCharacters', () => {
  it.each([
    'Alice',
    ' a ',
    '\u{1F469}\u200D\u{1F4BB}',
    '\u2764\uFE0F',
    '\u30A2',
  ])('is true of %j', name => {
    expect(hasVisibleCharacters(name)).toBe(true)
  })

  it.each([
    '',
    '   ',
    '\u200B',
    '\u3164',
    '\u115F\u1160',
    '\uFFA0\u00AD',
    '\u2060\uFEFF',
    '\u034F\uFE0F',
  ])('is false of %j', name => {
    expect(hasVisibleCharacters(name)).toBe(false)
  })
})
