import { useEffect, useState } from 'react'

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
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    )
  }
  return <span className={'avatar ' + className}>{label}</span>
}
