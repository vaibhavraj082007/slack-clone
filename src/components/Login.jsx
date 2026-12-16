import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { passwordStrength } from '../utils/password.js'

const RESEND_COOLDOWN = 60
const RESET_MIN_PASSWORD = 8
const RESET_CODE_MESSAGE = 'If an account exists for this email, we sent a 6-digit code.'
const DRAFT_KEY = 'slackly_signup_draft'
const DRAFT_MAX_AGE = 24 * 60 * 60 * 1000
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const SIGNUP_STEPS = [
  { key: 'name', label: 'Name' },
  { key: 'email', label: 'Email' },
  { key: 'otp', label: 'Verify' },
  { key: 'password', label: 'Password' },
]
const STEP_TITLE = {
  name: 'Create your account',
  email: 'Add your email',
  otp: 'Verify your email',
  password: 'Set your password',
}

const isNetworkError = err =>
  err?.name === 'AuthRetryableFetchError' ||
  err?.status === 0 ||
  /network|fetch|load failed/i.test(err?.message || '')

function readDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    if (parsed.savedAt && Date.now() - Number(parsed.savedAt) > DRAFT_MAX_AGE) {
      localStorage.removeItem(DRAFT_KEY)
      return null
    }
    if (!['name', 'email', 'otp'].includes(parsed.step)) return null
    const cooldownUntil = Number(parsed.cooldownUntil) || 0
    return {
      step: parsed.step,
      name: typeof parsed.name === 'string' ? parsed.name.slice(0, 50) : '',
      email: typeof parsed.email === 'string' ? parsed.email.slice(0, 254) : '',
      cooldownUntil: cooldownUntil > Date.now() ? cooldownUntil : 0,
    }
  } catch {
    return null
  }
}

function writeDraft(draft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() }))
  } catch {
    // Storage may be unavailable (private mode); the flow still works in memory.
  }
}

function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY) } catch {}
}

// Supabase's signUp needs a password to create the account and send the
// "Confirm Signup" OTP. We use a random one that is never stored or shown, let
// the user verify their email, then replace it with the password they pick.
function makeTempPassword() {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  const body = Array.from(bytes, b => b.toString(36).padStart(2, '0')).join('')
  return `Tp!9a${body}`
}

function signUpErrorMessage(err) {
  const msg = err?.message || ''
  if (isNetworkError(err)) return 'Could not reach the server. Check your connection and try again.'
  if (err?.code === 'user_already_exists' || /already registered|already exists|already been registered/i.test(msg)) {
    return 'This email is already registered. Log in instead, or use a different email.'
  }
  if (err?.status === 429 || /rate limit|too many|security purposes/i.test(msg)) {
    return 'Too many attempts. Please wait a moment and try again.'
  }
  if (/invalid.*email|email.*invalid|unable to validate email/i.test(msg)) return 'Enter a valid email address.'
  if (/password/i.test(msg)) return 'We could not create your account. Please try again.'
  return 'We could not send your verification code. Please try again.'
}

function verifyErrorMessage(err) {
  const msg = err?.message || ''
  if (isNetworkError(err)) return 'Could not reach the server. Check your connection and try again.'
  if (err?.status === 429 || /rate limit|too many|security purposes/i.test(msg)) return 'Too many attempts. Please wait a moment and try again.'
  const expired = err?.code === 'otp_expired' || /expired/i.test(msg)
  const invalid = /invalid|incorrect/i.test(msg)
  if (expired && invalid) return 'That code is incorrect or has expired. Check the email or resend a new code.'
  if (expired) return 'That code has expired. Resend a new code and try again.'
  if (invalid) return "That code isn't right. Check the email and try again."
  return 'We could not verify that code. Please try again.'
}

function resendErrorMessage(err) {
  const msg = err?.message || ''
  if (isNetworkError(err)) return 'Could not reach the server. Check your connection and try again.'
  if (err?.status === 429 || /rate limit|too many|security purposes|seconds/i.test(msg)) return 'Please wait a moment before requesting another code.'
  return 'We could not resend the code. Please try again.'
}

function passwordErrorMessage(err) {
  const msg = err?.message || ''
  if (isNetworkError(err)) return 'Could not reach the server. Check your connection and try again.'
  if (/session missing|not authenticated|invalid jwt|jwt expired/i.test(msg)) return 'Your session has expired. Please request a new reset code.'
  if (/rate limit|too many/i.test(msg) || err?.status === 429) return 'Too many attempts. Please wait a moment and try again.'
  if (/different from the old|should be different/i.test(msg) || err?.code === 'same_password') return "Choose a password you haven't used before."
  if (/weak|easy to guess|pwned|leaked/i.test(msg) || err?.code === 'weak_password') return 'That password is too weak. Choose a stronger one.'
  if (/characters/i.test(msg)) return msg
  return 'We could not save your password. Please try again.'
}

function loginErrorMessage(err) {
  const msg = err?.message || ''
  if (isNetworkError(err)) return 'Could not reach the server. Check your connection and try again.'
  if (/invalid login credentials|invalid_grant/i.test(msg)) return 'Incorrect email or password. Please try again.'
  if (/email not confirmed/i.test(msg)) return 'Please verify your email first. Check your inbox for the verification code.'
  if (err?.status === 429 || /rate limit|too many|security purposes/i.test(msg)) return 'Too many attempts. Please wait a moment and try again.'
  return msg || 'Could not log in. Please try again.'
}

