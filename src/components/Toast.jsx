import { useEffect, useRef } from 'react'

export default function Toast({ toast, onDismiss }) {
  const dismissRef = useRef(onDismiss)
  dismissRef.current = onDismiss
  const toastId = toast?.id

  useEffect(() => {
    if (toastId == null) return
    const timer = setTimeout(() => dismissRef.current?.(), 6000)
    return () => clearTimeout(timer)
  }, [toastId])

  if (!toast) return null
  const cls = toast.type === 'ok' ? 'toast ok' : 'toast error'
  return (
    <div className={cls} role={toast.type === 'ok' ? 'status' : 'alert'} aria-live={toast.type === 'ok' ? 'polite' : 'assertive'}>
      <span className="toast-text">{toast.text}</span>
      <button
        type="button"
        className="toast-close"
        aria-label="Dismiss notification"
        onClick={e => { e.stopPropagation(); onDismiss() }}
      >
        ✕
      </button>
    </div>
  )
}
