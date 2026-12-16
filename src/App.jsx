import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import Login from './components/Login.jsx'
import Workspace from './components/Workspace.jsx'

// Set while a signup has verified its email OTP but has not chosen a password
// yet, so the workspace is not opened until the password step is finished.
// Persisted so a refresh during the password step resumes there.
const PENDING_PASSWORD_KEY = 'slackly_pending_password'
const RECOVERY_HASH_RE = /(?:^|[#&])type=recovery(?:&|$)/

function readPendingPassword() {
  try { return localStorage.getItem(PENDING_PASSWORD_KEY) || '' } catch { return '' }
}

function hasRecoveryHash() {
  try { return RECOVERY_HASH_RE.test(window.location.hash) } catch { return false }
}

function clearRecoveryHash() {
  try {
    if (RECOVERY_HASH_RE.test(window.location.hash) || window.location.href.endsWith('#')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
  } catch {}
}

export default function App() {
  const [session, setSession] = useState(undefined)
  const [pendingPassword, setPendingPassword] = useState(readPendingPassword)
  const [recovery, setRecovery] = useState(hasRecoveryHash)
  const [profileSynced, setProfileSynced] = useState(false)
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('theme') || 'dark' } catch { return 'dark' }
  })

  const updatePendingPassword = useCallback(email => {
    const value = email || ''
    try {
      if (value) localStorage.setItem(PENDING_PASSWORD_KEY, value)
      else localStorage.removeItem(PENDING_PASSWORD_KEY)
    } catch {}
    setPendingPassword(value)
  }, [])

  const finishRecovery = useCallback(() => {
    clearRecoveryHash()
    updatePendingPassword('')
    setRecovery(false)
  }, [updatePendingPassword])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem('theme', theme) } catch {}
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b0d12' : '#f4f6fb')
  }, [theme])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      // No session at startup means any saved "finish signup" marker is stale.
      if (!data.session) {
        try { localStorage.removeItem(PENDING_PASSWORD_KEY) } catch {}
        setPendingPassword('')
        if (hasRecoveryHash()) {
          clearRecoveryHash()
          setRecovery(false)
        }
      }
      setSession(data.session)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') {
        setRecovery(true)
      }
      if (event === 'SIGNED_OUT') {
        try { localStorage.removeItem(PENDING_PASSWORD_KEY) } catch {}
        setPendingPassword('')
        setRecovery(false)
        clearRecoveryHash()
      }
      setSession(s)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  // Fill in the profile from Auth metadata once (important for Google sign-in,
  // where the profile trigger only sees an email address). The flag prevents a
  // name the user later edits from being overwritten on the next page load.
  useEffect(() => {
    const uid = session?.user?.id
    if (!uid) { setProfileSynced(false); return }
    const flag = `slackly_profile_synced_${uid}`
    try {
      if (localStorage.getItem(flag)) { setProfileSynced(true); return }
    } catch {}
    supabase.rpc('v2_sync_oauth_profile').then(
      ({ error }) => {
        if (!error) {
          try { localStorage.setItem(flag, '1') } catch {}
        }
        setProfileSynced(true)
      },
      () => setProfileSynced(true),
    )
  }, [session?.user?.id])

  if (session === undefined) return <div className="splash">Loading…</div>
  const toggleTheme = () => setTheme(t => (t === 'dark' ? 'light' : 'dark'))
  // A pending password setup or an open recovery link keeps Login mounted even
  // though a Supabase session already exists.
  const workspaceReady = !!session && !pendingPassword && !recovery
  return workspaceReady
    ? <Workspace key={session.user.id} session={session} theme={theme} toggleTheme={toggleTheme} profileSynced={profileSynced} />
    : <Login
        theme={theme}
        toggleTheme={toggleTheme}
        pendingPassword={session ? pendingPassword : ''}
        onPendingPasswordChange={updatePendingPassword}
        recoveryMode={recovery && !!session}
        recoveryEmail={session?.user?.email || ''}
        onRecoveryDone={finishRecovery}
      />
}
