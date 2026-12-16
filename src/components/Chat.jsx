import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { renderText } from '../utils/renderText.jsx'
import Avatar from './Avatar.jsx'
import DateSeparator, { sameDay } from './DateSeparator.jsx'
import Toast from './Toast.jsx'

export function displayName(channel) {
  const raw = typeof channel === 'string' ? channel : channel?.name
  if (!raw) return ''
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}

const EMOJIS = ['👍', '❤️', '😂', '🎉', '👀', '🚀']
const FIVE_MIN_MS = 5 * 60 * 1000
const fmtTime = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const isImage = url => /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(url || '')

function autoGrow(el) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = Math.min(el.scrollHeight, 140) + 'px'
}

function isGroupedMessage(prev, curr) {
  if (!prev || !curr) return false
  if (prev.user_id !== curr.user_id) return false
  if (!sameDay(prev.created_at, curr.created_at)) return false
  return Math.abs(new Date(curr.created_at) - new Date(prev.created_at)) <= FIVE_MIN_MS
}

// Top-level (not defined inside Chat) so typing in the edit box does not
// remount the message and lose focus on every keystroke.
function Message({ m, inThread = false, grouped: isGrouped = false, ctx }) {
  const {
    me, profiles, reactions, repliesOf,
    editId, editText, setEditText, startEdit, cancelEdit, saveEdit,
    pickerFor, setPickerFor, toggleReaction, setThread, del,
  } = ctx
  const author = profiles[m.user_id]
  const groupedReactions = {}
  reactions.filter(r => r.message_id === m.id).forEach(r => { (groupedReactions[r.emoji] ||= []).push(r.user_id) })
  const replyCount = inThread ? 0 : repliesOf(m.id).length
  const editing = editId === m.id
  const mine = m.user_id === me.id
  return (
    <div className={'msg ' + (mine ? 'msg-mine' : 'msg-other') + (isGrouped ? ' msg-grouped' : '') + (m.pending ? ' pending' : '') + (editing ? ' editing' : '')}>
      {!mine && (isGrouped ? <span className="avatar-spacer" aria-hidden="true" /> : <Avatar profile={author} name="?" />)}
      <div className="msg-body" title={isGrouped ? new Date(m.created_at).toLocaleString() : undefined}>
        {!isGrouped && (
          <div className="msg-head">
            <b className="msg-author">{mine ? 'You' : (author?.username || 'Unknown')}</b>
            <span className="time" title={new Date(m.created_at).toLocaleString()}>{fmtTime(m.created_at)}</span>
            {m.edited_at && <span className="edited" title={new Date(m.edited_at).toLocaleString()}>(edited)</span>}
          </div>
        )}
        {editing ? (
          <textarea className="edit-box" rows={2} autoFocus value={editText}
            onChange={e => setEditText(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent?.isComposing) return
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(m) }
              if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEdit() }
            }} />
        ) : m.file_url ? (
          isImage(m.file_url)
            ? <a href={m.file_url} target="_blank" rel="noreferrer"><img className="attach" src={m.file_url} alt={m.content} /></a>
            : <a className="file" href={m.file_url} target="_blank" rel="noreferrer">📎 {m.content}</a>
        ) : <div className="msg-text">{renderText(m.content)}</div>}
        {isGrouped && m.edited_at && !editing && (
          <span className="edited msg-edited-inline" title={new Date(m.edited_at).toLocaleString()}>(edited)</span>
        )}
        {!editing && (
          <div className="reactions">
            {Object.entries(groupedReactions).map(([emoji, users]) => (
              <button
                key={emoji}
                type="button"
                className={'chip' + (users.includes(me.id) ? ' mine' : '')}
                aria-label={`${emoji} reaction, ${users.length}`}
                aria-pressed={users.includes(me.id)}
                onClick={() => toggleReaction(m.id, emoji)}
              >
                {emoji} {users.length}
              </button>
            ))}
            {replyCount > 0 && (
              <button type="button" className="chip link" onClick={() => setThread(m)}>
                💬 {replyCount} {replyCount === 1 ? 'reply' : 'replies'}
              </button>
            )}
          </div>
        )}
      </div>
      {!m.pending && (
        <div className="msg-actions">
          {editing ? (
            <>
              <button type="button" title="Save (Enter)" aria-label="Save edit" onClick={() => saveEdit(m)}>💾</button>
              <button type="button" title="Cancel (Esc)" aria-label="Cancel edit" onClick={cancelEdit}>✕</button>
            </>
          ) : (
            <>
              <button type="button" title="React" aria-label="React to message" onClick={() => setPickerFor(pickerFor === m.id ? null : m.id)}>😊</button>
              {!inThread && <button type="button" title="Reply in thread" aria-label="Reply in thread" onClick={() => setThread(m)}>💬</button>}
              {m.user_id === me.id && <button type="button" title="Edit" aria-label="Edit message" onClick={() => startEdit(m)}>✏️</button>}
              {m.user_id === me.id && <button type="button" title="Delete" aria-label="Delete message" onClick={() => del(m.id)}>🗑</button>}
              {pickerFor === m.id && (
                <div className="picker">
                  {EMOJIS.map(e => (
                    <button key={e} type="button" aria-label={`React with ${e}`} onClick={() => toggleReaction(m.id, e)}>{e}</button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

export default function Chat({ channel, title, me, profiles, online, channels = [], onOpenChannel, onNotify, members = [], canInvite = false, onInvite, onLeave }) {
  const [messages, setMessages] = useState([])
  const [reactions, setReactions] = useState([])
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [typing, setTyping] = useState({})
  const [thread, setThread] = useState(null)
  const [threadText, setThreadText] = useState('')
  const [uploading, setUploading] = useState(false)
  const [searchQ, setSearchQ] = useState('')
  const [results, setResults] = useState(null)
  const [pickerFor, setPickerFor] = useState(null)
  const [editId, setEditId] = useState(null)
  const [editText, setEditText] = useState('')
  const [showMembers, setShowMembers] = useState(false)
  const [inviteQ, setInviteQ] = useState('')
  const [localToast, setLocalToast] = useState(null)
  const bottomRef = useRef(null)
  const threadBottomRef = useRef(null)
  const composerRef = useRef(null)
  const threadComposerRef = useRef(null)
  const typingChan = useRef(null)
  const lastTyping = useRef(0)
  const fileRef = useRef(null)
  const inviteRef = useRef(null)

  const notify = useCallback((msg, type = 'err') => {
    if (onNotify) onNotify(msg, type)
    else setLocalToast({ id: Date.now(), text: msg, type })
  }, [onNotify])

  useEffect(() => {
    const onKey = e => {
      if (e.key !== 'Escape') return
      if (showMembers) setShowMembers(false)
      else if (pickerFor) setPickerFor(null)
      else if (thread) setThread(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showMembers, pickerFor, thread])

  const markRead = useCallback(() => {
    supabase.from('channel_members').update({ last_read_at: new Date().toISOString() })
      .eq('channel_id', channel.id).eq('user_id', me.id).then(() => {})
  }, [channel.id, me.id])

  const loadChannel = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    const [{ data: msgs, error: msgErr }, { data: rx, error: rxErr }] = await Promise.all([
      supabase.from('messages').select('*').eq('channel_id', channel.id).order('created_at').limit(500),
      supabase.from('reactions').select('*').eq('channel_id', channel.id),
    ])
    const err = msgErr || rxErr
    if (err) {
      setLoadError(err.message || 'Could not load messages.')
      setLoading(false)
      return
    }
    setMessages(msgs || []); setReactions(rx || []); setLoading(false)
    markRead()
  }, [channel.id, markRead])

  // initial load
  useEffect(() => {
    let active = true
    ;(async () => {
      if (active) await loadChannel()
    })()
    return () => { active = false }
  }, [loadChannel])

  // realtime: messages, reactions, typing
  useEffect(() => {
    const ch = supabase.channel('room-' + channel.id, { config: { broadcast: { self: false } } })
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `channel_id=eq.${channel.id}` },
        p => { setMessages(prev => prev.some(m => m.id === p.new.id) ? prev : [...prev, p.new]); markRead() })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `channel_id=eq.${channel.id}` },
        p => setMessages(prev => prev.map(m => m.id === p.new.id ? p.new : m)))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' },
        p => setMessages(prev => prev.filter(m => m.id !== p.old.id)))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reactions', filter: `channel_id=eq.${channel.id}` },
        p => setReactions(prev => prev.some(r => r.message_id === p.new.message_id && r.user_id === p.new.user_id && r.emoji === p.new.emoji) ? prev : [...prev, p.new]))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'reactions' },
        p => setReactions(prev => prev.filter(r => !(r.message_id === p.old.message_id && r.user_id === p.old.user_id && r.emoji === p.old.emoji))))
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        setTyping(prev => ({ ...prev, [payload.user]: Date.now() }))
      })
      .subscribe()
    typingChan.current = ch
    const tick = setInterval(() => setTyping(prev => {
      const now = Date.now(); const next = {}
      for (const [k, v] of Object.entries(prev)) if (now - v < 3000) next[k] = v
      return Object.keys(next).length === Object.keys(prev).length ? prev : next
    }), 1000)
    return () => { clearInterval(tick); supabase.removeChannel(ch) }
  }, [channel.id, markRead])

  const topLevel = useMemo(() => messages.filter(m => !m.parent_id), [messages])
  const repliesOf = useCallback(id => messages.filter(m => m.parent_id === id), [messages])
  // Keep the open thread's root in sync with edits / realtime updates, and
  // close the thread if its root message is deleted.
  const threadRoot = thread ? (messages.find(m => m.id === thread.id) || null) : null
  const threadReplyCount = threadRoot ? repliesOf(threadRoot.id).length : 0

  useEffect(() => {
    if (thread && !loading && !messages.some(m => m.id === thread.id)) setThread(null)
  }, [thread, messages, loading])
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [topLevel.length, loading])
  useEffect(() => {
    if (threadRoot) threadBottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [threadRoot?.id, threadReplyCount])

  function onType(v) {
    setText(v)
    const now = Date.now()
    if (now - lastTyping.current > 1500) {
      lastTyping.current = now
      typingChan.current?.send({ type: 'broadcast', event: 'typing', payload: { user: me.id } })
    }
  }

  async function send({ content, parentId = null, fileUrl = null }) {
    if (!content.trim() && !fileUrl) return
    // optimistic UI
    const tempId = 'tmp-' + Math.random().toString(36).slice(2)
    const optimistic = { id: tempId, channel_id: channel.id, user_id: me.id, content, parent_id: parentId, file_url: fileUrl, created_at: new Date().toISOString(), pending: true }
    setMessages(prev => [...prev, optimistic])
    const { data, error } = await supabase.from('messages')
      .insert({ channel_id: channel.id, user_id: me.id, content, parent_id: parentId, file_url: fileUrl }).select().single()
    setMessages(prev => {
      const without = prev.filter(m => m.id !== tempId)
      if (error) return without
      return without.some(m => m.id === data.id) ? without : [...without, data]
    })
    if (error) notify(error.message)
  }

  function onSubmit(e) {
    e.preventDefault()
    if (!text.trim()) return
    const c = text
    setText('')
    if (composerRef.current) composerRef.current.style.height = 'auto'
    send({ content: c })
  }
  function onKey(e) {
    if (e.nativeEvent?.isComposing) return
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSubmit(e) }
  }
  function submitThreadReply(e) {
    e.preventDefault()
    if (!threadText.trim() || !threadRoot) return
    const c = threadText
    setThreadText('')
    if (threadComposerRef.current) threadComposerRef.current.style.height = 'auto'
    send({ content: c, parentId: threadRoot.id })
  }

  async function upload(e) {
    const file = e.target.files?.[0]; if (!file) return
    if (file.size > 10 * 1024 * 1024) {
      e.target.value = ''
      return notify('Max file size is 10 MB')
    }
    setUploading(true)
    const safe = file.name.replace(/[^\w.\-]/g, '_')
    const path = `${me.id}/${Date.now()}-${safe}`
    const { error } = await supabase.storage.from('attachments').upload(path, file)
    if (error) { setUploading(false); e.target.value = ''; return notify(error.message) }
    const { data } = supabase.storage.from('attachments').getPublicUrl(path)
    await send({ content: file.name, fileUrl: data.publicUrl })
    setUploading(false); e.target.value = ''
  }

  async function toggleReaction(messageId, emoji) {
    setPickerFor(null)
    const mine = reactions.find(r => r.message_id === messageId && r.user_id === me.id && r.emoji === emoji)
    if (mine) {
      setReactions(prev => prev.filter(r => r !== mine))
      const { error } = await supabase.from('reactions').delete().match({ message_id: messageId, user_id: me.id, emoji })
      if (error) {
        setReactions(prev => [...prev, mine])
        notify(error.message)
      }
    } else {
      const row = { message_id: messageId, user_id: me.id, channel_id: channel.id, emoji }
      setReactions(prev => [...prev, row])
      const { error } = await supabase.from('reactions').insert(row)
      if (error) {
        setReactions(prev => prev.filter(r => r !== row))
        notify(error.message)
      }
    }
  }

  async function del(id) {
    const prevMsg = messages.find(m => m.id === id)
    setMessages(prev => prev.filter(m => m.id !== id))
    const { error } = await supabase.from('messages').delete().eq('id', id)
    if (error) {
      if (prevMsg) setMessages(prev => prev.some(m => m.id === id) ? prev : [...prev, prevMsg].sort((a, b) => a.created_at.localeCompare(b.created_at)))
      notify(error.message)
    }
  }

  function startEdit(m) {
    setEditId(m.id); setEditText(m.content || '')
  }

  function cancelEdit() {
    setEditId(null); setEditText('')
  }

  async function saveEdit(m) {
    const content = editText.trim()
    if (!content) return
    if (content === (m.content || '').trim()) return cancelEdit()
    const { data, error } = await supabase.from('messages')
      .update({ content, edited_at: new Date().toISOString() })
      .eq('id', m.id).select().single()
    if (error) return notify(error.message)
    setMessages(prev => prev.map(x => x.id === m.id ? data : x))
    setEditId(null); setEditText('')
  }

  async function search(e) {
    e.preventDefault()
    if (!searchQ.trim()) return setResults(null)
    const { data, error } = await supabase.from('messages').select('*')
      .textSearch('fts', searchQ.trim(), { type: 'websearch', config: 'english' })
      .order('created_at', { ascending: false }).limit(30)
    if (error) return notify(error.message)
    setResults(data || [])
  }

  const typers = Object.keys(typing).filter(id => id !== me.id).map(id => profiles[id]?.username || 'Someone')
  const inviteOptions = Object.values(profiles)
    .filter(p => p.id !== me.id && !members.some(m => m.id === p.id))
    .filter(p => (p.username || '').toLowerCase().includes(inviteQ.toLowerCase()))
    .slice(0, 8)

  const dmOtherId = channel.is_dm ? String(channel.name || '').split('_').find(id => id !== me.id) : null
  const onlineCount = members.filter(p => online.has(p.id)).length
  const channelsById = useMemo(() => Object.fromEntries(channels.map(c => [c.id, c])), [channels])
  const chatTitle = channel.is_dm ? (profiles[dmOtherId]?.username || 'Direct message') : displayName(channel)

  const msgCtx = {
    me, profiles, reactions, repliesOf,
    editId, editText, setEditText, startEdit, cancelEdit, saveEdit,
    pickerFor, setPickerFor, toggleReaction, setThread, del,
  }

  return (
    <div className="chat-wrap">
      <section className="chat">
        <header className="chat-head">
          <div className="head-left">
            <h2>
              {channel.is_private && !channel.is_dm ? '🔒 ' : (!channel.is_dm ? '👥 ' : '')}
              {channel.is_dm && <i className={'dot' + (online.has(dmOtherId) ? ' on' : '')} title={online.has(dmOtherId) ? 'Online' : 'Offline'} />}
              {chatTitle}
            </h2>
            <button type="button" className="chip" title={channel.is_dm ? 'Channel members' : `${onlineCount} online · ${members.length} members`} onClick={() => setShowMembers(s => !s)}>
              {!channel.is_dm && <i className={'dot' + (onlineCount > 0 ? ' on' : '')} />}👥 {members.length}
            </button>
            {canInvite && (
              <button type="button" className="chip" onClick={() => { setShowMembers(true); setTimeout(() => inviteRef.current?.focus(), 0) }}>＋ Invite</button>
            )}
            {!channel.is_dm && members.some(m => m.id === me.id) && <button type="button" className="chip" onClick={onLeave}>Leave</button>}
          </div>
          <form onSubmit={search} className="search" role="search">
            <input
              placeholder="Search messages…"
              aria-label="Search messages"
              value={searchQ}
              onChange={e => { setSearchQ(e.target.value); setResults(null) }}
            />
            {searchQ && (
              <button
                type="button"
                className="search-clear icon-btn"
                aria-label="Clear search"
                title="Clear search"
                onClick={() => { setSearchQ(''); setResults(null) }}
              >
                ✕
              </button>
            )}
          </form>
        </header>

        {showMembers && (
          <div className="members-panel">
            <div className="members-title">
              <b>Members</b>
              <button type="button" className="icon-btn" onClick={() => setShowMembers(false)} aria-label="Close members" title="Close">✕</button>
            </div>
            <div className="members-grid">
              {members.map(p => (
                <div key={p.id} className="member"><Avatar profile={p} className="mini" /><span>{p.username}</span></div>
              ))}
            </div>
            {canInvite && (
              <div className="invite-box">
                <input ref={inviteRef} placeholder="Invite by username…" aria-label="Invite by username" value={inviteQ} onChange={e => setInviteQ(e.target.value)} />
                {inviteOptions.map(p => (
                  <button key={p.id} type="button" className="nav-item" onClick={() => { onInvite(p.id); setInviteQ('') }}>
                    <span className="nav-with-avatar"><Avatar profile={p} className="mini" /> {p.username}</span>
                    <span className="muted small">+ Invite</span>
                  </button>
                ))}
                {inviteOptions.length === 0 && (
                  <div className="muted small pad">{inviteQ ? 'No matching people.' : 'Everyone is already in this channel.'}</div>
                )}
              </div>
            )}
          </div>
        )}

        {results ? (
          <div className="messages">
            <div className="search-head">
              <span>{results.length} result{results.length === 1 ? '' : 's'} for “{searchQ}”</span>
              <button type="button" className="chip" onClick={() => { setResults(null); setSearchQ('') }}>Clear</button>
            </div>
            {results.length === 0 && (
              <div className="empty small-empty">No messages matched “{searchQ}”. Try a different keyword.</div>
            )}
            {results.map(m => {
              const resCh = channelsById[m.channel_id]
              const resOtherId = resCh?.is_dm ? String(resCh.name || '').split('_').find(id => id !== me.id) : null
              const resChName = resCh
                ? (resCh.is_dm
                    ? (profiles[resOtherId]?.username || 'Direct message')
                    : `${resCh.is_private ? '🔒' : '👥'} ${displayName(resCh)}`)
                : ''
              return (
                <button
                  type="button"
                  key={m.id}
                  className="msg result"
                  onClick={() => { setResults(null); setSearchQ(''); if (m.channel_id !== channel.id) onOpenChannel(m.channel_id) }}
                >
                  <Avatar profile={profiles[m.user_id]} name="?" />
                  <span className="msg-body">
                    <span className="msg-head">
                      <b className="msg-author">{m.user_id === me.id ? 'You' : (profiles[m.user_id]?.username || 'Unknown')}</b>
                      {resChName && <span className="search-channel">in {resChName}</span>}
                      <span className="time" title={new Date(m.created_at).toLocaleString()}>{new Date(m.created_at).toLocaleString()}</span>
                    </span>
                    <span className="msg-text">{m.content}</span>
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="messages">
            {loading && [1, 2, 3, 4].map(i => <div key={i} className="skeleton" />)}
            {!loading && loadError && (
              <div className="empty small-empty">
                <div className="load-state">
                  <div>Could not load messages: {loadError}</div>
                  <button className="primary" onClick={loadChannel}>Retry</button>
                </div>
              </div>
            )}
            {!loading && !loadError && topLevel.length === 0 && (
              <div className="empty small-empty">This is the very beginning of <b>{title}</b>. Say hello! 👋</div>
            )}
            {topLevel.map((m, idx) => {
              const prev = topLevel[idx - 1]
              const showDay = !prev || !sameDay(prev.created_at, m.created_at)
              const grouped = isGroupedMessage(prev, m)
              return (
                <div key={m.id}>
                  {showDay && <DateSeparator iso={m.created_at} />}
                  <Message m={m} grouped={grouped} ctx={msgCtx} />
                </div>
              )
            })}
            <div ref={bottomRef} />
          </div>
        )}

        <div className="typing">{typers.length > 0 && `${typers.join(', ')} ${typers.length > 1 ? 'are' : 'is'} typing…`}</div>
        <form className="composer" onSubmit={onSubmit}>
          <input type="file" ref={fileRef} hidden onChange={upload} />
          <button type="button" className="icon-btn attach-btn" onClick={() => fileRef.current?.click()} disabled={uploading} title="Attach file" aria-label="Attach file">
            {uploading ? '⏳' : '📎'}
          </button>
          <textarea
            ref={composerRef}
            rows={1}
            placeholder={`Message ${chatTitle}  (Enter to send, Shift+Enter for new line)`}
            aria-label={`Message ${chatTitle}`}
            value={text}
            onChange={e => { onType(e.target.value); autoGrow(e.target) }}
            onKeyDown={onKey}
          />
          <button className="primary send" disabled={!text.trim()}>Send</button>
        </form>
      </section>

      {threadRoot && (
        <button
          type="button"
          className="thread-backdrop"
          aria-label="Close thread"
          onClick={() => setThread(null)}
        />
      )}
      {threadRoot && (
        <aside className="thread">
          <header className="chat-head">
            <h3>Thread</h3>
            <button type="button" className="icon-btn" onClick={() => setThread(null)} aria-label="Close thread" title="Close thread">✕</button>
          </header>
          <div className="messages">
            <Message m={threadRoot} inThread ctx={msgCtx} />
            <div className="day"><span>{threadReplyCount} {threadReplyCount === 1 ? 'reply' : 'replies'}</span></div>
            {repliesOf(threadRoot.id).map((r, idx, arr) => (
              <Message key={r.id} m={r} inThread grouped={isGroupedMessage(arr[idx - 1], r)} ctx={msgCtx} />
            ))}
            <div ref={threadBottomRef} />
          </div>
          <form className="composer" onSubmit={submitThreadReply}>
            <textarea
              ref={threadComposerRef}
              rows={1}
              placeholder="Reply…"
              aria-label="Reply in thread"
              value={threadText}
              onChange={e => { setThreadText(e.target.value); autoGrow(e.target) }}
              onKeyDown={e => {
                if (e.nativeEvent?.isComposing) return
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.target.form.requestSubmit() }
              }}
            />
            <button className="primary send" disabled={!threadText.trim()}>Reply</button>
          </form>
        </aside>
      )}

      <Toast toast={localToast} onDismiss={() => setLocalToast(null)} />
    </div>
  )
}
