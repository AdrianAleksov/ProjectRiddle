import { RegExpMatcher, englishDataset, englishRecommendedTransformers } from 'obscenity'
import lists from 'naughty-words' // multilingual list (LDNOOBW, CC BY 4.0)

// Add your own words here, in lowercase. The public lists have no Bulgarian.
const CUSTOM: string[] = []
const RESERVED = ['admin', 'showrunner', 'moderator', 'host']

// Catches English words with disguises such as repeated letters or symbols
const english = new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers })

const simplify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[013457]/g, (d) => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' })[d]!)
    .replace(/[_ ]/g, '')

const banned = [...new Set([...Object.values(lists).flat(), ...CUSTOM].map(simplify))].filter(Boolean)
const exact = new Set(banned)
const long = banned.filter((word) => word.length >= 5) // short words only match on their own

export function usernameProblem(name: string) {
  if (!/^[\p{L}\p{N}_]{3,20}$/u.test(name)) return 'Use 3 to 20 letters, numbers or _ (no spaces)'
  const plain = simplify(name)
  const parts = [plain, ...name.split('_').map(simplify)]
  const offensive =
    english.hasMatch(name) ||
    english.hasMatch(plain) ||
    parts.some((part) => exact.has(part)) ||
    long.some((word) => plain.includes(word))
  // Harmless to the database (queries are parameterised), but not wanted on a leaderboard
  const looksLikeCode = /droptable|deletefrom|insertinto|unionselect|selectfrom/.test(plain)
  if (RESERVED.includes(plain) || offensive || looksLikeCode) return 'That username is not allowed'
  return ''
}