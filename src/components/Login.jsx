import { useState } from 'react'
import { supabase } from '../supabaseClient'

export default function Login({ theme, toggleTheme }) {
  const googleEnabled = import.meta.env.VITE_ENABLE_GOOGLE === 'true'
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    const res = mode === 'login'
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password, options: { data: { username: username || email.split('@')[0] } } })
    setBusy(false)
    if (res.error) return setMsg({ type: 'err', text: res.error.message })
    if (mode === 'signup' && !res.data.session)
      setMsg({ type: 'ok', text: 'Account created. Check your email to confirm, then log in.' })
  }

  async function google() {
    setBusy(true); setMsg(null)
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    })
    setBusy(false)
    if (error) setMsg({ type: 'err', text: error.message })
  }

  return (
    <div className="login-page">
      <button className="icon-btn theme-fab" onClick={toggleTheme} title="Toggle theme">{theme === 'dark' ? '☀️' : '🌙'}</button>
      <div className="login-card">
        <div className="logo">💬</div>
        <h1>Slackly</h1>
        <p className="muted">Realtime team chat, built on Supabase and Cloudflare.</p>
        <form onSubmit={submit}>
          {mode === 'signup' && (
            <input placeholder="Display name" value={username} onChange={e => setUsername(e.target.value)} required />
          )}
          <input type="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} required />
          <input type="password" placeholder="Password (min 6 chars)" minLength={6} value={password} onChange={e => setPassword(e.target.value)} required />
          <button className="primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}</button>
        </form>
        {googleEnabled && (
          <button className="ghost" onClick={google} disabled={busy}>{busy ? 'Redirecting…' : 'Continue with Google'}</button>
        )}
        {msg && <div className={'notice ' + msg.type}>{msg.text}</div>}
        <p className="muted small">
          {mode === 'login' ? 'New here? ' : 'Already have an account? '}
          <a href="#" onClick={e => { e.preventDefault(); setMode(mode === 'login' ? 'signup' : 'login'); setMsg(null) }}>
            {mode === 'login' ? 'Create an account' : 'Log in'}
          </a>
        </p>
      </div>
    </div>
  )
}
