/// <reference types="node" />

import { DurableObject } from 'cloudflare:workers'
import { scryptSync, timingSafeEqual, randomBytes } from 'node:crypto'

// Password hashing is deliberately slow, so it runs here and not in the Worker
const derive = (password: string, salt: Buffer) =>
  scryptSync(password.normalize('NFKC'), salt, 32, { N: 16384, r: 8, p: 5 })

export class PasswordHasher extends DurableObject<Env> {
  hash(password: string) {
    const salt = randomBytes(16)
    return `${salt.toString('hex')}:${derive(password, salt).toString('hex')}`
  }

  verify(password: string, stored: string | null) {
    // Unknown accounts do the same work, so timing doesn't reveal who is registered
    const [salt, hash] = (stored ?? `${'0'.repeat(32)}:${'0'.repeat(64)}`).split(':')
    return timingSafeEqual(derive(password, Buffer.from(salt, 'hex')), Buffer.from(hash, 'hex'))
  }
}