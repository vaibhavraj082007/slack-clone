import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { extractOwnAvatarPath } from '../utils/channels'
import Avatar from './Avatar.jsx'

export default function SettingsModal({ me, profile, onClose, onSaved }) {
  const [name, setName] = useState(profile?.username || me.email?.split('@')[0] || 'me')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [msg, setMsg] = useState(null)
  const fileRef = useRef(null)

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function saveName(e) {
    e.preventDefault()
    const username = name.trim()
    if (!username) return
    setSaving(true); setMsg(null)
    // Keep Auth metadata in sync first: v2_sync_oauth_profile() mirrors
    // `username` metadata into profiles on future sign-ins.
    const { error: authError } = await supabase.auth.updateUser({ data: { username, full_name: username, name: username } })
    if (authError) {
      setSaving(false)
      return setMsg({ type: 'err', text: authError.message })
    }
    const { error } = await supabase.from('profiles').update({ username }).eq('id', me.id)
    setSaving(false)
    if (error) return setMsg({ type: 'err', text: error.message })
    onSaved({ ...profile, id: me.id, username })
    setMsg({ type: 'ok', text: 'Display name saved.' })
  }

  async function uploadAvatar(e) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      e.target.value = ''
      return setMsg({ type: 'err', text: 'Avatars must be under 5 MB.' })
    }
    setUploading(true); setMsg(null)
    const oldPath = extractOwnAvatarPath(profile?.avatar_url, me.id)
    const safe = file.name.replace(/[^\w.\-]/g, '_')
    const path = `${me.id}/${Date.now()}-${safe}`
    const { error } = await supabase.storage.from('avatars').upload(path, file)
    if (error) {
      setUploading(false); e.target.value = ''
      return setMsg({ type: 'err', text: error.message })
    }
    const { data } = supabase.storage.from('avatars').getPublicUrl(path)
    const { error: dbError } = await supabase.from('profiles').update({ avatar_url: data.publicUrl }).eq('id', me.id)
    if (dbError) {
      setUploading(false); e.target.value = ''
      return setMsg({ type: 'err', text: dbError.message })
    }
    if (oldPath && oldPath !== path) {
      try {
        await supabase.storage.from('avatars').remove([oldPath])
      } catch {
        // Ignore cleanup failure so the new avatar remains active.
      }
    }
    setUploading(false); e.target.value = ''
    onSaved({ ...profile, id: me.id, avatar_url: data.publicUrl })
    setMsg({ type: 'ok', text: 'Avatar updated.' })
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal settings" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Profile settings</h3>
          <button className="icon-btn" onClick={onClose} title="Close">✕</button>
        </div>
        <div className="settings-avatar">
          <Avatar profile={{ ...profile, username: name }} name={me.email} className="large" />
          <input type="file" ref={fileRef} hidden accept="image/png,image/jpeg,image/gif,image/webp" onChange={uploadAvatar} />
          <button className="ghost" disabled={uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? 'Uploading…' : 'Change avatar'}
          </button>
          <div className="muted small">Images up to 5 MB. Visible to everyone.</div>
        </div>
        <form onSubmit={saveName}>
          <label className="field-label">Display name</label>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="Your name" />
          <button className="primary full" disabled={saving || !name.trim()}>{saving ? 'Saving…' : 'Save changes'}</button>
        </form>
        {msg && <div className={'notice ' + msg.type}>{msg.text}</div>}
      </div>
    </div>
  )
}
