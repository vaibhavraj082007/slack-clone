import { useEffect } from 'react'

export default function Toast({ toast, onDismiss }) {
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(onDismiss, 6000)
    return () => clearTimeout(timer)
  }, [toast, onDismiss])

  if (!toast) return null
  const cls = toast.type === 'ok' ? 'toast ok' : 'toast error'
  return (
    <div className={cls} role="status" onClick={onDismiss}>
      {toast.text} <span title="Dismiss">✕</span>
    </div>
  )
}
