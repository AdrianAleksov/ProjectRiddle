export type Phase = 'lobby' | 'question' | 'locked' | 'reveal'
export type Role = 'host' | 'player'
export type HostAction = 'start' | 'lock' | 'reveal' | 'reset'

export type ClientMessage =
  | { type: 'host'; action: HostAction }
  | { type: 'answer'; picks: number[] }

export interface GameState {
  type: 'state'
  role: Role
  phase: Phase
  players: number
  answered: number
  question?: { text: string; options: string[] }
  remainingMs: number
  mine?: { picks: number[]; ms: number }
  correct?: number[] // sent only at reveal
  counts?: number[] // sent only at reveal
}