import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { normalizeChannelName } from '../utils/channels'
import Chat, { displayName } from './Chat.jsx'
import Avatar from './Avatar.jsx'
import SettingsModal from './SettingsModal.jsx'
import Toast from './Toast.jsx'

export default function Workspace({ session, theme, toggleTheme, profileSynced }) {
  const me = session.user
  const [profiles, setProfiles] = useState({})
  const [channels, setChannels] = useState([])
  const [memberships, setMemberships] = useState({}) // channel_id -> last_read_at
  const [unread, setUnread] = useState({})
  const [activeId, setActiveId] = useState(null)
  const [online, setOnline] = useState(new Set())
  const [showNew, setShowNew] = useState(false)
  const [newName, setNewName] = useState('')
  const [isPrivate, setIsPrivate] = useState(false)
  const [creating, setCreating] = useState(false)
  const [switcher, setSwitcher] = useState(false)
  const [switchQ, setSwitchQ] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [members, setMembers] = useState([]) // user ids in the active channel
  const [loadingWorkspace, setLoadingWorkspace] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [toast, setToast] = useState(null)
  const activeRef = useRef(null)
  activeRef.current = activeId

  const showToast = useCallback((text, type = 'err') => {
    setToast({ id: Date.now(), text, type })
  }, [])

  const myProfile = profiles[me.id]
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '')

  const loadAll = useCallback(async () => {
    setLoadingWorkspace(true)
    setLoadError(null)
    const [p, c, m] = await Promise.all([
      supabase.from('profiles').select('*'),
      supabase.from('channels').select('*').order('created_at'),
      supabase.from('channel_members').select('channel_id,last_read_at').eq('user_id', me.id),
    ])
    const err = p.error || c.error || m.error
    if (err) {
      setLoadError(err.message || 'Could not load workspace data.')
      setLoadingWorkspace(false)
      return null
    }
    if (p.data) setProfiles(Object.fromEntries(p.data.map(x => [x.id, x])))
    if (c.data) setChannels(c.data)
    if (m.data) {
      const map = Object.fromEntries(m.data.map(x => [x.channel_id, x.last_read_at]))
      setMemberships(map)
      const counts = {}
      await Promise.all(m.data.map(async row => {
        const { count } = await supabase.from('messages')
          .select('id', { count: 'exact', head: true })
          .eq('channel_id', row.channel_id).gt('created_at', row.last_read_at).neq('user_id', me.id)
        if (count) counts[row.channel_id] = count
      }))
      setUnread(counts)
    }
    setLoadingWorkspace(false)
    return c.data
  }, [me.id])

  useEffect(() => {
    if (!profileSynced) return
    loadAll().then(list => {
      if (list?.length) {
        const def = list.find(c => c.name === 'general') || list.find(c => !c.is_dm) || list[0]
        setActiveId(prev => prev || def.id)
      }
    })
  }, [loadAll, profileSynced])

  // new profiles + channels appearing live; profile name/avatar edits too
  useEffect(() => {
    const ch = supabase.channel('workspace-meta')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'profiles' },
        p => setProfiles(prev => ({ ...prev, [p.new.id]: p.new })))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles' },
        p => setProfiles(prev => ({ ...prev, [p.new.id]: p.new })))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'channels' },
        p => setChannels(prev => prev.some(c => c.id === p.new.id) ? prev : [...prev, p.new]))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'channel_members' }, p => {
        if (p.new.user_id === me.id) {
          setMemberships(prev => ({ ...prev, [p.new.channel_id]: new Date().toISOString() }))
          // A private channel is only revealed to an invitee once membership
          // exists, so its earlier INSERT event was never delivered to them.
          supabase.from('channels').select('*').eq('id', p.new.channel_id).single().then(({ data }) => {
            if (data) setChannels(prev => prev.some(c => c.id === data.id) ? prev : [...prev, data])
          })
        }
        if (p.new.channel_id === activeRef.current) {
          setMembers(prev => prev.includes(p.new.user_id) ? prev : [...prev, p.new.user_id])
        }
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'channel_members' }, p => {
        if (p.old.user_id === me.id) {
          setMemberships(prev => {
            if (!(p.old.channel_id in prev)) return prev
            const next = { ...prev }
            delete next[p.old.channel_id]
            return next
          })
          setChannels(prev => prev.filter(c => !(c.id === p.old.channel_id && c.is_private)))
          if (p.old.channel_id === activeRef.current) {
            setActiveId(null)
          }
        }
        if (p.old.channel_id === activeRef.current) {
          setMembers(prev => prev.filter(id => id !== p.old.user_id))
        }
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, p => {
        const m = p.new
        if (m.user_id === me.id || m.channel_id === activeRef.current) return
        setUnread(prev => ({ ...prev, [m.channel_id]: (prev[m.channel_id] || 0) + 1 }))
      })
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [me.id])

  // presence
  useEffect(() => {
    const ch = supabase.channel('presence-online', { config: { presence: { key: me.id } } })
    ch.on('presence', { event: 'sync' }, () => setOnline(new Set(Object.keys(ch.presenceState()))))
      .subscribe(async status => { if (status === 'SUBSCRIBED') await ch.track({ at: Date.now() }) })
    return () => { supabase.removeChannel(ch) }
  }, [me.id])

  // Ctrl/Cmd+K quick switcher
  useEffect(() => {
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSwitcher(s => !s); setSwitchQ('') }
      if (e.key === 'Escape') { setSwitcher(false); setSidebarOpen(false) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  async function openChannel(c) {
    setSidebarOpen(false)
    if (!(c.id in memberships)) {
      const { error } = await supabase.from('channel_members').insert({ channel_id: c.id, user_id: me.id })
      if (error) return showToast(error.message)
      setMemberships(prev => ({ ...prev, [c.id]: new Date().toISOString() }))
    }
    setActiveId(c.id)
    setUnread(prev => ({ ...prev, [c.id]: 0 }))
    const now = new Date().toISOString()
    supabase.from('channel_members').update({ last_read_at: now }).eq('channel_id', c.id).eq('user_id', me.id).then(() => {})
  }

  async function createChannel(e) {
    e.preventDefault()
    if (creating) return
    const name = normalizeChannelName(newName)
    if (!name) return showToast('Enter a channel name using letters, numbers, or dashes.')
    setCreating(true)
    const { data, error } = await supabase.from('channels')
      .insert({ name, created_by: me.id, is_private: isPrivate }).select().single()
    setCreating(false)
    if (error) return showToast(error.code === '23505' ? 'A channel with that name already exists.' : error.message)
    setChannels(prev => prev.some(c => c.id === data.id) ? prev : [...prev, data])
    setMemberships(prev => ({ ...prev, [data.id]: new Date().toISOString() }))
    setMembers([me.id])
    setNewName(''); setIsPrivate(false); setShowNew(false)
    setActiveId(data.id)
  }

  async function copyInviteLink() {
    const link = window.location.origin
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(link)
      showToast('Invite link copied to clipboard.', 'ok')
    } catch {
      showToast('Share this link with your team: ' + link, 'ok')
    }
  }

  async function startDM(userId) {
    const other = profiles[userId]
    if (!other) return
    const key = [me.id, userId].sort().join('_')
    let existing = channels.find(c => c.is_dm && c.name === key)
    if (!existing) {
      const { data, error } = await supabase.from('channels')
        .insert({ name: key, is_dm: true, is_private: true, created_by: me.id }).select().single()
      if (error) return showToast(error.message)
      const { error: dmErr } = await supabase.rpc('add_dm_member', { cid: data.id, uid: userId })
      if (dmErr) showToast(dmErr.message)
      existing = data
      setChannels(prev => prev.some(c => c.id === data.id) ? prev : [...prev, data])
      setMemberships(prev => ({ ...prev, [data.id]: new Date().toISOString() }))
    }
    setActiveId(existing.id); setSidebarOpen(false)
  }

  // Member list for the active channel (RLS lets members see each other).
  useEffect(() => {
    if (!activeId) { setMembers([]); return }
    let cancelled = false
    supabase.from('channel_members').select('user_id').eq('channel_id', activeId).then(({ data, error }) => {
      if (cancelled) return
      if (error) showToast(error.message)
      else setMembers((data || []).map(r => r.user_id))
    })
    return () => { cancelled = true }
  }, [activeId, showToast])

  async function inviteUser(userId) {
    const { error } = await supabase.rpc('add_channel_member', { cid: activeId, uid: userId })
    if (error) return showToast(error.message)
    setMembers(prev => prev.includes(userId) ? prev : [...prev, userId])
  }

  async function leaveChannel() {
    const { error } = await supabase.from('channel_members')
      .delete().eq('channel_id', activeId).eq('user_id', me.id)
    if (error) return showToast(error.message)
    const fallback = channels.find(c => !c.is_dm && c.id !== activeId && (c.id in memberships))
      || channels.find(c => !c.is_dm && !c.is_private && c.id !== activeId)
    setMemberships(prev => { const next = { ...prev }; delete next[activeId]; return next })
    // Public channels stay listed so the user can rejoin; private channels and
    // DMs disappear for a user who is no longer a member.
    if (active?.is_private) setChannels(prev => prev.filter(c => c.id !== activeId))
    if (fallback) openChannel(fallback)
    else setActiveId(null)
  }

  const publicChannels = channels.filter(c => !c.is_dm && (!c.is_private || c.id in memberships))
  const dms = channels.filter(c => c.is_dm && c.id in memberships)
  const active = channels.find(c => c.id === activeId)
  const memberProfiles = members.map(id => profiles[id]).filter(Boolean)
  const canInvite = !!active && !!active.is_private && !active.is_dm && (active.id in memberships)

  const label = useCallback(c => {
    if (!c) return ''
    if (!c.is_dm) return displayName(c)
    const otherId = String(c.name || '').split('_').find(id => id !== me.id)
    return profiles[otherId]?.username || 'Direct message'
  }, [me.id, profiles])

  const switchResults = useMemo(() => {
    const q = switchQ.toLowerCase()
    return [...publicChannels, ...dms].filter(c => label(c).toLowerCase().includes(q)).slice(0, 8)
  }, [switchQ, publicChannels, dms, label])

  const otherUsers = Object.values(profiles).filter(p => p.id !== me.id)

  return (
    <div className="app">
      {sidebarOpen && (
        <button
          type="button"
          className="sidebar-backdrop"
          aria-label="Close sidebar"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside className={'sidebar' + (sidebarOpen ? ' open' : '')}>
        <div className="brand">
          <span>💬 Slackly</span>
          <button
            type="button"
            className="icon-btn"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? '☀️' : '🌙'}
          </button>
        </div>
        <button
          className="switch-btn"
          onClick={() => { setSwitcher(true); setSwitchQ('') }}
          title="Quick search. Press ⌘K (Mac) or Ctrl+K (Windows) from anywhere"
        >
          <span className="switch-label"><span className="switch-icon" aria-hidden="true">🔍</span> Search chats and people</span>
          <kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
        </button>

        <div className="section-head">
          <span>Group chats</span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowNew(s => !s)}
            title={showNew ? 'Close new channel form' : 'Create a new group chat'}
            aria-label={showNew ? 'Close new channel form' : 'Create a new group chat'}
          >
            {showNew ? '✕' : '＋'}
          </button>
        </div>
        {showNew && (
          <form className="new-channel" onSubmit={createChannel}>
            <input
              autoFocus
              placeholder="new-channel-name"
              aria-label="New channel name"
              maxLength={40}
              value={newName}
              onChange={e => setNewName(e.target.value)}
            />
            <label className="private-check" title="Only invited members can join">
              <input type="checkbox" checked={isPrivate} onChange={e => setIsPrivate(e.target.checked)} /> Private
            </label>
            <button className="primary full" type="submit" disabled={creating}>
              {creating ? 'Creating…' : 'Create channel'}
            </button>
          </form>
        )}
        <nav>
          {publicChannels.map(c => (
            <button key={c.id} className={'nav-item' + (c.id === activeId ? ' active' : '') + (unread[c.id] ? ' bold' : '')} onClick={() => openChannel(c)}>
              <span>{c.is_private ? '🔒' : '👥'} {displayName(c)}</span>
              {unread[c.id] > 0 && <span className="badge">{unread[c.id]}</span>}
            </button>
          ))}
        </nav>

        {dms.length > 0 && (
          <>
            <div className="section-head"><span>Private chats</span></div>
            <nav>
              {dms.map(c => {
                const otherId = c.name.split('_').find(id => id !== me.id)
                return (
                  <button key={c.id} className={'nav-item' + (c.id === activeId ? ' active' : '') + (unread[c.id] ? ' bold' : '')} onClick={() => openChannel(c)}>
                    <span className="nav-with-avatar"><Avatar profile={profiles[otherId]} name="?" className="mini" /> {label(c)}</span>
                    {unread[c.id] > 0 && <span className="badge">{unread[c.id]}</span>}
                  </button>
                )
              })}
            </nav>
          </>
        )}

        <div className="section-head">
          <span>Team members</span>
          <button
            type="button"
            className="icon-btn head-action"
            onClick={copyInviteLink}
            title="Copy invite link"
            aria-label="Copy invite link"
          >
            🔗
          </button>
        </div>
        <nav className="people">
          {otherUsers.map(u => (
            <button key={u.id} className="nav-item" onClick={() => startDM(u.id)} title={`Message ${u.username}`}>
              <span className="nav-with-avatar"><Avatar profile={u} className="mini" /><i className={'dot' + (online.has(u.id) ? ' on' : '')} /> {u.username}</span>
            </button>
          ))}
          {otherUsers.length === 0 && (
            <button type="button" className="nav-item invite-row" onClick={copyInviteLink} title="Copy invite link">
              <span>🔗 Invite a friend to sign up!</span>
            </button>
          )}
        </nav>

        <div className="me">
          <button className="me-profile" onClick={() => setShowSettings(true)} title="Profile settings" aria-label="Open profile settings">
            <Avatar profile={myProfile} name={myProfile?.username || me.email} className="mini" />
            <span className="me-name"><i className="dot on" /> {myProfile?.username || me.email}</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Log out"
            aria-label="Log out"
            onClick={() => supabase.auth.signOut()}
          >
            ⎋
          </button>
        </div>
      </aside>

      <main className="main">
        <button
          type="button"
          className="hamburger icon-btn"
          onClick={() => setSidebarOpen(o => !o)}
          aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
          aria-expanded={sidebarOpen}
          title="Menu"
        >
          ☰
        </button>
        {active ? (
          <Chat key={active.id} channel={active} title={label(active)} me={me} profiles={profiles} online={online}
                channels={channels} members={memberProfiles} canInvite={canInvite} onInvite={inviteUser} onLeave={leaveChannel}
                onNotify={showToast}
                onOpenChannel={id => { const c = channels.find(x => x.id === id); if (c) openChannel(c) }} />
        ) : loadError ? (
          <div className="empty">
            <div className="empty-card">
              <div className="empty-art" aria-hidden="true">⚠️</div>
              <h3>Could not load workspace</h3>
              <p className="muted">{loadError}</p>
              <button className="primary" onClick={loadAll}>Retry</button>
            </div>
          </div>
        ) : loadingWorkspace ? (
          <div className="empty">Loading workspace…</div>
        ) : publicChannels.length === 0 && dms.length === 0 ? (
          <div className="empty">
            <div className="empty-card">
              <div className="empty-art" aria-hidden="true">💬</div>
              <h3>Start your first conversation</h3>
              <p className="muted">Create a group chat and invite your team to start talking.</p>
              <button
                className="primary"
                onClick={() => { setShowNew(true); setSidebarOpen(true) }}
              >
                ＋ New channel
              </button>
            </div>
          </div>
        ) : (
          <div className="empty">
            <div className="empty-card">
              <div className="empty-art" aria-hidden="true">👈</div>
              <h3>Pick a conversation</h3>
              <p className="muted">Choose a channel or teammate from the sidebar to jump in.</p>
            </div>
          </div>
        )}
      </main>

      <Toast toast={toast} onDismiss={() => setToast(null)} />

      {switcher && (
        <div className="overlay" onClick={() => setSwitcher(false)}>
          <div className="switcher" role="dialog" aria-modal="true" aria-label="Jump to a channel or person" onClick={e => e.stopPropagation()}>
            <input autoFocus placeholder="Jump to a channel or person…" value={switchQ} onChange={e => setSwitchQ(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && switchResults[0]) { openChannel(switchResults[0]); setSwitcher(false) } }} />
            {switchResults.map(c => (
              <button key={c.id} className="nav-item" onClick={() => { openChannel(c); setSwitcher(false) }}>
                <span>{c.is_dm ? '@ ' : (c.is_private ? '🔒 ' : '👥 ')}{label(c)}</span>
              </button>
            ))}
            {switchQ && switchResults.length === 0 && (
              <div className="muted small pad">No chats or people match “{switchQ}”.</div>
            )}
          </div>
        </div>
      )}

      {showSettings && (
        <SettingsModal me={me} profile={myProfile} onClose={() => setShowSettings(false)}
          onSaved={p => setProfiles(prev => ({ ...prev, [me.id]: p }))} />
      )}
    </div>
  )
}
