import { useState, useRef, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import { fetchSettings, saveSettings } from '../settingsApi'
import './ChatRoom.css'

/* The Chat room. Lumina's replies are now rendered through react-markdown, so
   **bold**, *italic*, lists, etc. show as real formatting instead of raw marks.
   Your own messages stay plain text (you typed them — nothing to interpret).
   The streaming + /new + lifted-state logic is all unchanged. */
function ChatRoom({ messages, setMessages, onTurnComplete, onGoToMemory, onGoToToday, onNewConversation, aiName = 'Lumina' }) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const bottomRef = useRef(null)

  // The clock is code's job, so the warmth stays honest: "Good morning" only
  // when it IS morning. The one-minute tick keeps an idle open tab truthful
  // across the day's boundaries — a tablet left open overnight shouldn't
  // still say "Good evening" at breakfast.
  const [hour, setHour] = useState(new Date().getHours())
  // Voice: which message index is speaking ('loading:<i>' while synthesizing).
  // Whole-clip playback — the browser gets a finished WAV, so no cutoffs.
  const [speaking, setSpeaking] = useState(null)
  const speakAudioRef = useRef(null)
  // Voice mode, stage one: toggled ON, every finished reply reads itself.
  // (Stage two — the mic — joins this same control in the STT arc; one
  // switch, taught once, gaining powers.) Persisted in settings so mom
  // sets it once. A ref mirrors it so the streaming closure reads the
  // CURRENT value, not the one captured when the send began.
  const [autoSpeak, setAutoSpeak] = useState(false)
  const autoSpeakRef = useRef(false)
  // Error voice: a failed speak must WHISPER, never shrug (granny rule 2 —
  // no silent failure). {idx, msg}, auto-clears.
  const [speakError, setSpeakError] = useState(null)
  // Voice mode STAGE TWO — the ear. Tap to listen, tap to stop; the
  // transcript lands IN THE INPUT BOX for review (glass-box ears: you see
  // what she heard before it becomes a message, a memory, or a reminder).
  const [micState, setMicState] = useState('idle')   // idle | recording | transcribing
  // EAR-OPEN MODE (field finding 7/6: tapping per utterance is tiring):
  // one tap opens her ear FOR GOOD — she listens whenever it's YOUR turn,
  // and closes politely for hers (while Lumina streams or Emma speaks, the
  // mic discards and waits — otherwise she'd transcribe herself). Tap
  // again to close the ear.
  const [micMode, setMicMode] = useState(false)
  const micModeRef = useRef(false)
  const [micError, setMicError] = useState(null)
  const recorderRef = useRef(null)
  const micStreamRef = useRef(null)
  const micChunksRef = useRef([])
  const audioCtxRef = useRef(null)   // the silence-watcher's ears
  const vadRafRef = useRef(null)

  useEffect(() => {
    fetchSettings()
      .then((s) => { setAutoSpeak(!!s.auto_speak); autoSpeakRef.current = !!s.auto_speak })
      .catch(() => {})
  }, [])

  function toggleAutoSpeak() {
    const next = !autoSpeak
    setAutoSpeak(next)
    autoSpeakRef.current = next
    if (!next && speakAudioRef.current) { speakAudioRef.current.pause(); setSpeaking(null) }
    if (!next) {
      setMicMode(false)
      micModeRef.current = false
      cancelRecording()   // closing voice mode closes the ear too
    }
    saveSettings({ auto_speak: next }).catch((e) => console.warn('[lumina:Chat] auto-speak save failed:', e))
  }

  function whisperMicError(msg) {
    setMicError(msg)
    setTimeout(() => setMicError(null), 6000)
  }

  function teardownVad() {
    if (vadRafRef.current) { cancelAnimationFrame(vadRafRef.current); vadRafRef.current = null }
    if (audioCtxRef.current) { audioCtxRef.current.close().catch(() => {}); audioCtxRef.current = null }
  }

  async function startRecording() {
    // Announce-before-download: her ears (whisper's model) may not be on
    // this computer yet, and the first transcription would otherwise trigger
    // a silent ~500MB fetch — the last unannounced download path in the app.
    // One cheap local GET per tap keeps this stateless and self-healing: the
    // moment the download lands, the next tap just works.
    try {
      const s = await fetch('/api/wizard/voice').then((r) => r.json())
      if (!(s.ready || s.status === 'done')) {
        whisperMicError(
          s.status === 'fetching'
            ? `Her ears are still downloading (${s.phase || 'in progress'}) — almost there.`
            : 'Her ears aren’t on this computer yet — a one-time download. The button is in Settings → Voice.'
        )
        return
      }
    } catch (e) { /* backend unreachable -> fall through; /api/hear stays honest */ }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      micStreamRef.current = stream
      micChunksRef.current = []
      const rec = new MediaRecorder(stream)
      recorderRef.current = rec
      rec.ondataavailable = (e) => { if (e.data.size > 0) micChunksRef.current.push(e.data) }
      rec.onstop = () => {
        const blob = new Blob(micChunksRef.current, { type: rec.mimeType || 'audio/webm' })
        stream.getTracks().forEach((t) => t.stop())
        micStreamRef.current = null
        sendForTranscription(blob)
      }
      rec.start()
      setMicState('recording')

      // AUTO-STOP ON SILENCE (field finding 7/6: three taps per exchange is
      // two too many). The analyser watches the mic's loudness: once you've
      // spoken and then PAUSE (~1.8s), she stops listening by herself.
      // Tap-to-stop remains as the manual override. If nothing is heard at
      // all within 8s, she gives up politely instead of recording a room.
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      audioCtxRef.current = ctx
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 2048
      ctx.createMediaStreamSource(stream).connect(analyser)
      const buf = new Uint8Array(analyser.fftSize)
      const startedAt = Date.now()
      let lastLoud = 0   // 0 = no speech heard yet
      const THRESHOLD = 0.025, SILENCE_MS = 1800, MAX_WAIT_MS = 8000, MAX_REC_MS = 60000
      const tick = () => {
        if (!recorderRef.current || recorderRef.current.state !== 'recording') return
        analyser.getByteTimeDomainData(buf)
        let sum = 0
        for (let i = 0; i < buf.length; i++) { const d = (buf[i] - 128) / 128; sum += d * d }
        const rms = Math.sqrt(sum / buf.length)
        const now = Date.now()
        if (rms > THRESHOLD) lastLoud = now
        if (lastLoud && now - lastLoud > SILENCE_MS) { stopRecording(); return }
        if (!micModeRef.current && !lastLoud && now - startedAt > MAX_WAIT_MS) {
          // One-shot listen with nothing heard: give up politely. (In
          // ear-open mode the ear just stays open — quiet is allowed.)
          cancelRecording()
          whisperMicError("I didn't hear anything. Tap and try again?")
          return
        }
        if (now - startedAt > MAX_REC_MS) { stopRecording(); return }
        vadRafRef.current = requestAnimationFrame(tick)
      }
      vadRafRef.current = requestAnimationFrame(tick)
    } catch (e) {
      console.warn('[lumina:Chat] mic failed:', e)
      whisperMicError("I couldn't reach the microphone. Check the mic icon in the browser's address bar.")
    }
  }

  function stopRecording() {
    teardownVad()
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      setMicState('transcribing')
      recorderRef.current.stop()
    }
  }

  function cancelRecording() {
    teardownVad()
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.ondataavailable = null
      recorderRef.current.onstop = () => {
        if (micStreamRef.current) micStreamRef.current.getTracks().forEach((t) => t.stop())
        micStreamRef.current = null
      }
      recorderRef.current.stop()
    }
    setMicState('idle')
  }

  async function sendForTranscription(blob) {
    try {
      const form = new FormData()
      form.append('audio', blob, 'speech.webm')
      const res = await fetch('/api/transcribe', { method: 'POST', body: form })
      if (!res.ok) {
        const detail = (await res.json().catch(() => ({}))).detail
        throw new Error(detail || 'hearing unavailable')
      }
      const { text } = await res.json()
      if (text) {
        // REVIEW-FIRST: the words land in the input box, appended to any
        // draft — read them, fix "Anna"-heard-as-"Hannah", then send.
        setInput((prev) => (prev.trim() ? prev.trimEnd() + ' ' + text : text))
      } else {
        whisperMicError("I didn't catch any words in that. Try again a little closer?")
      }
      setMicState('idle')
    } catch (e) {
      console.warn('[lumina:Chat] transcription failed:', e)
      setMicState('idle')
      whisperMicError(String(e.message || '').includes('faster-whisper')
        ? 'My hearing is not set up on this computer yet. It needs one small install: pip install faster-whisper.'
        : "I couldn't make out the words just now. Give it another try?")
    }
  }

  // Whose turn is it? The ear arms itself whenever it's YOURS (mode on,
  // idle, nothing streaming, Emma quiet) …
  useEffect(() => {
    if (micMode && micState === 'idle' && !busy && speaking === null) {
      startRecording()
    }
  }, [micMode, micState, busy, speaking])

  // … and closes for HERS: the moment Lumina starts working or talking, an
  // open ear is discarded (it would hear Emma), then re-arms after.
  useEffect(() => {
    if ((busy || speaking !== null) && micState === 'recording') {
      cancelRecording()
    }
  }, [busy, speaking, micState])

  useEffect(() => () => {
    if (vadRafRef.current) cancelAnimationFrame(vadRafRef.current)
    if (audioCtxRef.current) audioCtxRef.current.close().catch(() => {})
    if (micStreamRef.current) micStreamRef.current.getTracks().forEach((t) => t.stop())
  }, [])
  useEffect(() => {
    const tick = setInterval(() => setHour(new Date().getHours()), 60_000)
    return () => clearInterval(tick)
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => () => { if (speakAudioRef.current) speakAudioRef.current.pause() }, [])

  /* When chat fails, diagnose before prescribing (VM 7/11: a skipper met
     "is the backend running on port 8000?" — wrong diagnosis, developer
     dialect — while the true story was "your brain is still downloading"). */
  async function brainErrorText() {
    try {
      const s = await fetch('/api/wizard/pull').then((r) => r.json())
      if (s.status === 'pulling') {
        const pct = s.total_gb > 0 ? Math.min(100, Math.round((s.completed_gb / s.total_gb) * 100)) : 0
        return `My brain is still downloading — about ${pct}% there. I’ll be ready the moment it lands.`
      }
    } catch (e) { /* fall through to the generic truth */ }
    return "I couldn’t reach my brain just now — give it a moment and try again. If this keeps happening, the log in your YourAI folder will say why."
  }

  async function speakMessage(idx, text) {
    if (speakAudioRef.current) { speakAudioRef.current.pause(); speakAudioRef.current = null }
    if (speaking === idx) { setSpeaking(null); return }
    // The same announce-before-download gate as the mic: on the VM (7/11,
    // decliner run) this button silently fetched 330MB — the hole the mic
    // gate predicted. Voice not on disk -> whisper, point at the announce.
    try {
      const s = await fetch('/api/wizard/voice').then((r) => r.json())
      if (!(s.ready || s.status === 'done')) {
        setSpeakError(
          s.status === 'fetching'
            ? `Her voice is still downloading (${s.phase || 'in progress'}) — almost there.`
            : 'Her voice isn’t on this computer yet — a one-time download. The button is in Settings → Voice.'
        )
        setTimeout(() => setSpeakError(null), 6000)
        return
      }
    } catch (e) { /* backend unreachable -> fall through; /api/speak stays honest */ }
    setSpeaking('loading:' + idx)
    try {
      const res = await fetch('/api/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      if (!res.ok) throw new Error('voice unavailable')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      speakAudioRef.current = audio
      audio.onended = () => { setSpeaking(null); URL.revokeObjectURL(url) }
      setSpeaking(idx)
      audio.play()
    } catch (e) {
      console.warn('[lumina:Chat] speak failed:', e)
      setSpeaking(null)
      setSpeakError({ idx, msg: "I couldn't find my voice just now. Check the voice section in Settings." })
      setTimeout(() => setSpeakError(null), 6000)
    }
  }

  async function sendMessage() {
    const text = input.trim()
    if (!text || busy) return

    if (text === '/new') {
      setInput('')
      if (onNewConversation) onNewConversation()
      return
    }

    setInput('')
    setBusy(true)

    const withUser = [
      ...messages,
      { role: 'you', content: text },
      { role: 'lumina', content: '' },
    ]
    const luminaIndex = withUser.length - 1
    setMessages(withUser)

    // Build the history to send: the conversation up to and including the new
    // user message (but NOT the empty lumina placeholder we just added). Take
    // the last 16 messages so the model has memory of the exchange without
    // sending an ever-growing history. Translate our role names ("you"/"lumina")
    // to the ones the model expects ("user"/"assistant").
    const HISTORY_LIMIT = 16
    const history = withUser
      .slice(0, -1) // drop the empty lumina placeholder at the end
      .slice(-HISTORY_LIMIT)
      .map((m) => ({
        role: m.role === 'you' ? 'user' : 'assistant',
        content: m.content,
      }))

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history }),
      })

      const reader = response.body.getReader()
      const decoder = new TextDecoder()

      // Track the assembled conversation locally so we can persist the final
      // state once streaming finishes.
      let assembled = withUser
      // Accumulate the raw stream; the backend may append a memory receipt after
      // the reply, marked by a sentinel. We split that off so it never shows as
      // chat text — it becomes a small "Remembered" note instead.
      const SENTINEL = '\u241E__MEMORY__'
      const REPLY_DONE = '\u241E__REPLYDONE__'
      const REMINDER_S = '\u241E__REMINDERS__'
      const WIKI_S = '\u241E__WIKI__'
      const ALL_MARKERS = [SENTINEL, REPLY_DONE, REMINDER_S, WIKI_S]
      let raw = ''
      let savedReply = false

      // Visible reply = text before the EARLIEST marker of any kind.
      const visibleCut = (s) => {
        let cut = s.length
        for (const m of ALL_MARKERS) {
          const at = s.indexOf(m)
          if (at !== -1) cut = Math.min(cut, at)
        }
        return cut
      }
      // Payload of a marker = text after it, up to the next marker (or end).
      const payloadOf = (s, marker) => {
        const at = s.indexOf(marker)
        if (at === -1) return null
        let end = s.length
        for (const m of ALL_MARKERS) {
          const i = s.indexOf(m, at + marker.length)
          if (i !== -1) end = Math.min(end, i)
        }
        return s.slice(at + marker.length, end)
      }

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        raw += decoder.decode(value, { stream: true })

        const visible = raw.slice(0, visibleCut(raw))

        setMessages((prev) => {
          const next = [...prev]
          next[luminaIndex] = { ...next[luminaIndex], content: visible }
          assembled = next
          return next
        })

        // The reply-done marker arrives right when the reply text is complete,
        // BEFORE the (slower) extraction runs. Save now so a refresh during
        // extraction can't lose the reply — and free the send button, since the
        // receipt tail is background work the user shouldn't wait on.
        if (raw.indexOf(REPLY_DONE) !== -1 && !savedReply) {
          savedReply = true
          setBusy(false)
          if (onTurnComplete) onTurnComplete(assembled)
        }
      }

      // After streaming, parse any receipts and attach them to the message.
      const memPayload = payloadOf(raw, SENTINEL)
      const remPayload = payloadOf(raw, REMINDER_S)
      const wikiPayload = payloadOf(raw, WIKI_S)
      if (memPayload !== null || remPayload !== null || wikiPayload !== null) {
        const visible = raw.slice(0, visibleCut(raw))
        let remembered = []
        let reminders = []
        let grounding = null
        if (memPayload !== null) {
          try { remembered = JSON.parse(memPayload).remembered || [] }
          catch (e) { console.warn('[lumina:Chat] memory receipt parse failed:', e) }
        }
        if (remPayload !== null) {
          try { reminders = JSON.parse(remPayload).reminders || [] }
          catch (e) { console.warn('[lumina:Chat] reminder receipt parse failed:', e) }
        }
        if (wikiPayload !== null) {
          try { grounding = JSON.parse(wikiPayload).grounding || null }
          catch (e) { console.warn('[lumina:Chat] grounding receipt parse failed:', e) }
        }
        // Build the final messages synchronously so the SAVE below reliably
        // includes the receipts. (setMessages is async — relying on it to update
        // `assembled` before we save was a race that sometimes dropped the
        // receipt.)
        const finalMessages = [...assembled]
        finalMessages[luminaIndex] = {
          ...finalMessages[luminaIndex],
          content: visible.trimEnd(),
          remembered,
          reminders,
          grounding,
        }
        assembled = finalMessages
        setMessages(finalMessages)
      }

      // Reply finished: persist the whole conversation (with receipt) to its file.
      if (onTurnComplete) onTurnComplete(assembled)

      // Voice mode: a finished reply reads itself. The ref (not the state)
      // is consulted so a toggle flipped mid-stream is honored.
      const doneReply = assembled[luminaIndex]
      if (autoSpeakRef.current && doneReply && doneReply.content) {
        speakMessage(luminaIndex, doneReply.content)
      }
    } catch (err) {
      // Diagnose first (async), then paint — an updater callback can't await.
      const errText = await brainErrorText()
      setMessages((prev) => {
        const next = [...prev]
        next[luminaIndex] = { role: 'lumina', content: errText }
        return next
      })
    } finally {
      setBusy(false)
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  return (
    <div className="chatroom">
      <main className="chat">
        {messages.length === 0 ? (
          <div className="empty">
            <h1 className="empty-title">{greetingFor(hour)}</h1>
            <p className="empty-sub">What's on your mind?</p>
          </div>
        ) : (
          messages.map((m, i) => (
            <div key={i} className={`row row-${m.role}`}>
              <div className={`bubble bubble-${m.role}`}>
                {m.role === 'lumina' ? (
                  // Lumina's reply: rendered as Markdown. While streaming, a
                  // half-finished "**" just shows as text until its pair
                  // arrives, then snaps to bold — no flicker.
                  m.content ? (
                    <div className="markdown">
                      <ReactMarkdown>{m.content}</ReactMarkdown>
                    </div>
                  ) : (
                    <span className="thinking">…</span>
                  )
                ) : (
                  // Your message: plain text, exactly as typed.
                  m.content
                )}
              </div>
              {/* Speak — whole-clip playback of this reply. */}
              {m.role === 'lumina' && m.content && (
                <button
                  className="speak-btn"
                  onClick={() => speakMessage(i, m.content)}
                  aria-label={speaking === i ? 'Stop reading this reply' : 'Read this reply aloud'}
                >
                  {speaking === 'loading:' + i ? (
                    <span className="speak-wait">…</span>
                  ) : speaking === i ? (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                      <rect x="7" y="7" width="10" height="10" rx="1.5" />
                    </svg>
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M11 5 6 9H2v6h4l5 4z" />
                      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                    </svg>
                  )}
                </button>
              )}
              {speakError && speakError.idx === i && (
                <div className="speak-error">{speakError.msg}</div>
              )}
              {/* Grounding pill — the diligence receipt. Two states, both
                  honest: grounded in a real article (with a link), or checked
                  and found nothing solid. Visible effort either way. */}
              {m.role === 'lumina' && m.grounding && (
                <div className="mem-receipt wiki-pill">
                  <span className="wiki-pill-mark">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                    </svg>
                  </span>
                  {m.grounding.status === 'ok' ? (
                    <span className="mem-receipt-text">
                      Grounded in Wikipedia:{' '}
                      {m.grounding.url ? (
                        <a className="wiki-pill-link" href={m.grounding.url} target="_blank" rel="noreferrer">
                          {m.grounding.title}
                        </a>
                      ) : (
                        m.grounding.title
                      )}
                    </span>
                  ) : (
                    <span className="mem-receipt-text">Checked Wikipedia: no solid result</span>
                  )}
                </div>
              )}
              {/* Memory receipt — shown when Lumina remembered something this
                  turn. Transparent (you see what was saved) and teaches where to
                  go to change it. */}
              {m.role === 'lumina' && m.remembered && m.remembered.length > 0 &&
                m.remembered.map((item, ri) => {
                  const text = typeof item === 'string' ? item : item.text
                  const memId = typeof item === 'string' ? null : item.id
                  return (
                    <div key={ri} className="mem-receipt">
                      <span className="mem-receipt-mark">✦</span>
                      <span className="mem-receipt-text">Remembered: {text}</span>
                      <button
                        className="mem-receipt-link"
                        onClick={() => onGoToMemory && onGoToMemory(memId)}
                      >
                        Edit in Memory
                      </button>
                    </div>
                  )
                })}
              {/* Reminder cards — created this turn. The date shown is the one
                  CODE parsed, so a misread "Friday" is visible and fixable. */}
              {m.role === 'lumina' && m.reminders && m.reminders.length > 0 &&
                m.reminders.map((r) => (
                  <div key={r.id} className="rem-card">
                    <span className="rem-card-icon">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 7v5l3 2" />
                      </svg>
                    </span>
                    <span className="rem-card-body">
                      <span className="rem-card-text">Reminder set: {r.text}</span>
                      <span className={`rem-card-due ${r.due ? '' : 'is-undated'}`}>
                        {r.due
                          ? formatDue(r.due)
                          : (r.when_phrase
                              ? `couldn't read "${r.when_phrase}" as a date, so no date was set`
                              : 'no date set')}
                      </span>
                    </span>
                    <button
                      className="mem-receipt-link"
                      onClick={() => onGoToToday && onGoToToday()}
                    >
                      Edit in Today
                    </button>
                  </div>
                ))}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </main>

      <footer className="composer">
        <textarea
          name="message"
          aria-label="Message"
          className="input"
          rows="1"
          placeholder={`Message ${aiName}…`}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        {autoSpeak && (
          <button
            className={`mic-btn ${micState === 'recording' ? 'mic-live' : ''} ${micMode && micState !== 'recording' ? 'mic-armed' : ''}`}
            onClick={() => {
              if (micMode) {
                setMicMode(false)
                micModeRef.current = false
                cancelRecording()
              } else {
                setMicMode(true)
                micModeRef.current = true
                // the turn-taking effect arms the ear
              }
            }}
            title={micState === 'recording' ? 'Listening. Pause, and your words land in the box. Tap to turn the mic off.' : micState === 'transcribing' ? 'Writing down what I heard\u2026' : micMode ? 'Mic on, waiting for your AI to finish. Tap to turn it off.' : 'Tap to turn the mic on. It listens whenever it is your turn.'}
            aria-label={micMode ? 'Turn the mic off' : 'Turn the mic on'}
            aria-pressed={micMode}
          >
            {micState === 'transcribing' ? (
              <span className="mic-wait">{'\u2026'}</span>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
            )}
          </button>
        )}
        <button
          className={`voice-toggle ${autoSpeak ? 'voice-toggle-on' : ''}`}
          onClick={toggleAutoSpeak}
          title={autoSpeak ? 'Voice mode on. Replies read themselves.' : 'Voice mode off'}
          aria-pressed={autoSpeak}
          aria-label="Voice mode"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 5 6 9H2v6h4l5 4z" />
            <path d="M15.5 8.5a5 5 0 0 1 0 7" />
            <path d="M18.5 5.5a9 9 0 0 1 0 13" />
          </svg>
        </button>
        <button
          className="send"
          onClick={sendMessage}
          disabled={busy || !input.trim()}
        >
          Send
        </button>
      </footer>
      
      {micError && <p className="mic-error">{micError}</p>}

      {/* Standing AI-fallibility disclaimer — quiet by design. Same honesty
          species as the receipts: name the limits, don't hide them. */}
      <p className="chat-disclaimer">AI can make mistakes. Please double-check responses.</p>
    </div>
  )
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

// 5–11am morning · 12–4pm afternoon · 5–9pm evening · the rest belongs to night owls.
function greetingFor(hour) {
  if (hour >= 5 && hour < 12) return 'Good morning.'
  if (hour >= 12 && hour < 17) return 'Good afternoon.'
  if (hour >= 17 && hour < 22) return 'Good evening.'
  return 'Up late.'
}

export default ChatRoom
