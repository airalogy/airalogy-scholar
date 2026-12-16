import { pinyin } from 'pinyin-pro'

// Keep syllable boundaries for initials. Only the beginning is a surname;
// e.g. a given name containing 乐 should not always be pronounced Yue.
export const namePinyin = (name: string): string => {
  const value = name.trim()
  if (!/^\p{Script=Han}/u.test(value)) return ''
  const syllables = pinyin(value, {
    type: 'array',
    toneType: 'none',
    mode: 'surname',
    surname: 'head',
    nonZh: 'consecutive',
    v: true,
  })
  if (!/^[a-z]+$/u.test(syllables[0] ?? '')) return ''
  return syllables
    .map((part) => part.toLowerCase())
    .filter((part) => /^[a-z]+$/u.test(part))
    .join(' ')
}

export const indexedName = (name: string): { name: string; name_pinyin: string } => ({
  name,
  name_pinyin: namePinyin(name),
})

// Only apply this normalization to the additional pinyin search, never the original query.
export const normalizePinyin = (value: string): string =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ü|ǖ|ǘ|ǚ|ǜ|u:/gu, 'v')
    .normalize('NFD')
    .replace(/[\u0300\u0301\u0304\u030c]/gu, '')
    .trim()
    .replace(/[\s'’-]+/gu, ' ')

export const pinyinQuery = (value: string): string => {
  const key = normalizePinyin(value).replaceAll(' ', '')
  return /^[a-z]+$/u.test(key) ? key : ''
}

export const validReading = (name: string, reading: string): boolean =>
  /^\p{Script=Han}[\p{Script=Han}\s·]*$/u.test(name.trim()) &&
  reading.split(' ').length === name.match(/\p{Script=Han}/gu)?.length &&
  reading.split(' ').every((part) => /^[a-z]{1,7}$/u.test(part))
