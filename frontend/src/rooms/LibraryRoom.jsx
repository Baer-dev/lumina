import { useState, useEffect, useRef, useCallback } from 'react'
import ReactMarkdown from 'react-markdown'
import { listNotes, loadNote, saveNote, deleteNote, listSkills, loadSkill, saveSkill, deleteSkill } from '../settingsApi'
import InfoTip from '../InfoTip'
import './LibraryRoom.css'

/* The Library — notes you keep for yourself, stored as plain Markdown files in
   ~/YourAI/notes/ (Obsidian-ready). List on the left, editor/viewer on the
   right. Edit in plain text; toggle to view rendered Markdown. */
function LibraryRoom() {
  const [notes, setNotes] = useState([])
  const [skills, setSkills] = useState([])
  const [activeId, setActiveId] = useState(null)
  const [activeKind, setActiveKind] = useState('notes') // which folder the open file lives in
  const [content, setContent] = useState('')
  const [mode, setMode] = useState('edit') // 'edit' | 'view'
  // Which note (if any) is awaiting delete confirmation.
  const [confirmingId, setConfirmingId] = useState(null)
  // The inline title — the FILENAME, worn big (the 7/5 pivot). Drafted here,
  // committed as an explicit rename on Enter/blur.
  const [titleDraft, setTitleDraft] = useState('')
  const [titleError, setTitleError] = useState(null)
  // Error voice: user actions that fail must SAY so. Background loads
  // (refresh, list) degrade gracefully and stay console-only.
  const [whisper, setWhisper] = useState(null)
  const [saveStatus, setSaveStatus] = useState('saved')  // 'saved' | 'editing'
  const saveTimer = useRef(null)
  // Track what a pending save would write, and for which note, so we can flush
  // it immediately when switching away (otherwise a queued save for the old
  // note could fire after you've switched, or get lost).
  const pendingSave = useRef(null) // { id, content, kind } | null

  const refresh = useCallback(() => {
    return Promise.all([
      listNotes().then(setNotes).catch((e) => console.warn('[lumina:Library] notes load failed:', e)),
      listSkills().then(setSkills).catch((e) => console.warn('[lumina:Library] skills load failed:', e)),
    ])
  }, [])

  function say(msg) {
    setWhisper(msg)
    setTimeout(() => setWhisper(null), 6000)
  }

  // The two kinds share every behavior; only the folder differs.
  const api = (kind) => kind === 'skills'
    ? { load: loadSkill, save: saveSkill, del: deleteSkill }
    : { load: loadNote, save: saveNote, del: deleteNote }

  useEffect(() => { refresh() }, [refresh])

  // Immediately write any queued save, then clear the timer. Called before
  // switching notes so nothing is lost or misattributed.
  function flushPendingSave() {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const p = pendingSave.current
    pendingSave.current = null
    if (p) {
      return api(p.kind).save(p.id, p.content).then(() => refresh()).catch((e) => console.warn('[lumina:Library] request failed:', e))
    }
    return Promise.resolve()
  }

  function openNote(id, kind = 'notes') {
    if (id === activeId && kind === activeKind) return
    flushPendingSave().then(() => {
      api(kind).load(id)
        .then((note) => {
          if (note && !note.error) {
            setActiveId(note.id)
            setActiveKind(kind)
            setContent(note.content || '')
            setTitleDraft(note.title || note.id)
            setTitleError(null)
            setMode('view')
            setSaveStatus('saved')
          }
        })
        .catch((e) => { console.warn('[lumina:Library] open failed:', e); say("I couldn't open that one just now.") })
    })
  }

  function newNote() {
    flushPendingSave().then(() => {
      // Born the Obsidian way: "Untitled" (the backend suffixes collisions),
      // EMPTY body, and the title field focused — you name it, it exists.
      fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
        .then((r) => r.json())
        .then((note) => {
          if (!note || note.error) {
            console.warn('[lumina:Library] create failed:', note && note.error)
            say((note && note.error) || "I couldn't make a new note just now.")
            return
          }
          refresh()
          setActiveId(note.id)
          setActiveKind('notes')
          setContent('')
          setTitleDraft(note.title)
          setTitleError(null)
          setMode('edit')
          setSaveStatus('saved')
        })
        .catch((e) => { console.warn('[lumina:Library] create failed:', e); say("I couldn't make a new note just now.") })
    })
  }

  // Commit the title field: an explicit rename of the file itself. Obsidian
  // sees it instantly; duplicates are refused with a readable reason.
  function commitTitle() {
    if (activeKind !== 'notes' || !activeId) return
    const next = titleDraft.trim()
    if (!next || next === activeId) { setTitleDraft(activeId); return }
    fetch(`/api/notes/${encodeURIComponent(activeId)}/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: next }),
    })
      .then((r) => r.json())
      .then((n) => {
        if (n && n.error) {
          setTitleError(n.error)
          setTimeout(() => setTitleError(null), 5000)
          return
        }
        if (n && n.id) {
          // Retarget any pending body autosave at the renamed file — a queued
          // save for the OLD name would resurrect it (the zombie's cousin).
          if (pendingSave.current && pendingSave.current.id === activeId) {
            pendingSave.current = { ...pendingSave.current, id: n.id }
          }
          setActiveId(n.id)
          setTitleDraft(n.title)
          setTitleError(null)
          refresh()
        }
      })
      .catch((e) => { console.warn('[lumina:Library] rename failed:', e); say("I couldn't rename that just now.") })
  }

  // Debounced auto-save: writes ~600ms after you stop typing. The pending write
  // is recorded so switching notes can flush it immediately.
  function onEdit(next) {
    setContent(next)
    setSaveStatus('editing')
    pendingSave.current = { id: activeId, content: next, kind: activeKind }
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      const p = pendingSave.current
      pendingSave.current = null
      saveTimer.current = null
      if (p) {
        api(p.kind).save(p.id, p.content).then(() => {
          refresh()
          setSaveStatus('saved')
        }).catch((e) => { console.warn('[lumina:Library] save failed:', e); setSaveStatus('editing'); say("I couldn't save that just now. Your words are still on screen.") })
      }
    }, 600)
  }

  // The ↻ also refreshes the OPEN note — external edits (Obsidian) land in
  // the editor, not just the sidebar. Two safety rules: never clobber
  // mid-edit typing (pending edits win over the disk), and if the open file
  // has VANISHED (renamed or deleted outside), close the editor honestly —
  // leaving it open would point the next autosave at a dead filename and
  // resurrect it. The note waits in the refreshed list under its new name.
  function refreshOpen() {
    if (!activeId) return
    if (pendingSave.current || saveStatus === 'editing') return
    api(activeKind).load(activeId)
      .then((note) => {
        if (note && !note.error) {
          setContent(note.content || '')
          setTitleDraft(note.title || note.id)
        } else {
          setActiveId(null)
          setContent('')
        }
      })
      .catch((e) => console.warn('[lumina:Library] open-note refresh failed:', e))
  }

  // Step 1: clicking × asks for confirmation (protects real files — someone's
  // Obsidian vault could be years of work). Step 2: confirm actually deletes.
  function askDelete(e, id, kind = 'notes') {
    e.stopPropagation()
    setConfirmingId({ id, kind })
  }

  function cancelDelete(e) {
    e.stopPropagation()
    setConfirmingId(null)
  }

  function confirmDelete(e, id, kind = 'notes') {
    e.stopPropagation()
    setConfirmingId(null)
    // ZOMBIE FIX (field finding 7/5): a pending debounced autosave for this
    // note would fire AFTER the delete and quietly resurrect the file —
    // discovered days later by Obsidian. Discard it before deleting.
    if (pendingSave.current && pendingSave.current.id === id) {
      pendingSave.current = null
      if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null }
    }
    api(kind).del(id)
      .then(() => refresh())
      .then(() => {
        if (id === activeId) {
          setActiveId(null)
          setContent('')
        }
      })
      .catch((e) => { console.warn('[lumina:Library] delete failed:', e); say("I couldn't delete that just now. It's still here.") })
  }

  // Seed the brief skill — the only binding that exists today. Pure instruction
  // content (the whole file is injected as her style notes, so no meta-prose).
  function createBriefSkill() {
    const template = '# How to write my brief\n\n- Keep it warm and short.\n- Lead with the most interesting news.\n- End with something to look forward to.\n'
    flushPendingSave().then(() => {
      saveSkill('brief', template)
        .then(() => refresh())
        .then(() => {
          setActiveId('brief')
          setActiveKind('skills')
          setContent(template)
          setMode('edit')
        })
        .catch((e) => { console.warn('[lumina:Library] brief skill create failed:', e); say("I couldn't create the brief skill just now.") })
    })
  }

  // Known filename bindings — what each skill shapes. Unknown files are inert.
  const SKILL_BINDINGS = { brief: 'shapes the Morning Brief' }

  return (
    <div className="library">
      {whisper && <p className="lib-whisper">{whisper}</p>}
      <aside className="lib-list">
        <div className="lib-toprow">
          <button className="lib-new" onClick={newNote}>
            <span className="lib-plus">+</span> New note
          </button>
          <button className="lib-refresh" title="Refresh. Picks up changes made outside this app." onClick={() => { refresh(); refreshOpen() }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 3v6h-6" />
            </svg>
          </button>
        </div>
        <ul className="lib-notes">
          {notes.map((n) => (
            <li
              key={n.id}
              className={`lib-note ${n.id === activeId && activeKind === 'notes' ? 'is-active' : ''}`}
              onClick={() => openNote(n.id, 'notes')}
            >
              <div className="lib-note-main">
                <span className="lib-note-title">{n.title}</span>
                {n.preview && <span className="lib-note-preview">{n.preview}</span>}
              </div>
              {confirmingId && confirmingId.id === n.id && confirmingId.kind === 'notes' ? (
                <div className="lib-confirm" onClick={(e) => e.stopPropagation()}>
                  <span className="lib-confirm-q">Delete?</span>
                  <button className="lib-confirm-yes" onClick={(e) => confirmDelete(e, n.id, 'notes')}>
                    Yes
                  </button>
                  <button className="lib-confirm-no" onClick={cancelDelete}>
                    No
                  </button>
                </div>
              ) : (
                <button
                  className="lib-delete"
                  title="Delete note"
                  onClick={(e) => askDelete(e, n.id, 'notes')}
                >
                  ×
                </button>
              )}
            </li>
          ))}
          {notes.length === 0 && (
            <li className="lib-empty">No notes yet. Start one.</li>
          )}
        </ul>

        {/* Skills — authored documents that shape her behavior. The FILENAME
            is the binding: brief.md shapes the Morning Brief. */}
        <div className="lib-group">
          <div className="lib-group-head">
            <span className="lib-group-label">Skills</span>
            <InfoTip label="About skills">
              <p>
                Skills are simple text files in the <code>YourAI/skills</code> folder
                on this computer. This list shows whatever that folder holds. Create a new .md file
                there and it appears here; edit any of them right in this room.
              </p>
              <p>
                The <strong>filename</strong> is what binds a skill to a job:
                today <code>brief.md</code> shapes the Morning Brief. Files with
                other names sit quietly until a future feature binds them, so
                the brief isn't the only skill possible, just the first one wired up.
              </p>
            </InfoTip>
          </div>
          <span className="lib-group-hint">how your AI writes (the filename is what it shapes)</span>
        </div>
        <ul className="lib-notes">
          {skills.map((s) => (
            <li
              key={s.id}
              className={`lib-note lib-skill ${s.id === activeId && activeKind === 'skills' ? 'is-active' : ''}`}
              onClick={() => openNote(s.id, 'skills')}
            >
              <div className="lib-note-main">
                <span className="lib-note-title">{s.id}.md</span>
                <span className="lib-note-preview">
                  {SKILL_BINDINGS[s.id] || 'not bound to anything yet'}
                </span>
              </div>
              {confirmingId && confirmingId.id === s.id && confirmingId.kind === 'skills' ? (
                <div className="lib-confirm" onClick={(e) => e.stopPropagation()}>
                  <span className="lib-confirm-q">Delete?</span>
                  <button className="lib-confirm-yes" onClick={(e) => confirmDelete(e, s.id, 'skills')}>
                    Yes
                  </button>
                  <button className="lib-confirm-no" onClick={cancelDelete}>
                    No
                  </button>
                </div>
              ) : (
                <button
                  className="lib-delete"
                  title="Delete skill"
                  onClick={(e) => askDelete(e, s.id, 'skills')}
                >
                  ×
                </button>
              )}
            </li>
          ))}
          {!skills.some((s) => s.id === 'brief') && (
            <li className="lib-skill-seed" onClick={createBriefSkill}>
              <span className="lib-plus">+</span> Create your brief skill
            </li>
          )}
        </ul>
      </aside>

      <section className="lib-editor">
        {activeId ? (
          <>
            <div className="lib-toolbar">
              <button
                className={`lib-tab ${mode === 'edit' ? 'is-on' : ''}`}
                onClick={() => setMode('edit')}
              >
                Edit
              </button>
              <button
                className={`lib-tab ${mode === 'view' ? 'is-on' : ''}`}
                onClick={() => setMode('view')}
              >
                View
              </button>
              <span className={`lib-saved status-${saveStatus}`}>
                {saveStatus === 'editing' ? 'Editing…' : 'All changes saved'}
              </span>
            </div>

            {activeKind === 'notes' && (
              mode === 'edit' ? (
                <div className="lib-title-wrap">
                  <input
                    key={activeId}
                    name="note-title"
                    className="lib-title-input"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') { e.preventDefault(); e.target.blur() }
                      if (e.key === 'Escape') { setTitleDraft(activeId); setTitleError(null) }
                    }}
                    onBlur={commitTitle}
                    placeholder="Untitled"
                    aria-label="Note title (the filename)"
                    autoFocus={titleDraft.startsWith('Untitled')}
                  />
                  {titleError && <p className="lib-title-error">{titleError}</p>}
                </div>
              ) : (
                <h1 className="lib-title-view">{activeId}</h1>
              )
            )}
            {mode === 'edit' ? (
              <textarea name="document-content" aria-label="Document content"
                className="lib-textarea"
                value={content}
                onChange={(e) => onEdit(e.target.value)}
                placeholder="Write here. Plain text is fine."
              />
            ) : (
              <div className="lib-preview markdown">
                <ReactMarkdown>{content}</ReactMarkdown>
              </div>
            )}
          </>
        ) : (
          <div className="lib-blank">
            <p>Select a note, or start a new one.</p>
          </div>
        )}
      </section>
    </div>
  )
}

export default LibraryRoom
