// Lightweight client-side password guidance. Supabase remains the source of
// truth for password policy; this only drives friendly hints in the UI.
export function passwordStrength(input) {
  const value = String(input || '')
  const length = value.length >= 6
  if (!value) {
    return { score: 0, label: '', checks: { length: false, variety: 0 } }
  }

  const hasLower = /[a-z]/.test(value)
  const hasUpper = /[A-Z]/.test(value)
  const hasDigit = /\d/.test(value)
  const hasSymbol = /[^A-Za-z0-9]/.test(value)
  const variety = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length

  let score = 1
  if (length) {
    if (value.length >= 8 && variety >= 2) score = 2
    if (value.length >= 10 && variety >= 3) score = 3
    if ((value.length >= 12 && variety >= 3) || (value.length >= 10 && variety >= 4)) score = 4
  }

  const labels = ['', 'Weak', 'Fair', 'Good', 'Strong']
  return {
    score,
    label: length ? labels[score] : 'Too short',
    checks: { length, variety },
  }
}
