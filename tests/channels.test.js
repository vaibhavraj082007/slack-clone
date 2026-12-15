import { describe, expect, it } from 'vitest'
import {
  extractOwnAvatarPath,
  formatChannelLabel,
  normalizeChannelName,
} from '../src/utils/channels.js'

describe('normalizeChannelName', () => {
  it('lowercases, strips disallowed punctuation, and collapses spaces to dashes', () => {
    expect(normalizeChannelName('  Launch Room! #1  ')).toBe('launch-room-1')
    expect(normalizeChannelName('design_ops-2026')).toBe('design_ops-2026')
    expect(normalizeChannelName('   ')).toBe('')
  })
})

describe('formatChannelLabel', () => {
  const meId = 'u-me'
  const profiles = {
    'u-me': { id: 'u-me', username: 'Ada' },
    'u-ben': { id: 'u-ben', username: 'Ben' },
  }

  it('formats standard and private channels with # prefix', () => {
    expect(formatChannelLabel({ name: 'general', is_dm: false }, meId, profiles)).toBe('# general')
    expect(formatChannelLabel({ name: 'secret', is_dm: false, is_private: true }, meId, profiles)).toBe('# secret')
  })

  it('formats DMs with @ and the other user name or fallback', () => {
    expect(formatChannelLabel({ name: 'u-ben_u-me', is_dm: true }, meId, profiles)).toBe('@ Ben')
    expect(formatChannelLabel({ name: 'u-me_u-unknown', is_dm: true }, meId, profiles)).toBe('@ direct message')
    expect(formatChannelLabel(null, meId, profiles)).toBe('')
  })
})

describe('extractOwnAvatarPath', () => {
  const base = 'https://proj.supabase.co/storage/v1/object/public/avatars'

  it('extracts decoded object path inside own folder', () => {
    expect(extractOwnAvatarPath(`${base}/u1/123-pic%201.png?v=2`, 'u1')).toBe('u1/123-pic 1.png')
  })

  it('rejects paths outside own folder or external URLs', () => {
    expect(extractOwnAvatarPath(`${base}/u2/pic.png`, 'u1')).toBeNull()
    expect(extractOwnAvatarPath('https://lh3.googleusercontent.com/avatar', 'u1')).toBeNull()
    expect(extractOwnAvatarPath(null, 'u1')).toBeNull()
  })
})
