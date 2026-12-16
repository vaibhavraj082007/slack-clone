import { useEffect, useState } from 'react'

const GRADIENTS = [
  ['#6c5ce7', '#8e7dff'],
  ['#0ea5e9', '#38bdf8'],
  ['#059669', '#34d399'],
  ['#d97706', '#fbbf24'],
  ['#db2777', '#f472b6'],
  ['#7c3aed', '#c084fc'],
  ['#0891b2', '#2dd4bf'],
  ['#ea580c', '#fb923c'],
]

function gradientFor(label) {
  let hash = 0
  for (let i = 0; i < label.length; i += 1) hash = (hash * 31 + label.charCodeAt(i)) | 0
  return GRADIENTS[Math.abs(hash) % GRADIENTS.length]
}

export default function Avatar({ profile, name, className = '' }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => { setBroken(false) }, [profile?.avatar_url])

  const label = ((profile?.username || name || '?').trim()[0] || '?').toUpperCase()
  if (profile?.avatar_url && !broken) {
    return (
      <img
        className={'avatar img-avatar ' + className}
        src={profile.avatar_url}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    )
  }
  const [from, to] = gradientFor(label)
  return (
    <span
      className={'avatar ' + className}
      style={{ backgroundImage: `linear-gradient(135deg, ${from}, ${to})` }}
      aria-hidden="true"
    >
      {label}
    </span>
  )
}
