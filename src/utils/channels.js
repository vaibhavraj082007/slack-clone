export function normalizeChannelName(input) {
  return String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_ ]/g, '')
    .replace(/\s+/g, '-')
}

export function formatChannelLabel(channel, meId, profiles = {}) {
  if (!channel) return ''
  if (!channel.is_dm) return '# ' + channel.name
  const otherId = String(channel.name || '').split('_').find(id => id !== meId)
  return '@ ' + (profiles[otherId]?.username || 'direct message')
}

export function extractOwnAvatarPath(avatarUrl, userId) {
  if (!avatarUrl || !userId) return null
  const marker = '/storage/v1/object/public/avatars/'
  const idx = avatarUrl.indexOf(marker)
  if (idx === -1) return null
  const raw = avatarUrl.slice(idx + marker.length).split(/[?#]/)[0]
  try {
    const decoded = decodeURIComponent(raw)
    return decoded.startsWith(`${userId}/`) ? decoded : null
  } catch {
    return null
  }
}
