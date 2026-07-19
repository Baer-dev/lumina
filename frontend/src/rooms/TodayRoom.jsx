import { useState, useEffect, useRef } from 'react'
import {
  getRemindersToday,
  addReminder,
  completeReminder,
  dismissReminder,
  listNotes,
} from '../settingsApi'
import './TodayRoom.css'

/* The Today room — the day's surface, and the future home of the Morning
   Brief. A collage: the centerpiece (date + greeting — the brief's placeholder
   until it's built), reminder cards bucketed by CODE-computed due dates
   (overdue lingers in terracotta until handled), and a daily slice of recent
   notes in dusky blue. ✓ = "I did this" · × = "stop showing me this" — two
   honest, different exits. Nothing is deleted from the file by either. */

function TodayRoom({ userName, aiName, onGoToLibrary }) {
  const [buckets, setBuckets] = useState(null)
  const [notes, setNotes] = useState([])
  const [weather, setWeather] = useState(null)
  const [brief, setBrief] = useState(null)          // {text, ingredients, day}
  const [briefLoading, setBriefLoading] = useState(true)
  const [addText, setAddText] = useState('')
  const [addDue, setAddDue] = useState('')
  // The brief, read aloud — whole-clip playback, same contract as chat's
  // speaker button: the complete WAV arrives before a sample plays.
  const [reading, setReading] = useState(null)   // 'loading' | 'playing' | null
  const [readError, setReadError] = useState(null)
  const readAudioRef = useRef(null)

  useEffect(() => () => { if (readAudioRef.current) readAudioRef.current.pause() }, [])

  async function readBrief() {
    if (readAudioRef.current) { readAudioRef.current.pause(); readAudioRef.current = null }
    if (reading === 'playing') { setReading(null); return }
    if (!brief || !brief.text) return
    setReading('loading')
    try {
      const res = await fetch('/api/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: brief.text }),
      })
      if (!res.ok) throw new Error('voice unavailable')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      readAudioRef.current = audio
      audio.onended = () => { setReading(null); URL.revokeObjectURL(url) }
      setReading('playing')
      audio.play()
    } catch (e) {
      console.warn('[lumina:Today] read-brief failed:', e)
      setReading(null)
      setReadError("I couldn't find my voice just now. Check the voice section in Settings.")
      setTimeout(() => setReadError(null), 6000)
    }
  }

  function loadBrief(fresh = false) {
    setBriefLoading(true)
    fetch('/api/brief' + (fresh ? '?fresh=1' : ''))
      .then((r) => r.json())
      .then((b) => { setBrief(b && b.text ? b : null); setBriefLoading(false) })
      .catch((e) => { console.warn('[lumina:Today] brief load failed:', e); setBrief(null); setBriefLoading(false) })
  }

  function refresh() {
    getRemindersToday().then(setBuckets).catch((e) => { console.warn('[lumina:Today] reminders load failed:', e); setBuckets({ today: [], overdue: [], upcoming: [], undated: [] }) })
    listNotes().then((n) => setNotes((n || []).slice(0, 4))).catch((e) => { console.warn('[lumina:Today] notes load failed:', e); setNotes([]) })
    fetch('/api/weather')
      .then((r) => r.json())
      .then(setWeather)
      .catch((e) => { console.warn('[lumina:Today] weather load failed:', e); setWeather(null) })
  }
  useEffect(() => { refresh(); loadBrief() }, [])

  function submitAdd() {
    const text = addText.trim()
    if (!text) return
    addReminder(text, addDue || null)
      .then(() => { setAddText(''); setAddDue(''); refresh() })
      .catch((e) => console.warn('[lumina:Today] request failed:', e))
  }

  function doComplete(id) { completeReminder(id).then(refresh).catch((e) => console.warn('[lumina:Today] request failed:', e)) }
  function doDismiss(id) { dismissReminder(id).then(refresh).catch((e) => console.warn('[lumina:Today] request failed:', e)) }

  // Edit a reminder — the backend has had this verb all along
  // (/api/reminders/:id/edit); the room just never grew the UI. Empty date
  // in the edit form = clear the date (an honest undated card).
  function doEdit(id, text, due) {
    fetch(`/api/reminders/${id}/edit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(due ? { text, due } : { text, clear_due: true }),
    })
      .then((r) => r.json())
      .then(refresh)
      .catch((e) => console.warn('[lumina:Today] edit failed:', e))
  }

  const now = new Date()
  const dateLine = now.toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric',
  })
  const hour = now.getHours()
  const daypart = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'
  const greeting = `Good ${daypart}${userName ? ', ' + userName : ''}.`

  return (
    <div className="today">
      {/* Centerpiece — the Morning Brief's placeholder seat. Date + a warm
          line. Never a sad blank; richer when the brief arrives. */}
      <section className="today-center">
        <p className="today-date">{dateLine}</p>

        {brief && brief.text ? (
          <>
            {/* Her brief — voiced from code-gathered facts. Read-only. */}
            <div className="today-brief">
              {brief.text.split(/\n{2,}/).map((para, i) => (
                <p key={i} className="today-brief-p">{para}</p>
              ))}
            </div>

            {/* The grounding pills — code-rendered from the INGREDIENTS she
                was given (never parsed from her prose). Outlet · age · click
                to verify. If she says something news-flavored that has no
                pill here, that's the fabrication tell. */}
            {brief.ingredients && brief.ingredients.news && brief.ingredients.news.length > 0 && (
              <div className="today-pills">
                <span className="today-pills-label">grounded in</span>
                {brief.ingredients.news.map((n, i) =>
                  n.link ? (
                    <a key={i} className="today-pill" href={n.link} target="_blank" rel="noopener noreferrer">
                      {n.source}{formatAge(n.published) ? ` · ${formatAge(n.published)}` : ''}
                    </a>
                  ) : (
                    <span key={i} className="today-pill is-unlinked">
                      {n.source}{formatAge(n.published) ? ` · ${formatAge(n.published)}` : ''}
                    </span>
                  )
                )}
              </div>
            )}

            <button
              className="today-regen today-read"
              title={reading === 'playing' ? 'Stop reading' : 'Read it to me'}
              onClick={readBrief}
              disabled={briefLoading}
            >
              {reading === 'loading' ? '\u2026' : reading === 'playing' ? '\u25A0' : '\u25B6'}
            </button>
            {readError && <div className="today-read-error">{readError}</div>}
            <button className="today-regen" title="Write it again" onClick={() => loadBrief(true)} disabled={briefLoading}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <path d="M21 3v6h-6" />
              </svg>
            </button>
          </>
        ) : (
          <>
            <h1 className="today-greeting">{greeting}</h1>
            <p className="today-sub">
              {briefLoading
                ? 'Writing your brief…'
                : buckets && (buckets.today.length + buckets.overdue.length) > 0
                  ? `${buckets.today.length + buckets.overdue.length} thing${buckets.today.length + buckets.overdue.length === 1 ? '' : 's'} on your plate today.`
                  : 'Nothing pressing. The day is yours.'}
            </p>
            {weather && weather.enabled && weather.current && (
              <p className="today-weather">
                {weather.current.temperature}{weather.current.unit} and {weather.current.condition}
                {weather.place && weather.place.name ? ` in ${weather.place.name}` : ''}
                {weather.current.feels_like !== weather.current.temperature
                  ? ` · feels like ${weather.current.feels_like}${weather.current.unit}`
                  : ''}
              </p>
            )}
          </>
        )}
      </section>

      <div className="today-collage">
        {/* Reminders column */}
        <section className="today-col">
          <h2 className="today-h">Reminders</h2>

          {buckets && buckets.overdue.map((r) => (
            <ReminderCard key={r.id} r={r} overdue onComplete={doComplete} onDismiss={doDismiss} onEdit={doEdit} />
          ))}
          {buckets && buckets.today.map((r) => (
            <ReminderCard key={r.id} r={r} onComplete={doComplete} onDismiss={doDismiss} onEdit={doEdit} />
          ))}
          {buckets && buckets.upcoming.map((r) => (
            <ReminderCard key={r.id} r={r} upcoming onComplete={doComplete} onDismiss={doDismiss} onEdit={doEdit} />
          ))}
          {buckets && buckets.undated.map((r) => (
            <ReminderCard key={r.id} r={r} undated onComplete={doComplete} onDismiss={doDismiss} onEdit={doEdit} />
          ))}
          {buckets &&
            buckets.today.length + buckets.overdue.length + buckets.upcoming.length + buckets.undated.length === 0 && (
            <p className="today-empty">No reminders yet. Add one below, or just ask in chat.</p>
          )}

          <div className="today-add">
            <input name="reminder-text"
              className="today-add-text"
              type="text"
              value={addText}
              placeholder="Add a reminder…"
              onChange={(e) => setAddText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') submitAdd() }}
            />
            <input name="reminder-due" aria-label="Due date"
              className="today-add-date"
              type="date"
              value={addDue}
              onChange={(e) => setAddDue(e.target.value)}
            />
            <button className="today-add-btn" onClick={submitAdd} disabled={!addText.trim()}>
              Add
            </button>
          </div>
        </section>

        {/* Notes column — a daily slice, not the archive (that's the Library). */}
        <section className="today-col">
          <h2 className="today-h">Recent notes</h2>
          {notes.length === 0 ? (
            <p className="today-empty">No notes yet. The Library awaits.</p>
          ) : (
            notes.map((n) => (
              <button key={n.id} className="today-note" onClick={() => onGoToLibrary && onGoToLibrary()}>
                <span className="today-note-title">{n.title}</span>
                {n.preview && <span className="today-note-preview">{n.preview}</span>}
              </button>
            ))
          )}
        </section>
      </div>
    </div>
  )
}

function ReminderCard({ r, overdue, upcoming, undated, onComplete, onDismiss, onEdit }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(r.text)
  const [due, setDue] = useState(r.due ? r.due.slice(0, 10) : '')
  // Time is optional and rides the due ISO ("2026-07-07T15:00"). Loading it
  // separately is what keeps an existing time from being DROPPED on save —
  // and lets someone add a time to a date-only reminder later.
  const [time, setTime] = useState(r.due && r.due.includes('T') ? r.due.slice(11, 16) : '')

  function save() {
    if (!text.trim()) return
    // Time without a date is meaningless — the date gates the time. The
    // precision-aware overdue logic keys off the ISO shape (date vs date+T).
    const iso = due ? (time ? `${due}T${time}` : due) : null
    onEdit(r.id, text.trim(), iso)
    setEditing(false)
  }
  function cancel() {
    setText(r.text)
    setDue(r.due ? r.due.slice(0, 10) : '')
    setTime(r.due && r.due.includes('T') ? r.due.slice(11, 16) : '')
    setEditing(false)
  }

  if (editing) {
    return (
      <div className={`today-rem is-editing ${overdue ? 'is-overdue' : ''}`}>
        <span className="today-rem-body">
          <input
            name="reminder-text"
            className="today-add-text today-edit-text"
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') cancel() }}
            autoFocus
          />
          <input
            name="reminder-due-date"
            className="today-add-date today-edit-date"
            type="date"
            aria-label="Due date (leave empty for no date)"
            value={due}
            onChange={(e) => setDue(e.target.value)}
          />
          <input
            name="reminder-due-time"
            className="today-add-date today-edit-time"
            type="time"
            aria-label="Time (optional, needs a date)"
            title={due ? 'Time (optional)' : 'Pick a date first'}
            value={time}
            onChange={(e) => setTime(e.target.value)}
            disabled={!due}
          />
        </span>
        <button className="today-rem-check" onClick={save} title="Save">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </button>
        <button className="today-rem-x" onClick={cancel} title="Cancel">×</button>
      </div>
    )
  }

  return (
    <div className={`today-rem ${overdue ? 'is-overdue' : ''} ${upcoming || undated ? 'is-later' : ''}`}>
      <button className="today-rem-check" onClick={() => onComplete(r.id)} title="Done">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </button>
      <span className="today-rem-body">
        <span className="today-rem-text">{r.text}</span>
        <span className="today-rem-due">
          {overdue && 'overdue · '}
          {r.due ? formatDue(r.due) : 'no date'}
        </span>
      </span>
      <button className="today-rem-pencil" onClick={() => setEditing(true)} title="Edit">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z" />
        </svg>
      </button>
      <button className="today-rem-x" onClick={() => onDismiss(r.id)} title="Dismiss">×</button>
    </div>
  )
}

// "2026-07-02T19:25+00:00" → "2h" · "45m" · "3d" (age relative to now)
function formatAge(iso) {
  if (!iso) return ''
  try {
    const then = new Date(iso)
    const mins = Math.max(0, Math.round((Date.now() - then.getTime()) / 60000))
    if (mins < 60) return `${mins}m`
    if (mins < 60 * 24) return `${Math.round(mins / 60)}h`
    return `${Math.round(mins / (60 * 24))}d`
  } catch {
    return ''
  }
}

// "2026-07-03" → "Fri, Jul 3" · "2026-07-03T15:00" → "Fri, Jul 3 · 3:00 PM"
function formatDue(iso) {
  try {
    const hasTime = iso.includes('T')
    const d = new Date(hasTime ? iso : iso + 'T00:00')
    const datePart = d.toLocaleDateString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric',
    })
    if (!hasTime) return datePart
    const timePart = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    return `${datePart} · ${timePart}`
  } catch {
    return iso
  }
}

export default TodayRoom
