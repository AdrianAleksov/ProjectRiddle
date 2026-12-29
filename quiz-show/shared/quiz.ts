export interface Question {
  text: string
  options: string[] // 2 to 4
  poll?: boolean // audience vote: no correct answer, not scored
  correct: number[] // positions in options, starting at 0
  durationSeconds: number
}

export interface Quiz {
  version: 1
  title: string
  lastEdited?: string // ISO date, set when saved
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
      Array.isArray(q.options) && q.options.length >= 2 && q.options.length <= 4 && q.options.every(isText),
      `${at} needs 2 to 4 filled-in answers`,
    )
    const poll = q.poll === true
    check(
      Array.isArray(q.correct) &&
        new Set(q.correct).size === q.correct.length &&
        q.correct.every((i: any) => Number.isInteger(i) && i >= 0 && i < q.options.length),
      `${at} correct must list positions of existing answers`,
    )
    check(poll ? q.correct.length === 0 : q.correct.length >= 1,
      poll ? `${at} a vote can't have correct answers` : `${at} mark at least one correct answer`,
    )
    check(
      Number.isInteger(q.durationSeconds) && q.durationSeconds >= 5 && q.durationSeconds <= 120,
      `${at} durationSeconds must be 5 to 120`,
    )
    return { text: q.text, options: q.options, poll, correct: q.correct, durationSeconds: q.durationSeconds }
  })

  const lastEdited = Number.isNaN(Date.parse(data.lastEdited)) ? undefined : String(data.lastEdited)
  return { version: 1, title: data.title, lastEdited, questions }
}