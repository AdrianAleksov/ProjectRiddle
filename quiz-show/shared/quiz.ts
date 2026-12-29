export interface Question {
  text: string
  options: string[] // exactly 4
  correct: number[] // positions in options, starting at 0
  durationSeconds: number
}

export interface Quiz {
  version: 1
  title: string
  questions: Question[]
}

function check(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

const isText = (v: unknown) => typeof v === 'string' && v.trim().length > 0 && v.length <= 300

export function parseQuiz(data: any): Quiz {
  check(data?.version === 1, 'version must be 1')
  check(isText(data.title), 'title is missing or too long')
  check(
    Array.isArray(data.questions) && data.questions.length >= 1 && data.questions.length <= 100,
    'a quiz needs 1 to 100 questions',
  )

  const questions = data.questions.map((q: any, n: number): Question => {
    const at = `question ${n + 1}:`
    check(isText(q?.text), `${at} text is missing or too long`)
    check(
      Array.isArray(q.options) && q.options.length === 4 && q.options.every(isText),
      `${at} needs exactly 4 options`,
    )
    check(
      Array.isArray(q.correct) &&
        q.correct.length >= 1 &&
        new Set(q.correct).size === q.correct.length &&
        q.correct.every((i: unknown) => [0, 1, 2, 3].includes(i as number)),
      `${at} correct must list positions from 0 to 3`,
    )
    check(
      Number.isInteger(q.durationSeconds) && q.durationSeconds >= 5 && q.durationSeconds <= 120,
      `${at} durationSeconds must be 5 to 120`,
    )
    return { text: q.text, options: q.options, correct: q.correct, durationSeconds: q.durationSeconds }
  })

  return { version: 1, title: data.title, questions }
}