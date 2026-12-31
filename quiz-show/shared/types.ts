export type Phase = 'lobby' | 'question' | 'locked' | 'reveal' | 'ended'
export type Role = 'host' | 'player'
export type HostAction = 'start' | 'lock' | 'reveal' | 'next' | 'reset' | 'showBoard' | 'hideBoard'

export type ClientMessage =
  | { type: 'host'; action: HostAction }
  | { type: 'schedule'; scheduledAt: number | null }
  | { type: 'load'; quizId: string }
  | { type: 'answer'; picks: number[] }

export interface LeaderboardEntry {
  username: string
  correct: number
  ms: number // total time on correct answers
}

export interface GameState {
  type: 'state'
  role: Role
  phase: Phase
  players: number
  answered?: number
  quizTitle?: string
  index: number
  total: number
  scheduledAt: number | null
  leaderboardClosed: boolean
  question?: { text: string; options: string[]; poll?: boolean; correctCount: number }
  remainingMs: number
  mine?: { picks: number[]; ms: number }
  correct?: number[] // sent only at reveal
  counts?: number[] // live while answers are open, final at reveal
  leaderboard?: LeaderboardEntry[] // top 10, sent once the showrunner starts it
}

export type CountUpdate = {
  type: 'count'
  players: number
  index: number
  phase: Phase
  answered?: number
  counts?: number[]
}
export type ServerMessage = GameState | CountUpdate

export interface Me {
  username: string | null
  email: string
  medals: { showId: string; title: string; date: number; place: number }[]
}