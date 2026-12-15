import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import Login from './components/Login.jsx'
import Workspace from './components/Workspace.jsx'

export default function App() {
  const [session, setSession] = useState(undefined)
  const [profileSynced, setProfileSynced] = useState(false)
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('theme') || 'dark' } catch { return 'dark' }
  })

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem('theme', theme) } catch {}
  }, [theme])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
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
  return session
    ? <Workspace key={session.user.id} session={session} theme={theme} toggleTheme={toggleTheme} profileSynced={profileSynced} />
    : <Login theme={theme} toggleTheme={toggleTheme} />
}
