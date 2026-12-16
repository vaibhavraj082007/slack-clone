import { describe, expect, it } from 'vitest'
import { passwordStrength } from '../src/utils/password.js'

describe('passwordStrength', () => {
  it('returns no score for an empty password', () => {
    expect(passwordStrength('')).toMatchObject({ score: 0, label: '' })
  })

  it('flags passwords shorter than 6 characters', () => {
    expect(passwordStrength('abc')).toMatchObject({ score: 1, label: 'Too short' })
  })

  it('scores simple passwords as weak', () => {
    expect(passwordStrength('abcdef')).toMatchObject({ score: 1, label: 'Weak' })
  })

  it('scores moderate passwords as fair', () => {
    expect(passwordStrength('secret12')).toMatchObject({ score: 2, label: 'Fair' })
  })

  it('scores long mixed passwords as good and strong', () => {
    expect(passwordStrength('Secret1234')).toMatchObject({ score: 3, label: 'Good' })
    expect(passwordStrength('Secret1234!')).toMatchObject({ score: 4, label: 'Strong' })
  })
})
