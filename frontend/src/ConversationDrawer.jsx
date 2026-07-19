import { useState, useEffect, useRef } from 'react'
import './ConversationDrawer.css'

/* The conversation switcher. A slim bar at the top of the chat area showing the
   current conversation's title (left) and a chevron (right). Tapping it unrolls
   a drawer DOWNWARD over the top of the message area, listing conversations:
   "New chat" at top, then the chats (newest first), the active one gently
   marked. Soft honey accent so the bar recedes rather than competing with the
   conversation. */
function ConversationDrawer({
  conversations,   // [{ id, title, updated_at, message_count }]
  currentId,
  currentTitle,
  onNew,
  onSwitch,
  onDelete,
  onRename,
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  // Inline rename: which conversation id is being edited, and the draft text.
  const [editingId, setEditingId] = useState(null)
  const [draft, setDraft] = useState('')
  // Two-step delete (the Library's own pattern, adopted for consistency and
  // granny rule 1 — no data loss from a mis-tap): first x arms it, a second
  // tap within a few seconds actually deletes, anything else disarms.
  const [confirmingId, setConfirmingId] = useState(null)
  const confirmTimer = useRef(null)
  // Guards against single-click firing when the user is double-clicking to
  // rename. A single click waits briefly; a double-click cancels it.
  const clickTimer = useRef(null)

  // Close when clicking outside the drawer.
  useEffect(() => {
    function onClickOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    if (open) document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [open])

  function handleSwitch(id) {
    onSwitch(id)
    setOpen(false)
  }

  function handleNew() {
    onNew()
    setOpen(false)
  }

  // Two-step delete, mirroring the Library's pattern exactly: x asks, a
  // terracotta Yes commits (the consequence wears the warning color), a calm
  // No walks away. The timer quietly disarms an abandoned question.
  function askDelete(e, id) {
    e.stopPropagation() // don't trigger the switch
    setConfirmingId(id)
    if (confirmTimer.current) clearTimeout(confirmTimer.current)
    confirmTimer.current = setTimeout(() => setConfirmingId(null), 3500)
  }

  function confirmDelete(e, id) {
    e.stopPropagation()
    if (confirmTimer.current) clearTimeout(confirmTimer.current)
    setConfirmingId(null)
    onDelete(id)
  }

  function cancelDelete(e) {
    e.stopPropagation()
    if (confirmTimer.current) clearTimeout(confirmTimer.current)
    setConfirmingId(null)
  }

  // Single click switches — but waits ~220ms so a double-click (rename) can
  // cancel it first.
  function handleItemClick(id) {
    if (editingId) return
    if (clickTimer.current) clearTimeout(clickTimer.current)
    clickTimer.current = setTimeout(() => handleSwitch(id), 220)
  }

  // Double-click a title to start renaming it (cancels the pending switch).
  function startRename(e, c) {
    e.stopPropagation()
    if (clickTimer.current) clearTimeout(clickTimer.current)
    setEditingId(c.id)
    setDraft(c.title || '')
  }

  function commitRename() {
    if (editingId) {
      const title = draft.trim()
      if (title) onRename(editingId, title)
    }
    setEditingId(null)
    setDraft('')
  }

  function onRenameKey(e) {
    if (e.key === 'Enter') commitRename()
    else if (e.key === 'Escape') { setEditingId(null); setDraft('') }
  }

  return (
    <div className="cdrawer" ref={ref}>
      {/* The always-visible bar — plus the ALWAYS-VISIBLE new-chat button.
          "New chat" also lives inside the drawer, but an affordance nobody
          can see is an affordance nobody has: one tap, fresh start, no
          chevron-spelunking required. */}
      <div className="cdrawer-topbar">
        <button
          className="cdrawer-bar"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          <span className="cdrawer-title">{currentTitle || 'New conversation'}</span>
          <svg
            className={`cdrawer-chev ${open ? 'is-open' : ''}`}
            width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"
          >
            <path d="M3.5 5.25L7 8.75L10.5 5.25" stroke="currentColor"
              strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button className="cdrawer-barnew" onClick={handleNew} title="New chat" aria-label="New chat">
          +
        </button>
      </div>

      {/* The unrolling panel. Height animates; items stagger in. */}
      <div className={`cdrawer-panel ${open ? 'is-open' : ''}`}>
        <div className="cdrawer-inner">
          <button className="cdrawer-new" onClick={handleNew}>
            <span className="cdrawer-plus">+</span>
            New chat
          </button>

          <ul className="cdrawer-list">
            {conversations.map((c, i) => (
              <li
                key={c.id}
                className={`cdrawer-item ${c.id === currentId ? 'is-active' : ''}`}
                style={{ '--stagger': `${i * 28}ms` }}
                onClick={() => handleItemClick(c.id)}
              >
                {editingId === c.id ? (
                  <input
                    name="conversation-title"
                    aria-label="Conversation title"
                    className="cdrawer-rename"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={onRenameKey}
                    onBlur={commitRename}
                    onClick={(e) => e.stopPropagation()}
                    autoFocus
                  />
                ) : (
                  <span
                    className="cdrawer-item-title"
                    title="Double-click to rename"
                    onDoubleClick={(e) => startRename(e, c)}
                  >
                    {c.title || 'Untitled'}
                  </span>
                )}
                {confirmingId === c.id ? (
                  <div className="cdrawer-confirm" onClick={(e) => e.stopPropagation()}>
                    <span className="cdrawer-confirm-q">Delete?</span>
                    <button className="cdrawer-confirm-yes" onClick={(e) => confirmDelete(e, c.id)}>
                      Yes
                    </button>
                    <button className="cdrawer-confirm-no" onClick={cancelDelete}>
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    className="cdrawer-delete"
                    title="Delete conversation"
                    onClick={(e) => askDelete(e, c.id)}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
            {conversations.length === 0 && (
              <li className="cdrawer-empty">No conversations yet</li>
            )}
          </ul>
        </div>
      </div>
    </div>
  )
}

export default ConversationDrawer
