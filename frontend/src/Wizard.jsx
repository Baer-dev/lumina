import { useState, useEffect, useRef } from 'react'
import './Wizard.css'

/* The first handshake. Plumbing first (Ollama story, the brain shelf), then
   the birth taps (name, vibe, purpose) — which run WHILE the brain downloads,
   so the wait is spent on bonding instead of a progress bar. "Meet [Name]!"
   gates on the brain actually arriving.

   Everything here narrates rather than hides — the install is the first
   lesson. Real model names stay visible, grayed cards keep their reasons,
   and the download strip reads out what Ollama is actually doing. */

/* The audition lines — each vibe card SPEAKS before it's chosen. This is
   moat copy: tune freely, these are opening bids. Keep them distinct enough
   that a stranger can hear the difference in one read. */
const VIBES = [
  { id: 'warm',       label: 'Warm',       line: 'Hey, good to see you — what are we working on today?' },
  { id: 'direct',     label: 'Direct',     line: 'Ready when you are. What’s first?' },
  { id: 'thoughtful', label: 'Thoughtful', line: 'Hmm — there may be more to that than it seems. Let’s look.' },
  { id: 'playful',    label: 'Playful',    line: 'Oh good, you’re here. Let’s stir up some (productive) trouble.' },
]

const NAME_IDEAS = ['Lumina', 'Sage', 'Biscuit', 'Pixel', 'Friday']

/* Where "back" leads from each step. Welcome has nowhere to go; everything
   else can retrace one beat — excitement-proof, like its requester. */
const BACK = {
  ollama: 'welcome',
  shelf: 'ollama',
  name: 'shelf',
  vibe: 'name',
  purpose: 'vibe',
  meet: 'purpose',
  voice_offer: 'meet',
  voice_fetch: 'voice_offer',
  voice_pick: 'voice_offer',
}

/* No recipes chip, deliberately: recipe chat invites allergy questions, and
   the scope doc's rule stands — never a guardian of safety-critical info. */
const PURPOSES = [
  { id: 'todos',     label: '✅ To-dos & reminders' },
  { id: 'notes',     label: '📝 Notes & ideas' },
  { id: 'chatting',  label: '💬 Just chatting' },
  { id: 'learning',  label: '📚 Learning things' },
  { id: 'writing',   label: '✍️ Writing help' },
  { id: 'everything', label: '✨ A bit of everything' },
]

/* The Meet greeting, canned per vibe and referencing their picks — always
   charming, never dependent on a generation that could stumble in the very
   first moment. The REAL model speaks one tap later, in the chat. */
function greeting(vibe, name, purposeIds) {
  const labels = PURPOSES.filter(
    (p) => purposeIds.includes(p.id) && p.id !== 'everything'
  ).map((p) => p.label.replace(/^\S+\s/, '').toLowerCase())
  const p =
    labels.length === 0
      ? 'whatever the day needs'
      : labels.length === 1
        ? labels[0]
        : labels.slice(0, -1).join(', ') + ' and ' + labels[labels.length - 1]
  switch (vibe) {
    case 'direct':
      return `I’m ${name}. ${p[0].toUpperCase() + p.slice(1)} — understood. Ready when you are.`
    case 'thoughtful':
      return `Hello — I’m ${name}. ${p[0].toUpperCase() + p.slice(1)}… I’ve already got a few thoughts. Where shall we start?`
    case 'playful':
      return `${name}, at your service! ${p[0].toUpperCase() + p.slice(1)}? Excellent taste. Let’s cause a little productive trouble.`
    default:
      return `Hi, I’m ${name}! I hear we’ll be doing ${p} together — I’m really glad you’re here. What’s first?`
  }
}

