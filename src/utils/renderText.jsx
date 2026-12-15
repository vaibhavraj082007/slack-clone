export function renderText(text) {
  // tiny markdown: **bold**, `code`, links, @mentions
  const parts = String(text || '').split(/(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/\S+|@\w+)/g)
  return parts.map((p, i) => {
    if (/^\*\*.+\*\*$/.test(p)) return <strong key={i}>{p.slice(2, -2)}</strong>
    if (/^`.+`$/.test(p)) return <code key={i}>{p.slice(1, -1)}</code>
    if (/^https?:\/\//.test(p)) return <a key={i} href={p} target="_blank" rel="noreferrer">{p}</a>
    if (/^@\w+$/.test(p)) return <span key={i} className="mention">{p}</span>
    return p
  })
}