function isUnknownAccountError(err) {
  const msg = err?.message || ''
  return (
    err?.code === 'user_not_found' ||
    /user.*not found|not found.*user|no user|no account|account.*not found|not registered|unregistered|does not exist/i.test(msg)
  )
}

function resetErrorMessage(err) {
  const msg = err?.message || ''
  if (isNetworkError(err)) return 'Could not reach the server. Check your connection and try again.'
  if (err?.status === 429 || /rate limit|too many|security purposes/i.test(msg)) return 'Too many reset requests. Please wait a moment and try again.'
  if (/invalid.*email|email.*invalid|unable to validate email/i.test(msg)) return 'Enter a valid email address.'
  return 'We could not send the code. Please try again.'
}

function PasswordInput({ inputRef, name, placeholder, autoComplete, value, onChange, disabled, visible, onToggle, ariaLabel }) {
  return (
    <div className="pw-field">
      <input
        ref={inputRef}
        type={visible ? 'text' : 'password'}
        name={name}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder}
        autoComplete={autoComplete}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
      <button
        type="button"
        className="pw-toggle"
        onClick={onToggle}
        disabled={disabled}
        aria-label={visible ? 'Hide password' : 'Show password'}
        title={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? 'Hide' : 'Show'}
      </button>
    </div>
  )
}

function StrengthMeter({ value, minLength = 6 }) {
  if (!value) {
    return <p className="pw-hint">Use at least {minLength} characters. Longer passwords are harder to guess.</p>
  }
  const { score, label } = passwordStrength(value)
  return (
    <div className="pw-meter" aria-live="polite">
      <div className="pw-bars" aria-hidden="true">
        {[1, 2, 3, 4].map(i => (
          <span key={i} className={'pw-bar' + (i <= score ? ' on s' + score : '')} />
        ))}
      </div>
      <span className={'pw-label s' + score}>{label}</span>
    </div>
  )
}

function MatchHint({ password, confirm }) {
  if (!confirm) return null
  const match = password === confirm
  return (
    <p className={'match-hint ' + (match ? 'ok' : 'bad')} aria-live="polite">
      {match ? '✓ Passwords match' : "Passwords don't match yet"}
    </p>
  )
}

function Feedback({ feedback }) {
  if (!feedback) return null
  const isErr = feedback.type === 'err'
  return (
    <div className={'notice ' + (isErr ? 'err' : 'ok')} role={isErr ? 'alert' : 'status'}>
      <span className="notice-icon" aria-hidden="true">{isErr ? '!' : '✓'}</span>
      <span>{feedback.text}</span>
    </div>
  )
}