function Wizard({ onComplete }) {
  const [step, setStep] = useState('welcome')
  const [wstate, setWstate] = useState(null)   // /api/wizard/state payload
  const [brain, setBrain] = useState(null)     // chosen shelf card
  const [needsPull, setNeedsPull] = useState(false)
  const [pull, setPull] = useState(null)       // /api/wizard/pull payload
  const [name, setName] = useState('')
  const [vibe, setVibe] = useState(null)
  const [purposes, setPurposes] = useState([])
  const [finishing, setFinishing] = useState(false)
  const [voiceFetch, setVoiceFetch] = useState(null)  // /api/wizard/voice payload
  const [voiceMenu, setVoiceMenu] = useState(null)    // /api/voice/menu payload
  const [voicePick, setVoicePick] = useState(null)
  const [sampleBusy, setSampleBusy] = useState(null)  // voice id mid-playback
  const [sampleErr, setSampleErr] = useState(false)

  const refreshState = () =>
    fetch('/api/wizard/state')
      .then((r) => r.json())
      .then(setWstate)
      .catch((e) => console.warn('[lumina:Wizard] state failed:', e))

  useEffect(() => { refreshState() }, [])

  /* The Ollama vigil: while we're on that step and it isn't installed,
     re-probe every 3s. The moment it appears, the screen celebrates. */
  useEffect(() => {
    if (step !== 'ollama' || wstate?.ollama?.installed) return
    const t = setInterval(refreshState, 3000)
    return () => clearInterval(t)
  }, [step, wstate?.ollama?.installed])

  /* The download narration: once a pull starts, poll until it settles. */
  const pulling = needsPull && (!pull || pull.status === 'pulling')
  useEffect(() => {
    if (!pulling) return
    const t = setInterval(() => {
      fetch('/api/wizard/pull')
        .then((r) => r.json())
        .then(setPull)
        .catch(() => {})
    }, 1500)
    return () => clearInterval(t)
  }, [pulling])

  /* The voice-and-ears narration: poll while fetching; when it lands,
     load the shelf and move to the audition. */
  useEffect(() => {
    if (step !== 'voice_fetch') return
    const t = setInterval(() => {
      fetch('/api/wizard/voice')
        .then((r) => r.json())
        .then((s) => {
          setVoiceFetch(s)
          if (s.status === 'done') {
            fetch('/api/voice/menu')
              .then((r) => r.json())
              .then(setVoiceMenu)
              .catch(() => {})
            setStep('voice_pick')
          }
        })
        .catch(() => {})
    }, 2000)
    return () => clearInterval(t)
  }, [step])

  function playSample(voiceId) {
    setSampleBusy(voiceId)
    setSampleErr(false)
    fetch('/api/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: voiceMenu?.sample_text || 'Hi there!', voice: voiceId }),
    })
      .then((r) => { if (!r.ok) throw new Error('speak failed'); return r.blob() })
      .then((blob) => {
        const a = new Audio(URL.createObjectURL(blob))
        a.onended = () => setSampleBusy(null)
        return a.play()
      })
      .catch(() => { setSampleBusy(null); setSampleErr(true) })
  }

  const installedNames = new Set(
    (wstate?.ollama?.models || []).map((m) => m.name)
  )

  function chooseBrain(card) {
    if (card.fit === 'too_big' || card.disk_ok === false) return
    setBrain(card)
    if (installedNames.has(card.id)) {
      setNeedsPull(false)
      setStep('name')
      return
    }
    // The backend owns the swap logic: asking for the brain already in
    // flight continues it; asking for a different one cancels and restarts.
    // A changed mind here actually changes the download.
    setNeedsPull(true)
    setPull(null)
    fetch('/api/wizard/pull', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brain: card.id }),
    })
      .then((r) => r.json())
      .then(setPull)
      .catch((e) => console.warn('[lumina:Wizard] pull failed to start:', e))
    setStep('name')
  }

  function retryPull() {
    if (!brain) return
    fetch('/api/wizard/pull', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brain: brain.id }),
    })
      .then((r) => r.json())
      .then(setPull)
      .catch(() => {})
  }

  function finish(finalName, finalVibe, finalPurposes, finalVoice = '') {
    if (finishing) return
    setFinishing(true)
    fetch('/api/wizard/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ai_name: finalName,
        personality: finalVibe,
        brain: brain ? brain.id : 'llama3.2:3b',
        purposes: finalPurposes,
        voice_preset: finalVoice,
      }),
    })
      .then(() => onComplete())
      .catch((e) => {
        console.warn('[lumina:Wizard] complete failed:', e)
        setFinishing(false)
      })
  }

  /* The skip door — legal only once a brain exists (the app can't chat
     brainless). Skippers still get a named, personable default — and if the
     brain is still downloading, they land on Meet, whose gate makes them
     wait like everyone else: on the VM (7/11) a skipper reached the app
     before the brain existed and met a raw error instead of a greeting. */
  const skip = () => {
    setName('Lumina')
    setVibe('warm')
    if (!brainReady) { setStep('meet'); return }
    finish('Lumina', 'warm', [])
  }

  const pct =
    pull && pull.total_gb > 0
      ? Math.min(100, Math.round((pull.completed_gb / pull.total_gb) * 100))
      : 0
  const brainReady = !needsPull || (pull && pull.status === 'done')
  const pullErrored = pull && pull.status === 'error'

  if (!wstate) {
    return (
      <div className="wizard">
        <span className="presence-dot" aria-hidden="true" />
      </div>
    )
  }

  return (
    <div className="wizard">
      <div className="wiz-card">
        {step === 'welcome' && (
          <>
            <span className="presence-dot wiz-dot" aria-hidden="true" />
            <h1 className="wiz-title">Hi.</h1>
            <p className="wiz-lead">
              I’m going to be your AI — living entirely on this computer,
              nowhere else. But first, let’s bring me to life together. It
              takes about a minute.
            </p>
            <button className="wiz-primary" onClick={() => setStep('ollama')}>
              Let’s go
            </button>
          </>
        )}

        {step === 'ollama' && wstate.ollama.installed && (
          <>
            <h1 className="wiz-title">The engine’s already here ✓</h1>
            <p className="wiz-lead">
              I think using an engine called <strong>Ollama</strong> — it runs
              AI brains right on this computer. You already have it, so we can
              skip ahead.
            </p>
            <button className="wiz-primary" onClick={() => setStep('shelf')}>
              Pick my brain →
            </button>
          </>
        )}

        {step === 'ollama' && !wstate.ollama.installed && (
          <>
            <h1 className="wiz-title">First, the engine</h1>
            <p className="wiz-lead">
              I think using an engine called <strong>Ollama</strong> — free,
              open, and it runs entirely on this computer. Install it from
              their site, and I’ll notice the moment it’s ready.
            </p>
            <a
              className="wiz-primary wiz-link"
              /* Post-install it can take a few seconds for Ollama's engine to
                 start answering — the vigil's polling catches it; this line
                 just keeps a fast clicker from doubting (VM 7/11). */
              href="https://ollama.com/download"
              target="_blank"
              rel="noreferrer"
            >
              Get Ollama →
            </a>
            <p className="wiz-waiting">Watching for it…</p>
            <p className="wiz-hw">
              Installed it but nothing happening? Make sure Ollama is actually
              running — look for the little llama near your clock, or open
              Ollama from the Start Menu. I'll notice within seconds.
            </p>
          </>
        )}

        {step === 'shelf' && (
          <>
            <h1 className="wiz-title">Pick my brain</h1>
            <p className="wiz-lead">
              A “model” is what makes an AI think. Bigger ones are
              smarter but need a stronger computer — here’s what yours can
              carry.
            </p>
            <p className="wiz-hw">
              {wstate.hardware.ram_gb
                ? `Memory: ${wstate.hardware.ram_gb} GB · Disk space free: ${wstate.hardware.free_disk_gb} GB` +
                  (wstate.hardware.vram_gb ? ` · Graphics card: ${wstate.hardware.vram_gb} GB` : '')
                : 'I couldn’t read this computer’s specs — the choice is yours, honestly unverified.'}
            </p>
            <div className="wiz-shelf">
              {wstate.shelf.map((card) => {
                const has = installedNames.has(card.id)
                const blocked = card.fit === 'too_big' || card.disk_ok === false
                return (
                  <button
                    key={card.id}
                    className={`wiz-brain ${blocked ? 'is-blocked' : ''} ${card.fit === 'tight' ? 'is-tight' : ''} ${brain?.id === card.id ? 'is-on' : ''}`}
                    onClick={() => chooseBrain(card)}
                    disabled={blocked}
                  >
                    <span className="wiz-brain-label">{card.label}</span>
                    <span className="wiz-brain-id">{card.id} · {card.download_gb} GB</span>
                    <span className="wiz-brain-blurb">{card.blurb}</span>
                    {has && !blocked && (
                      <span className="wiz-brain-note is-good">✓ already on this computer — no download</span>
                    )}
                    {card.fit === 'tight' && !blocked && (
                      <span className="wiz-brain-note is-tight">Fits, but it’s a tight squeeze — thinking will be slower</span>
                    )}
                    {card.gpu_fit === 'full' && !blocked && (
                      <span className="wiz-brain-note is-good">Runs fully on your graphics card — quick</span>
                    )}
                    {card.gpu_fit === 'partial' && !blocked && (
                      <span className="wiz-brain-note is-no">Won’t fit fully on your graphics card — she’ll think more slowly</span>
                    )}
                    {card.fit === 'too_big' && (
                      <span className="wiz-brain-note is-no">Needs ~{card.min_ram_gb} GB memory; this computer has {card.ram_gb}</span>
                    )}
                    {card.fit !== 'too_big' && card.disk_ok === false && (
                      <span className="wiz-brain-note is-no">Needs {card.disk_needed_gb} GB free; this computer has {card.disk_free_gb}</span>
                    )}
                  </button>
                )
              })}
            </div>
          </>
        )}

        {step === 'name' && (
          <>
            <h1 className="wiz-title">What should we call me?</h1>
            <input
              className="wiz-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Type a name…"
              maxLength={40}
              autoFocus
            />
            <div className="wiz-chips">
              {NAME_IDEAS.map((n) => (
                <button key={n} className="wiz-chip" onClick={() => setName(n)}>
                  {n}
                </button>
              ))}
            </div>
            <button
              className="wiz-primary"
              onClick={() => setStep('vibe')}
              disabled={!name.trim()}
            >
              That’s the one
            </button>
            <button className="wiz-skip" onClick={skip} disabled={finishing}>
              Skip setup — I’ll take the defaults
            </button>
          </>
        )}

        {step === 'vibe' && (
          <>
            <h1 className="wiz-title">What’s {name.trim()} like?</h1>
            <p className="wiz-lead">Each one says hello — pick the voice that sounds right. You can change this anytime.</p>
            <div className="wiz-vibes">
              {VIBES.map((v) => (
                <button
                  key={v.id}
                  className={`wiz-vibe ${vibe === v.id ? 'is-on' : ''}`}
                  onClick={() => { setVibe(v.id); setStep('purpose') }}
                >
                  <span className="wiz-vibe-label">{v.label}</span>
                  <span className="wiz-vibe-line">“{v.line}”</span>
                </button>
              ))}
            </div>
          </>
        )}

        {step === 'purpose' && (
          <>
            <h1 className="wiz-title">What will you two get up to?</h1>
            <p className="wiz-lead">Pick as many as you like.</p>
            <div className="wiz-chips wiz-chips-wrap">
              {PURPOSES.map((p) => (
                <button
                  key={p.id}
                  className={`wiz-chip ${purposes.includes(p.id) ? 'is-on' : ''}`}
                  onClick={() =>
                    setPurposes((prev) =>
                      prev.includes(p.id)
                        ? prev.filter((x) => x !== p.id)
                        : [...prev, p.id]
                    )
                  }
                >
                  {p.label}
                </button>
              ))}
            </div>
            <button className="wiz-primary" onClick={() => setStep('meet')}>
              Bring {name.trim()} to life
            </button>
          </>
        )}

        {step === 'meet' && !brainReady && !pullErrored && (
          <>
            <h1 className="wiz-title">Almost — the brain is still arriving</h1>
            <p className="wiz-lead">
              {pct}% · {pull?.detail || 'downloading'}
            </p>
            <div className="wiz-bar"><div className="wiz-bar-fill" style={{ width: `${pct}%` }} /></div>
            <p className="wiz-waiting">This happens once — after today, she never needs to download it again.</p>
          </>
        )}

        {step === 'meet' && pullErrored && (
          <>
            <h1 className="wiz-title">The download hit a snag</h1>
            <p className="wiz-error">{pull.error}</p>
            <button className="wiz-primary" onClick={retryPull}>Try again</button>
          </>
        )}

        {step === 'meet' && brainReady && (
          <>
            <span className="presence-dot wiz-dot" aria-hidden="true" />
            <h1 className="wiz-title">Meet {name.trim()}</h1>
            <p className="wiz-greeting">“{greeting(vibe || 'warm', name.trim(), purposes)}”</p>
            <p className="wiz-safety">
              One honest thing before we start: {name.trim()} is smart but can
              be confidently wrong — great for ideas, organizing, and company;
              double-check anything important.
            </p>
            <button className="wiz-primary" onClick={() => setStep('voice_offer')} disabled={finishing}>
              One more thing →
            </button>
          </>
        )}

        {step === 'voice_offer' && (
          <>
            <h1 className="wiz-title">{name.trim() || 'Lumina'} can also speak — and listen</h1>
            <p className="wiz-lead">
              Six voices and a pair of ears, all running right here — so you can
              talk instead of type. It's an ~830MB download that happens once,
              and nothing you say ever leaves this computer.
            </p>
            <button
              className="wiz-primary"
              onClick={() => {
                fetch('/api/wizard/voice', { method: 'POST' })
                  .then((r) => r.json())
                  .then((s) => {
                    setVoiceFetch(s)
                    setStep(s.status === 'done' ? 'voice_pick' : 'voice_fetch')
                    if (s.status === 'done') {
                      fetch('/api/voice/menu').then((r) => r.json()).then(setVoiceMenu).catch(() => {})
                    }
                  })
                  .catch(() => setStep('voice_fetch'))
              }}
            >
              Give {name.trim() || 'Lumina'} a voice
            </button>
            <button className="wiz-skip" onClick={() => finish(name.trim(), vibe || 'warm', purposes)} disabled={finishing}>
              Maybe later — it's in Settings. Start talking →
            </button>
          </>
        )}

        {step === 'voice_fetch' && voiceFetch?.status === 'error' && (
          <>
            <h1 className="wiz-title">The download hit a snag</h1>
            <p className="wiz-error">{voiceFetch.error}</p>
            <button
              className="wiz-primary"
              onClick={() => fetch('/api/wizard/voice', { method: 'POST' }).then((r) => r.json()).then(setVoiceFetch).catch(() => {})}
            >
              Try again
            </button>
            <button className="wiz-skip" onClick={() => finish(name.trim(), vibe || 'warm', purposes)} disabled={finishing}>
              Skip for now — Settings has it
            </button>
          </>
        )}

        {step === 'voice_fetch' && voiceFetch?.status !== 'error' && (
          <>
            <h1 className="wiz-title">Fetching her voice and ears</h1>
            <p className="wiz-lead">{voiceFetch?.phase || 'starting'}…</p>
            <p className="wiz-waiting">This happens once — after today, her voice lives on this computer for good.</p>
            <button className="wiz-skip" onClick={() => finish(name.trim(), vibe || 'warm', purposes)} disabled={finishing}>
              Head in while it finishes →
            </button>
          </>
        )}

        {step === 'voice_pick' && (
          <>
            <h1 className="wiz-title">Which voice is {name.trim() || 'Lumina'}'s?</h1>
            <p className="wiz-lead">Tap ▶ to hear each one. The first play can take a minute on some computers while her voice warms up — after that she's quick.</p>
            {sampleErr && <p className="wiz-error">Couldn't play that one — her voice may still be warming up. Try again in a moment.</p>}
            <div className="wiz-voices">
              {(voiceMenu?.voices || []).map((v) => (
                <div key={v.id} className={`wiz-voice ${voicePick === v.id ? 'is-on' : ''}`}>
                  <button className="wiz-voice-pick" onClick={() => setVoicePick(v.id)}>
                    <span className="wiz-vibe-label">{v.label}</span>
                    <span className="wiz-vibe-line">{v.blurb}</span>
                  </button>
                  <button className="wiz-voice-play" onClick={() => playSample(v.id)} disabled={sampleBusy === v.id}>
                    {sampleBusy === v.id ? '…' : '▶'}
                  </button>
                </div>
              ))}
            </div>
            <button
              className="wiz-primary"
              onClick={() => finish(name.trim(), vibe || 'warm', purposes, voicePick || '')}
              disabled={finishing || !voicePick}
            >
              That's her voice — start talking →
            </button>
            <button className="wiz-skip" onClick={() => finish(name.trim(), vibe || 'warm', purposes)} disabled={finishing}>
              Skip the pick — the default is lovely
            </button>
          </>
        )}

        {/* Back lives IN the card, at the bottom — the card is where a
            first-timer's eyes actually are; a fixed corner is a power-user
            spot (field-tested: its requester missed it three times). */}
        {BACK[step] && !finishing && (
          <button className="wiz-back" onClick={() => setStep(BACK[step])}>
            ‹ Back
          </button>
        )}
      </div>

      {/* The download strip: visible through the birth taps, so the brain's
          journey is narrated without ever blocking the bonding. */}
      {needsPull && ['name', 'vibe', 'purpose'].includes(step) && (
        <div className="wiz-strip">
          {pullErrored ? (
            <span className="wiz-strip-error">
              The brain download hit a snag — you’ll get a retry at the end.
            </span>
          ) : pull?.status === 'done' ? (
            <span>brain ready ✓</span>
          ) : (
            <span>her brain is arriving — {pct}% · {pull?.detail || 'starting'}</span>
          )}
        </div>
      )}
    </div>
  )
}

export default Wizard