export default function Login({
  theme,
  toggleTheme,
  pendingPassword = '',
  onPendingPasswordChange,
  pendingRecovery = '',
  onPendingRecoveryChange,
  recoveryMode = false,
  recoveryEmail = '',
  onRecoveryDone,
}) {
  const googleEnabled = import.meta.env.VITE_ENABLE_GOOGLE === 'true'
  const [boot] = useState(() => {
    // A verified code-recovery session resumes on the reset screen until its
    // new password is saved (or the flow is cancelled/signed out).
    if (pendingRecovery) return { mode: 'reset', step: 'name', draft: null, recoveryVerified: true }
    if (recoveryMode) return { mode: 'recovery', step: 'name', draft: null }
    if (pendingPassword) return { mode: 'signup', step: 'password', draft: null }
    const draft = readDraft()
    if (draft) return { mode: 'signup', step: draft.step, draft }
    return { mode: 'login', step: 'name', draft: null }
  })
  const [mode, setMode] = useState(boot.mode) // login | signup | forgot | reset | recovery
  const [signupStep, setSignupStep] = useState(boot.step) // name | email | otp | password
  const [name, setName] = useState(boot.draft?.name || '')
  const [email, setEmail] = useState(pendingRecovery || pendingPassword || boot.draft?.email || '')
  const [password, setPassword] = useState('')
  const [showLoginPw, setShowLoginPw] = useState(false)
  const [otp, setOtp] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showNewPw, setShowNewPw] = useState(false)
  const [showConfirmPw, setShowConfirmPw] = useState(false)
  const [busy, setBusy] = useState('') // '' | login | google | sending | verifying | resending | saving | recovery | logout | reset | done
  const [recoveryVerified, setRecoveryVerified] = useState(!!boot.recoveryVerified)
  const [cooldownUntil, setCooldownUntil] = useState(boot.step === 'otp' ? (boot.draft?.cooldownUntil || 0) : 0)
  const [now, setNow] = useState(() => Date.now())
  const [feedback, setFeedback] = useState(null)
  const nameRef = useRef(null)
  const emailRef = useRef(null)
  const otpRef = useRef(null)
  const newPasswordRef = useRef(null)
  const confirmRef = useRef(null)
  const loginPasswordRef = useRef(null)
  const selectEmail = useRef(false)
  const codeRecoveryActiveRef = useRef(!!boot.recoveryVerified)
  const successTimerRef = useRef(null)

  // Clear the "Password changed" handoff timer if Login unmounts early.
  useEffect(() => () => {
    if (successTimerRef.current) clearTimeout(successTimerRef.current)
  }, [])

  // Focus the first field for whichever screen/step is showing.
  useEffect(() => {
    let el = null
    if (mode === 'signup') {
      const refs = { name: nameRef, email: emailRef, otp: otpRef, password: newPasswordRef }
      el = refs[signupStep]?.current
    } else if (mode === 'login' || mode === 'forgot') {
      el = emailRef.current
    } else if (mode === 'recovery') {
      el = newPasswordRef.current
    } else if (mode === 'reset') {
      el = recoveryVerified ? newPasswordRef.current : otpRef.current
    }
    if (!el) return
    el.focus()
    if (selectEmail.current && (mode === 'forgot' || (mode === 'signup' && signupStep === 'email'))) {
      selectEmail.current = false
      el.select()
    }
  }, [mode, signupStep, recoveryVerified])

  // A recovery link can arrive while the login screen is already mounted.
  // verifyOtp({ type: 'recovery' }) also emits PASSWORD_RECOVERY; when that
  // event comes from this code flow, keep the reset screen and its inputs.
  useEffect(() => {
    if (!recoveryMode) return
    clearDraft()
    if (mode === 'recovery') return
    if (mode === 'reset' && codeRecoveryActiveRef.current) return
    setMode('recovery')
    setRecoveryVerified(false)
    setFeedback(null)
    setNewPassword('')
    setConfirmPassword('')
    setShowNewPw(false)
    setShowConfirmPw(false)
  }, [recoveryMode, mode])

  // Resend countdown driven by an absolute deadline so a refresh keeps it.
  useEffect(() => {
    if (cooldownUntil <= 0) return
    setNow(Date.now())
    const id = setInterval(() => {
      const t = Date.now()
      setNow(t)
      if (t >= cooldownUntil) clearInterval(id)
    }, 500)
    return () => clearInterval(id)
  }, [cooldownUntil])
  const cooldown = cooldownUntil > now ? Math.ceil((cooldownUntil - now) / 1000) : 0

  function startCooldown() {
    setNow(Date.now())
    setCooldownUntil(Date.now() + RESEND_COOLDOWN * 1000)
  }

  // Persist signup progress (never passwords or codes) so a refresh resumes.
  useEffect(() => {
    if (mode !== 'signup' || signupStep === 'password') return
    writeDraft({
      step: signupStep,
      name,
      email,
      cooldownUntil: signupStep === 'otp' ? cooldownUntil : 0,
    })
  }, [mode, signupStep, name, email, cooldownUntil])

  // Focus after the next render: inputs are briefly disabled while a request is
  // in flight, so focusing synchronously right after clearing `busy` is lost.
  function focusField(ref, select = false) {
    setTimeout(() => {
      const el = ref.current
      if (!el) return
      el.focus()
      if (select) el.select()
    }, 0)
  }

  function holdPending(value) {
    if (onPendingPasswordChange) onPendingPasswordChange(value)
  }

  function holdRecovery(value) {
    if (onPendingRecoveryChange) onPendingRecoveryChange(value)
  }

  function clearFeedback() {
    if (feedback) setFeedback(null)
  }

  function enterPasswordStep() {
    clearDraft()
    setOtp('')
    setCooldownUntil(0)
    setNewPassword('')
    setConfirmPassword('')
    setShowNewPw(false)
    setShowConfirmPw(false)
    setFeedback(null)
    setSignupStep('password')
  }

  function goToSignup() {
    if (busy) return
    setMode('signup')
    setSignupStep('name')
    setFeedback(null)
  }

  function goToLogin() {
    if (busy) return
    clearDraft()
    setMode('login')
    setSignupStep('name')
    setOtp('')
    setCooldownUntil(0)
    setNewPassword('')
    setConfirmPassword('')
    setShowNewPw(false)
    setShowConfirmPw(false)
    setRecoveryVerified(false)
    setFeedback(null)
  }

  function goToForgot() {
    if (busy) return
    selectEmail.current = true
    setMode('forgot')
    setFeedback(null)
  }

  function backToLoginFromForgot() {
    if (busy) return
    setMode('login')
    setFeedback(null)
  }

  async function submitLogin(e) {
    e.preventDefault()
    if (busy) return
    const cleanEmail = email.trim()
    if (!EMAIL_RE.test(cleanEmail)) {
      setFeedback({ type: 'err', text: 'Enter a valid email address.' })
      emailRef.current?.focus()
      return
    }
    if (!password) {
      setFeedback({ type: 'err', text: 'Enter your password.' })
      loginPasswordRef.current?.focus()
      return
    }
    setEmail(cleanEmail)
    setBusy('login')
    setFeedback(null)
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password })
      setBusy('')
      if (error) {
        setFeedback({ type: 'err', text: loginErrorMessage(error) })
        if (/invalid login credentials|invalid_grant/i.test(error.message || '')) {
          focusField(loginPasswordRef, true)
        }
        return
      }
      if (data?.session) clearDraft()
    } catch (err) {
      setBusy('')
      setFeedback({ type: 'err', text: loginErrorMessage(err) })
    }
  }

  // Step 1: name.
  function submitName(e) {
    e.preventDefault()
    if (busy) return
    const clean = name.trim().replace(/\s+/g, ' ')
    if (!clean) {
      setFeedback({ type: 'err', text: 'Enter your name to continue.' })
      nameRef.current?.focus()
      return
    }
    if (clean.length < 2) {
      setFeedback({ type: 'err', text: 'Your name must be at least 2 characters.' })
      nameRef.current?.focus()
      return
    }
    if (clean.length > 50) {
      setFeedback({ type: 'err', text: 'Your name must be 50 characters or fewer.' })
      nameRef.current?.focus()
      return
    }
    setName(clean)
    setFeedback(null)
    setSignupStep('email')
  }

  // Step 2: email. Creates the unconfirmed account and sends the 6-digit OTP.
  async function submitEmail(e) {
    e.preventDefault()
    if (busy) return
    const clean = email.trim()
    if (!EMAIL_RE.test(clean)) {
      setEmail(clean)
      setFeedback({ type: 'err', text: 'Enter a valid email address.' })
      emailRef.current?.focus()
      return
    }
    setEmail(clean)
    setFeedback(null)
    setBusy('sending')
    // Hold navigation in case Confirm Email is off and signUp() returns a
    // session immediately; the user still has to finish the password step.
    holdPending(clean)
    try {
      const { data, error } = await supabase.auth.signUp({
        email: clean,
        password: makeTempPassword(),
        options: { data: { username: name.trim() || clean.split('@')[0] } },
      })
      if (error) {
        setBusy('')
        holdPending('')
        setFeedback({ type: 'err', text: signUpErrorMessage(error) })
        focusField(emailRef)
        return
      }
      if (!data.user) {
        setBusy('')
        holdPending('')
        setFeedback({ type: 'err', text: 'Could not create your account. Please try again.' })
        return
      }
      // Supabase returns a fake user with no identities for an email that is
      // already registered (to prevent email enumeration).
      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setBusy('')
        holdPending('')
        setFeedback({ type: 'err', text: 'This email is already registered. Log in instead, or use a different email.' })
        focusField(emailRef, true)
        return
      }
      setBusy('')
      if (data.session) {
        // Confirm Email is off: already signed in, so go straight to password.
        enterPasswordStep()
        return
      }
      holdPending('') // no session yet; hold only once the OTP is verified
      setOtp('')
      setFeedback(null)
      startCooldown()
      setSignupStep('otp')
    } catch (err) {
      setBusy('')
      holdPending('')
      setFeedback({ type: 'err', text: signUpErrorMessage(err) })
    }
  }

  // Step 3: verify the email OTP. On success a session is created; the app is
  // held on the password step until updateUser({ password }) succeeds.
  async function submitOtp(e) {
    e.preventDefault()
    if (busy) return
    const token = otp.replace(/\D/g, '')
    if (token.length === 0) {
      setFeedback({ type: 'err', text: 'Enter the 6-digit code from your email.' })
      otpRef.current?.focus()
      return
    }
    if (token.length !== 6) {
      setFeedback({ type: 'err', text: 'The code is 6 digits. Check your email and try again.' })
      otpRef.current?.focus()
      return
    }
    setBusy('verifying')
    setFeedback(null)
    holdPending(email)
    try {
      const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'signup' })
      setBusy('')
      if (error) {
        holdPending('')
        setFeedback({ type: 'err', text: verifyErrorMessage(error) })
        focusField(otpRef, true)
        return
      }
      if (data?.session) {
        enterPasswordStep()
        return
      }
      holdPending('')
      setFeedback({ type: 'err', text: 'We verified your email, but could not start your session. Please try the code again or resend a new one.' })
      focusField(otpRef, true)
    } catch (err) {
      setBusy('')
      holdPending('')
      setFeedback({ type: 'err', text: verifyErrorMessage(err) })
      focusField(otpRef, true)
    }
  }

  function validateNewPassword(minLength = 6) {
    if (!newPassword) {
      setFeedback({ type: 'err', text: 'Enter a password to continue.' })
      newPasswordRef.current?.focus()
      return false
    }
    if (newPassword.length < minLength) {
      setFeedback({ type: 'err', text: `Password must be at least ${minLength} characters.` })
      newPasswordRef.current?.focus()
      return false
    }
    if (newPassword !== confirmPassword) {
      setFeedback({ type: 'err', text: confirmPassword ? 'Passwords do not match.' : 'Re-enter your password to confirm it.' })
      confirmRef.current?.focus()
      if (confirmPassword) confirmRef.current?.select()
      return false
    }
    return true
  }

  // Step 4: save the real password on the freshly verified session.
  async function submitPassword(e) {
    e.preventDefault()
    if (busy) return
    if (!validateNewPassword()) return
    setBusy('saving')
    setFeedback(null)
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword })
      setBusy('')
      if (error) {
        setFeedback({ type: 'err', text: passwordErrorMessage(error) })
        focusField(newPasswordRef)
        return
      }
      clearDraft()
      setNewPassword('')
      setConfirmPassword('')
      setShowNewPw(false)
      setShowConfirmPw(false)
      setFeedback(null)
      holdPending('') // release the hold; App now opens the workspace
    } catch (err) {
      setBusy('')
      setFeedback({ type: 'err', text: passwordErrorMessage(err) })
      focusField(newPasswordRef)
    }
  }

  async function resend() {
    if (busy || cooldown > 0) return
    setBusy('resending')
    setFeedback(null)
    try {
      const { error } = await supabase.auth.resend({ type: 'signup', email })
      setBusy('')
      if (error) {
        setFeedback({ type: 'err', text: resendErrorMessage(error) })
        return
      }
      setOtp('')
      startCooldown()
      setFeedback({ type: 'ok', text: `A new 6-digit code was sent to ${email}.` })
      focusField(otpRef)
    } catch (err) {
      setBusy('')
      setFeedback({ type: 'err', text: resendErrorMessage(err) })
    }
  }

  function changeEmail() {
    if (busy) return
    selectEmail.current = true
    setOtp('')
    setCooldownUntil(0)
    setFeedback(null)
    setSignupStep('email')
  }

  function backToName() {
    if (busy) return
    setFeedback(null)
    setSignupStep('name')
  }

  async function google() {
    if (busy) return
    setBusy('google')
    setFeedback(null)
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin },
      })
      if (error) {
        setBusy('')
        setFeedback({ type: 'err', text: error.message || 'Could not start Google sign-in.' })
        return
      }
      clearDraft()
    } catch (err) {
      setBusy('')
      setFeedback({
        type: 'err',
        text: isNetworkError(err) ? 'Could not reach the server. Check your connection and try again.' : 'Could not start Google sign-in.',
      })
    }
  }

  async function submitForgot(e) {
    e.preventDefault()
    if (busy) return
    const clean = email.trim()
    if (!EMAIL_RE.test(clean)) {
      setFeedback({ type: 'err', text: 'Enter a valid email address.' })
      emailRef.current?.focus()
      return
    }
    setEmail(clean)
    setBusy('reset')
    setFeedback(null)
    try {
      // The Reset Password email template sends a 6-digit code; no link or
      // redirect settings are needed here.
      const { error } = await supabase.auth.resetPasswordForEmail(clean)
      setBusy('')
      if (error && !isUnknownAccountError(error)) {
        setFeedback({ type: 'err', text: resetErrorMessage(error) })
        return
      }
      // Same screen and message for every email so account existence is never
      // revealed. Never pass redirectTo: the email template carries a code.
      setOtp('')
      setNewPassword('')
      setConfirmPassword('')
      setShowNewPw(false)
      setShowConfirmPw(false)
      setRecoveryVerified(false)
      codeRecoveryActiveRef.current = false
      setFeedback(null)
      startCooldown()
      setMode('reset')
    } catch (err) {
      setBusy('')
      setFeedback({ type: 'err', text: resetErrorMessage(err) })
    }
  }

  async function resendResetCode() {
    if (busy || cooldown > 0 || recoveryVerified) return
    const clean = email.trim()
    if (!EMAIL_RE.test(clean)) {
      setFeedback({ type: 'err', text: 'Enter a valid email address.' })
      return
    }
    setBusy('resending')
    setFeedback(null)
    try {
      // Supabase re-sends a recovery OTP by requesting recovery again.
      const { error } = await supabase.auth.resetPasswordForEmail(clean)
      setBusy('')
      if (error && !isUnknownAccountError(error)) {
        setFeedback({ type: 'err', text: resetErrorMessage(error) })
        return
      }
      setOtp('')
      startCooldown()
      setFeedback(null)
      focusField(otpRef)
    } catch (err) {
      setBusy('')
      setFeedback({ type: 'err', text: resetErrorMessage(err) })
    }
  }

  async function submitReset(e) {
    e.preventDefault()
    if (busy) return
    const token = otp.replace(/\D/g, '')
    const cleanEmail = email.trim()
    const nextPassword = newPassword

    if (!recoveryVerified) {
      if (token.length === 0) {
        setFeedback({ type: 'err', text: 'Enter the 6-digit code from your email.' })
        otpRef.current?.focus()
        return
      }
      if (token.length !== 6) {
        setFeedback({ type: 'err', text: 'The code is 6 digits. Check your email and try again.' })
        otpRef.current?.focus()
        return
      }
    }
    if (!validateNewPassword(RESET_MIN_PASSWORD)) return

    setFeedback(null)

    if (!recoveryVerified) {
      setBusy('verifying')
      // Keep the workspace closed as soon as verifyOtp creates a session.
      codeRecoveryActiveRef.current = true
      holdRecovery(cleanEmail)
      let verifyErr = null
      let noSession = false
      try {
        const { data, error } = await supabase.auth.verifyOtp({ email: cleanEmail, token, type: 'recovery' })
        if (error) verifyErr = error
        else if (!data?.session) {
          noSession = true
          verifyErr = new Error('No session was returned after verifying the code.')
        }
      } catch (err) {
        verifyErr = err
      }
      if (verifyErr) {
        codeRecoveryActiveRef.current = false
        holdRecovery('')
        setBusy('')
        setFeedback({
          type: 'err',
          text: noSession
            ? 'We verified your code, but could not start a session. Please try again or resend a new code.'
            : verifyErrorMessage(verifyErr),
        })
        focusField(otpRef, true)
        return
      }
      setRecoveryVerified(true)
    }

    // Keep the user on this screen until the new password is actually saved.
    setBusy('saving')
    try {
      const { error } = await supabase.auth.updateUser({ password: nextPassword })
      if (error) {
        setBusy('')
        setFeedback({ type: 'err', text: passwordErrorMessage(error) })
        focusField(newPasswordRef)
        return
      }
      setOtp('')
      setNewPassword('')
      setConfirmPassword('')
      setShowNewPw(false)
      setShowConfirmPw(false)
      setFeedback({ type: 'ok', text: 'Password changed' })
      setBusy('done')
      if (successTimerRef.current) clearTimeout(successTimerRef.current)
      successTimerRef.current = setTimeout(() => {
        successTimerRef.current = null
        codeRecoveryActiveRef.current = false
        setBusy('')
        if (onRecoveryDone) onRecoveryDone()
        else holdRecovery('')
      }, 900)
    } catch (err) {
      setBusy('')
      setFeedback({ type: 'err', text: passwordErrorMessage(err) })
      focusField(newPasswordRef)
    }
  }

  async function cancelResetFlow() {
    if (busy) return
    setBusy('logout')
    setFeedback(null)
    if (successTimerRef.current) {
      clearTimeout(successTimerRef.current)
      successTimerRef.current = null
    }
    codeRecoveryActiveRef.current = false
    // Local scope removes the session on this device even if offline.
    try { await supabase.auth.signOut({ scope: 'local' }) } catch {}
    holdRecovery('')
    if (onRecoveryDone) onRecoveryDone()
    setBusy('')
    setOtp('')
    setCooldownUntil(0)
    setNewPassword('')
    setConfirmPassword('')
    setShowNewPw(false)
    setShowConfirmPw(false)
    setRecoveryVerified(false)
    setMode('login')
    setSignupStep('name')
  }

  async function submitRecovery(e) {
    e.preventDefault()
    if (busy) return
    if (!validateNewPassword()) return
    setBusy('recovery')
    setFeedback(null)
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword })
      setBusy('')
      if (error) {
        setFeedback({ type: 'err', text: passwordErrorMessage(error) })
        focusField(newPasswordRef)
        return
      }
      clearDraft()
      setNewPassword('')
      setConfirmPassword('')
      if (onRecoveryDone) onRecoveryDone()
    } catch (err) {
      setBusy('')
      setFeedback({ type: 'err', text: passwordErrorMessage(err) })
      focusField(newPasswordRef)
    }
  }

  async function cancelRecovery() {
    if (busy) return
    setBusy('logout')
    setFeedback(null)
    try { await supabase.auth.signOut() } catch {}
    setBusy('')
    setNewPassword('')
    setConfirmPassword('')
    setMode('login')
  }

  async function cancelSignup() {
    if (busy) return
    setBusy('logout')
    setFeedback(null)
    try { await supabase.auth.signOut() } catch {}
    clearDraft()
    holdPending('')
    setBusy('')
    setNewPassword('')
    setConfirmPassword('')
    setShowNewPw(false)
    setShowConfirmPw(false)
    setMode('login')
    setSignupStep('name')
  }

  const stepIndex = SIGNUP_STEPS.findIndex(s => s.key === signupStep)
  const stepTitle = STEP_TITLE[signupStep] || SIGNUP_STEPS[0].label
  const recoveryAddress = recoveryEmail || email

  return (
    <div className="login-page">
      <div className="auth-backdrop" aria-hidden="true">
        <span className="orb orb-a" />
        <span className="orb orb-b" />
        <span className="orb orb-c" />
        <div className="auth-grid-overlay" />
      </div>
      <button
        type="button"
        className="icon-btn theme-fab"
        onClick={toggleTheme}
        title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {theme === 'dark' ? '☀️' : '🌙'}
      </button>

      <div className={'login-card' + (mode === 'signup' ? ' signup-card' : '')}>
        <div className="logo" aria-hidden="true">💬</div>

        {mode === 'login' && (
          <>
            <div className="auth-head">
              <h1>Slackly</h1>
              <p className="muted auth-sub">Realtime team chat, built on Supabase and Cloudflare.</p>
            </div>
            <form onSubmit={submitLogin} noValidate>
              <input
                ref={emailRef}
                type="email"
                name="email"
                placeholder="Email"
                aria-label="Email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                disabled={!!busy}
                onChange={e => { setEmail(e.target.value); clearFeedback() }}
              />
              <PasswordInput
                inputRef={loginPasswordRef}
                name="password"
                placeholder="Password"
                ariaLabel="Password"
                autoComplete="current-password"
                value={password}
                onChange={e => { setPassword(e.target.value); clearFeedback() }}
                disabled={!!busy}
                visible={showLoginPw}
                onToggle={() => setShowLoginPw(v => !v)}
              />
              <div className="forgot-row">
                <button type="button" className="text-btn" onClick={goToForgot} disabled={!!busy}>Forgot password?</button>
              </div>
              <button className="primary" type="submit" disabled={!!busy}>
                {busy === 'login' ? 'Logging in…' : 'Log in'}
              </button>
            </form>
            <Feedback feedback={feedback} />
            {googleEnabled && (
              <>
                <div className="or-divider">or</div>
                <button type="button" className="ghost" onClick={google} disabled={!!busy}>
                  {busy === 'google' ? 'Redirecting…' : 'Continue with Google'}
                </button>
              </>
            )}
            <p className="muted small auth-footer">
              New here?{' '}
              <a href="#" onClick={e => { e.preventDefault(); goToSignup() }}>Create an account</a>
            </p>
          </>
        )}

        {mode === 'forgot' && (
          <>
            <div className="auth-head">
              <h1>Forgot your password?</h1>
              <p className="muted auth-sub">Enter your email and we&apos;ll send you a 6-digit code to reset your password.</p>
            </div>
            <form onSubmit={submitForgot} noValidate>
              <input
                ref={emailRef}
                type="email"
                name="email"
                placeholder="Email"
                aria-label="Email"
                autoComplete="email"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                disabled={!!busy}
                onChange={e => { setEmail(e.target.value); clearFeedback() }}
              />
              <button className="primary full" type="submit" disabled={!!busy}>
                {busy === 'reset' ? 'Sending code…' : 'Send code'}
              </button>
            </form>
            <Feedback feedback={feedback} />
            <p className="muted small auth-footer">
              Remembered it?{' '}
              <a href="#" onClick={e => { e.preventDefault(); backToLoginFromForgot() }}>Back to login</a>
            </p>
          </>
        )}

        {mode === 'reset' && (
          <>
            <div className="auth-head">
              <h1>Reset your password</h1>
              {recoveryVerified ? (
                <p className="muted auth-sub otp-sub">
                  Code verified for <strong className="otp-email">{email}</strong>. Choose a new password.
                </p>
              ) : (
                <p className="muted auth-sub otp-sub">
                  Enter the 6-digit code sent to <strong className="otp-email">{email}</strong>, then choose a new password.
                </p>
              )}
            </div>
            <p className="muted small reset-info" role="status">{RESET_CODE_MESSAGE}</p>
            <form onSubmit={submitReset} noValidate>
              {!recoveryVerified && (
                <input
                  ref={otpRef}
                  className="otp-input"
                  type="text"
                  name="reset-code"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="000000"
                  aria-label="6-digit reset code"
                  value={otp}
                  disabled={!!busy}
                  onChange={e => {
                    setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))
                    clearFeedback()
                  }}
                />
              )}
              <PasswordInput
                inputRef={newPasswordRef}
                name="new-password"
                placeholder="New password (min 8 chars)"
                ariaLabel="New password"
                autoComplete="new-password"
                value={newPassword}
                onChange={e => { setNewPassword(e.target.value); clearFeedback() }}
                disabled={!!busy}
                visible={showNewPw}
                onToggle={() => setShowNewPw(v => !v)}
              />
              <PasswordInput
                inputRef={confirmRef}
                name="confirm-password"
                placeholder="Confirm new password"
                ariaLabel="Confirm new password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={e => { setConfirmPassword(e.target.value); clearFeedback() }}
                disabled={!!busy}
                visible={showConfirmPw}
                onToggle={() => setShowConfirmPw(v => !v)}
              />
              <StrengthMeter value={newPassword} minLength={RESET_MIN_PASSWORD} />
              <MatchHint password={newPassword} confirm={confirmPassword} />
              <button className="primary full" type="submit" disabled={!!busy}>
                {busy === 'verifying' || busy === 'saving' ? 'Resetting…' : 'Reset password'}
              </button>
            </form>
            <Feedback feedback={feedback} />
            <div className="otp-actions">
              {!recoveryVerified && (
                <>
                  <button type="button" className="text-btn" onClick={resendResetCode} disabled={!!busy || cooldown > 0}>
                    {busy === 'resending' ? 'Sending…' : cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
                  </button>
                  <span className="otp-sep" aria-hidden="true">·</span>
                </>
              )}
              <button type="button" className="text-btn" onClick={cancelResetFlow} disabled={!!busy}>
                {busy === 'logout' ? 'Signing out…' : 'Back to login'}
              </button>
            </div>
          </>
        )}

        {mode === 'recovery' && (
          <>
            <div className="auth-head">
              <h1>Choose a new password</h1>
              <p className="muted auth-sub">
                Enter a new password for your Slackly account
                {recoveryAddress ? <> (<strong className="otp-email">{recoveryAddress}</strong>)</> : ''}.
              </p>
            </div>
            <form onSubmit={submitRecovery} noValidate>
              <PasswordInput
                inputRef={newPasswordRef}
                name="new-password"
                placeholder="New password"
                ariaLabel="New password"
                autoComplete="new-password"
                value={newPassword}
                onChange={e => { setNewPassword(e.target.value); clearFeedback() }}
                disabled={!!busy}
                visible={showNewPw}
                onToggle={() => setShowNewPw(v => !v)}
              />
              <PasswordInput
                inputRef={confirmRef}
                name="confirm-password"
                placeholder="Confirm new password"
                ariaLabel="Confirm new password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={e => { setConfirmPassword(e.target.value); clearFeedback() }}
                disabled={!!busy}
                visible={showConfirmPw}
                onToggle={() => setShowConfirmPw(v => !v)}
              />
              <StrengthMeter value={newPassword} />
              <MatchHint password={newPassword} confirm={confirmPassword} />
              <button className="primary full" type="submit" disabled={!!busy}>
                {busy === 'recovery' ? 'Updating…' : 'Update password'}
              </button>
            </form>
            <Feedback feedback={feedback} />
            <p className="muted small auth-footer">
              <a href="#" onClick={e => { e.preventDefault(); cancelRecovery() }}>
                {busy === 'logout' ? 'Signing out…' : 'Cancel and sign out'}
              </a>
            </p>
          </>
        )}

        {mode === 'signup' && (
          <>
            <div className="signup-head">
              <span className="step-eyebrow">Step {stepIndex + 1} of {SIGNUP_STEPS.length}</span>
              <h1>{stepTitle}</h1>
              {signupStep === 'name' && <p className="muted auth-sub">First, what should people call you?</p>}
              {signupStep === 'email' && <p className="muted auth-sub">We&apos;ll send a 6-digit code to verify it&apos;s you.</p>}
              {signupStep === 'otp' && (
                <p className="muted auth-sub otp-sub">
                  Enter the 6-digit code we sent to <strong className="otp-email">{email}</strong>
                </p>
              )}
              {signupStep === 'password' && <p className="muted auth-sub">Last step — choose a password with at least 6 characters.</p>}
            </div>

            <ol className="steps" aria-label={`Signup progress: step ${stepIndex + 1} of ${SIGNUP_STEPS.length}`}>
              {SIGNUP_STEPS.map((s, i) => (
                <li
                  key={s.key}
                  className={'step' + (i < stepIndex ? ' done' : '') + (i === stepIndex ? ' active' : '')}
                  aria-current={i === stepIndex ? 'step' : undefined}
                >
                  <span className="step-dot" aria-hidden="true">{i < stepIndex ? '✓' : i + 1}</span>
                  <span className="step-name">{s.label}</span>
                </li>
              ))}
            </ol>

            {signupStep === 'name' && (
              <>
                <form onSubmit={submitName} noValidate>
                  <input
                    ref={nameRef}
                    type="text"
                    name="name"
                    placeholder="Display name"
                    aria-label="Display name"
                    autoComplete="name"
                    maxLength={50}
                    value={name}
                    disabled={!!busy}
                    onChange={e => { setName(e.target.value); clearFeedback() }}
                  />
                  <button className="primary full" type="submit" disabled={!!busy}>Next</button>
                </form>
                <Feedback feedback={feedback} />
                {googleEnabled && (
                  <>
                    <div className="or-divider">or</div>
                    <button type="button" className="ghost" onClick={google} disabled={!!busy}>
                      {busy === 'google' ? 'Redirecting…' : 'Continue with Google'}
                    </button>
                  </>
                )}
              </>
            )}

            {signupStep === 'email' && (
              <>
                <form onSubmit={submitEmail} noValidate>
                  <input
                    ref={emailRef}
                    type="email"
                    name="email"
                    placeholder="you@example.com"
                    aria-label="Email"
                    autoComplete="email"
                    inputMode="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={email}
                    disabled={!!busy}
                    onChange={e => { setEmail(e.target.value); clearFeedback() }}
                  />
                  <button className="primary full" type="submit" disabled={!!busy}>
                    {busy === 'sending' ? 'Sending code…' : 'Send code'}
                  </button>
                </form>
                <Feedback feedback={feedback} />
                <div className="step-links">
                  <button type="button" className="text-btn" onClick={backToName} disabled={!!busy}>← Back</button>
                </div>
              </>
            )}

            {signupStep === 'otp' && (
              <>
                <form onSubmit={submitOtp} className="otp-form" noValidate>
                  <input
                    ref={otpRef}
                    className="otp-input"
                    type="text"
                    name="otp"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="000000"
                    aria-label="6-digit verification code"
                    value={otp}
                    readOnly={busy === 'verifying'}
                    onChange={e => {
                      setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))
                      clearFeedback()
                    }}
                  />
                  <button className="primary full" type="submit" disabled={!!busy}>
                    {busy === 'verifying' ? 'Verifying…' : 'Verify email'}
                  </button>
                </form>
                <Feedback feedback={feedback} />
                <div className="otp-actions">
                  <button type="button" className="text-btn" onClick={resend} disabled={!!busy || cooldown > 0}>
                    {busy === 'resending' ? 'Sending…' : cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
                  </button>
                  <span className="otp-sep" aria-hidden="true">·</span>
                  <button type="button" className="text-btn" onClick={changeEmail} disabled={!!busy}>Use a different email</button>
                </div>
              </>
            )}

            {signupStep === 'password' && (
              <>
                <form onSubmit={submitPassword} noValidate>
                  <PasswordInput
                    inputRef={newPasswordRef}
                    name="new-password"
                    placeholder="Password (min 6 chars)"
                    ariaLabel="Password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={e => { setNewPassword(e.target.value); clearFeedback() }}
                    disabled={!!busy}
                    visible={showNewPw}
                    onToggle={() => setShowNewPw(v => !v)}
                  />
                  <PasswordInput
                    inputRef={confirmRef}
                    name="confirm-password"
                    placeholder="Confirm password"
                    ariaLabel="Confirm password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={e => { setConfirmPassword(e.target.value); clearFeedback() }}
                    disabled={!!busy}
                    visible={showConfirmPw}
                    onToggle={() => setShowConfirmPw(v => !v)}
                  />
                  <StrengthMeter value={newPassword} />
                  <MatchHint password={newPassword} confirm={confirmPassword} />
                  <button className="primary full" type="submit" disabled={!!busy}>
                    {busy === 'saving' ? 'Creating account…' : 'Create account'}
                  </button>
                </form>
                <Feedback feedback={feedback} />
                <p className="muted small auth-footer">
                  You&apos;ll be signed in as soon as your password is saved.{' '}
                  <a href="#" onClick={e => { e.preventDefault(); cancelSignup() }}>
                    {busy === 'logout' ? 'Signing out…' : 'Cancel'}
                  </a>
                </p>
              </>
            )}

            {signupStep !== 'password' && (
              <p className="muted small auth-footer">
                Already have an account?{' '}
                <a href="#" onClick={e => { e.preventDefault(); goToLogin() }}>Log in</a>
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
