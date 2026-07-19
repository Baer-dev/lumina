import { useState, useEffect, useRef } from 'react'
import { fetchSettings, saveSettings } from '../settingsApi'
import './SettingsRoom.css'

/* The Settings room. Edits the real, persisted settings (saved to
   ~/YourAI/settings.json via App's wrappers). Three sections: your names,
   appearance, and a read-only glass-box panel that's honest about what's
   running and where data lives. */
function SettingsRoom({
  theme,
  setTheme,
  userName,
  setUserName,
  aiName,
  setAiName,
  pronouns,
  setPronouns,
  model,
  setModel,
}) {
  const PRESET_PRONOUNS = ['she/her', 'he/him', 'they/them']
  const isCustom = pronouns && !PRESET_PRONOUNS.includes(pronouns)
  return (
    <div className="settings">
      <h1 className="settings-title">Settings</h1>

      {/* --- Names ------------------------------------------------------- */}
      <section className="setting-block">
        <div className="setting-row">
          <div className="setting-text">
            <h2 className="setting-name">What should I call you?</h2>
            <p className="setting-desc">The name your AI uses for you.</p>
          </div>
          <input
            name="user-name"
            className="text-input"
            type="text"
            value={userName}
            placeholder="Your name"
            onChange={(e) => setUserName(e.target.value)}
          />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <h2 className="setting-name">Your AI's name</h2>
            <p className="setting-desc">
              What you'd like to call your AI. Shows up in the corner.
            </p>
          </div>
          <input
            name="ai-name"
            className="text-input"
            type="text"
            value={aiName}
            placeholder="Lumina"
            onChange={(e) => setAiName(e.target.value)}
          />
        </div>

        <div className="setting-row">
          <div className="setting-text">
            <h2 className="setting-name">Your pronouns</h2>
            <p className="setting-desc">
              So your AI refers to you correctly. Optional.
            </p>
          </div>
          <div className="pronoun-picker">
            <div className="pronoun-chips">
              {PRESET_PRONOUNS.map((p) => (
                <button
                  key={p}
                  className={`pronoun-chip ${pronouns === p ? 'is-on' : ''}`}
                  onClick={() => setPronouns(p)}
                >
                  {p}
                </button>
              ))}
              <button
                className={`pronoun-chip ${isCustom ? 'is-on' : ''}`}
                onClick={() => setPronouns(isCustom ? pronouns : ' ')}
              >
                Custom
              </button>
            </div>
            {isCustom && (
              <input
                name="ai-pronouns"
                className="text-input pronoun-custom"
                type="text"
                value={pronouns.trim()}
                placeholder="e.g. ze/zir"
                onChange={(e) => setPronouns(e.target.value)}
                autoFocus
              />
            )}
          </div>
        </div>
      </section>

      {/* --- Appearance -------------------------------------------------- */}
      <section className="setting-block">
        <div className="setting-row">
          <div className="setting-text">
            <h2 className="setting-name">Appearance</h2>
            <p className="setting-desc">
              Light for daytime, dark for evening. Your choice is remembered.
            </p>
          </div>
          <div className="segmented" role="group" aria-label="Theme">
            <button
              className={`seg ${theme === 'light' ? 'seg-on' : ''}`}
              onClick={() => setTheme('light')}
            >
              Light
            </button>
            <button
              className={`seg ${theme === 'dark' ? 'seg-on' : ''}`}
              onClick={() => setTheme('dark')}
            >
              Dark
            </button>
          </div>
        </div>
      </section>

      {/* --- Weather: the FIRST reach outside the machine — consent-gated. --- */}
      <WeatherSettings />

      {/* --- News: curated RSS feeds — consent-gated, user-picked outlets. --- */}
      <NewsSettings />

      {/* --- Wikipedia: the honesty centerpiece — consent-gated lookups. --- */}
      <WikipediaSettings />
      <UpdateSettings />

      {/* --- Voice: Kokoro presets. Fully local, so no consent gate — just taste. --- */}
      <BrainSettings model={model} setModel={setModel} />
      <VoiceSettings />

      {/* --- Notes: where they live — the Obsidian-vault door. --- */}
      <NotesSettings />

      {/* --- Glass-box: honest about what's running, LIVE. --------------- */}
      <UnderTheHood />
    </div>
  )
}

/* The weather consent block. This is deliberately more than a toggle — it's
   the moment Lumina teaches the local-vs-online boundary: everything else
   stays on your machine; THIS feature, and only this one, reaches out. Off by
   default; nothing is fetched until the person says yes. Self-contained (owns
   its settings fields directly) to keep App's prop-drilling sane. */
function WeatherSettings() {
  const [enabled, setEnabled] = useState(false)
  const [location, setLocation] = useState('')
  const [unit, setUnit] = useState('fahrenheit')
  const [place, setPlace] = useState(null)
  const [checking, setChecking] = useState(false)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    fetchSettings()
      .then((s) => {
        setEnabled(!!s.weather_enabled)
        setLocation(s.weather_location || '')
        setUnit(s.weather_unit || 'fahrenheit')
        setPlace(s.weather_place || null)
        setLoaded(true)
      })
      .catch((e) => { console.warn('[lumina:Settings] weather settings load failed:', e); setLoaded(true) })
  }, [])

  function toggle(next) {
    setEnabled(next)
    saveSettings({ weather_enabled: next }).then(() => window.dispatchEvent(new Event('lumina-settings-changed'))).catch((e) => console.warn('[lumina:Settings] weather toggle save failed:', e))
  }

  function saveLocation() {
    const loc = location.trim()
    if (!loc) return
    setChecking(true)
    // The backend geocodes ONCE on save and stores the resolved place.
    saveSettings({ weather_location: loc })
      .then((s) => setPlace(s.weather_place || null))
      .catch((e) => console.warn('[lumina:Settings] weather location save failed:', e))
      .then(() => setChecking(false))
  }

  function pickUnit(u) {
    setUnit(u)
    saveSettings({ weather_unit: u }).catch((e) => console.warn('[lumina:Settings] weather unit save failed:', e))
  }

  if (!loaded) return null

  return (
    <section className="setting-block">
      <div className="setting-row">
        <div className="setting-text">
          <h2 className="setting-name">Weather</h2>
          <p className="setting-desc">
            To fetch weather, your AI reaches the internet. It makes one small request to
            a public weather service (Open-Meteo), nothing more. Everything else
            stays on your machine. Off until you say so.
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Weather">
          <button className={`seg ${!enabled ? 'seg-on' : ''}`} onClick={() => toggle(false)}>Off</button>
          <button className={`seg ${enabled ? 'seg-on' : ''}`} onClick={() => toggle(true)}>On</button>
        </div>
      </div>

      {enabled && (
        <div className="weather-config">
          <div className="weather-loc-row">
            <input
              name="weather-location"
              className="weather-loc-input"
              type="text"
              value={location}
              placeholder="Your town, like Seattle, WA"
              onChange={(e) => setLocation(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') saveLocation() }}
            />
            <button className="weather-loc-save" onClick={saveLocation} disabled={!location.trim() || checking}>
              {checking ? 'Finding…' : 'Set location'}
            </button>
            <div className="segmented" role="group" aria-label="Units">
              <button className={`seg ${unit === 'fahrenheit' ? 'seg-on' : ''}`} onClick={() => pickUnit('fahrenheit')}>°F</button>
              <button className={`seg ${unit === 'celsius' ? 'seg-on' : ''}`} onClick={() => pickUnit('celsius')}>°C</button>
            </div>
          </div>
          <p className={`weather-place ${place ? '' : 'is-missing'}`}>
            {place
              ? `Found: ${place.name}${place.admin1 ? ', ' + place.admin1 : ''}${place.country ? ' · ' + place.country : ''}`
              : location
                ? 'No location set yet. Type your town and hit "Set location."'
                : 'Type your town and hit "Set location."'}
          </p>
        </div>
      )}
    </section>
  )
}

/* The news consent block. Same pattern as weather, bigger reach: Lumina
   fetches ONLY the outlets the user picks from the curated menu (feeds.json —
   an editable file, so tinkerers can add any feed they like). The user owns
   the curation; Lumina just offers a starter menu. */
const NEWS_CATEGORIES = [
  { id: 'tech',  label: 'Tech' },
  { id: 'money', label: 'Money' },
  { id: 'us',    label: 'US' },
  { id: 'world', label: 'World' },
]

function NewsSettings() {
  const [enabled, setEnabled] = useState(false)
  const [menu, setMenu] = useState([])
  const [picked, setPicked] = useState([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    Promise.all([
      fetchSettings(),
      fetch('/api/news/menu').then((r) => r.json()),
    ])
      .then(([s, m]) => {
        setEnabled(!!s.news_enabled)
        setPicked(s.news_feeds || [])
        setMenu(m || [])
        setLoaded(true)
      })
      .catch((e) => { console.warn('[lumina:Settings] news settings load failed:', e); setLoaded(true) })
  }, [])

  function toggle(next) {
    setEnabled(next)
    saveSettings({ news_enabled: next }).then(() => window.dispatchEvent(new Event('lumina-settings-changed'))).catch((e) => console.warn('[lumina:Settings] news toggle save failed:', e))
  }

  function togglePick(id) {
    const next = picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id]
    setPicked(next)
    saveSettings({ news_feeds: next }).catch((e) => console.warn('[lumina:Settings] news feeds save failed:', e))
  }

  if (!loaded) return null

  return (
    <section className="setting-block">
      <div className="setting-row">
        <div className="setting-text">
          <h2 className="setting-name">News</h2>
          <p className="setting-desc">
            To fetch headlines, your AI reaches the internet, but only to the outlets
            you pick below, nothing else. You own the list (it lives in feeds.json,
            yours to edit). Off until you say so.
          </p>
        </div>
        <div className="segmented" role="group" aria-label="News">
          <button className={`seg ${!enabled ? 'seg-on' : ''}`} onClick={() => toggle(false)}>Off</button>
          <button className={`seg ${enabled ? 'seg-on' : ''}`} onClick={() => toggle(true)}>On</button>
        </div>
      </div>

      {enabled && (
        <div className="news-menu">
          {NEWS_CATEGORIES.map((cat) => {
            const feeds = menu.filter((f) => f.category === cat.id)
            if (feeds.length === 0) return null
            return (
              <div key={cat.id} className="news-cat">
                <span className="news-cat-label">{cat.label}</span>
                <div className="news-cat-feeds">
                  {feeds.map((f) => (
                    <button
                      key={f.id}
                      className={`news-feed ${picked.includes(f.id) ? 'is-on' : ''}`}
                      onClick={() => togglePick(f.id)}
                    >
                      {f.name}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
          <p className="news-hint">
            {picked.length === 0
              ? 'Pick an outlet or two to get started.'
              : picked.length > 5
                ? `${picked.length} outlets picked. A few is usually plenty; the brief stays calm either way.`
                : `${picked.length} outlet${picked.length === 1 ? '' : 's'} picked.`}
          </p>
        </div>
      )}
    </section>
  )
}

/* The Wikipedia consent block. Same ladder pattern as weather and news, but
   this one is the honesty centerpiece: when it's on, factual questions get
   answered from FETCHED encyclopedia text instead of the model's memory —
   and when nothing solid is found, Lumina says so instead of guessing. A
   small receipt appears under grounded replies either way, so the diligence
   is visible. Off by default; nothing is fetched until the person says yes. */
function WikipediaSettings() {
  const [enabled, setEnabled] = useState(false)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    fetchSettings()
      .then((s) => {
        setEnabled(!!s.wikipedia_enabled)
        setLoaded(true)
      })
      .catch((e) => { console.warn('[lumina:Settings] wikipedia settings load failed:', e); setLoaded(true) })
  }, [])

  function toggle(next) {
    setEnabled(next)
    saveSettings({ wikipedia_enabled: next }).then(() => window.dispatchEvent(new Event('lumina-settings-changed'))).catch((e) => console.warn('[lumina:Settings] wikipedia toggle save failed:', e))
  }

  if (!loaded) return null

  return (
    <section className="setting-block">
      <div className="setting-row">
        <div className="setting-text">
          <h2 className="setting-name">Wikipedia fact-checking</h2>
          <p className="setting-desc">
            When you ask a factual question, your AI can check Wikipedia: one
            small request to the free encyclopedia, only when a question needs
            it. The answer then comes from the real article instead of memory,
            with a small receipt under the reply. If nothing solid turns up,
            your AI will say so rather than guess. Off until you say so.
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Wikipedia">
          <button className={`seg ${!enabled ? 'seg-on' : ''}`} onClick={() => toggle(false)}>Off</button>
          <button className={`seg ${enabled ? 'seg-on' : ''}`} onClick={() => toggle(true)}>On</button>
        </div>
      </div>
    </section>
  )
}

/* The update-check consent block. Ships OFF. When on: one anonymous
   question to a public version file at startup — "is there a newer me?" —
   with nothing about the person attached. The whisper below the toggle is
   the entire update UI: no popups, no nags, and the promise is repeated
   where it matters — she works forever as installed either way. */
function UpdateSettings() {
  const [enabled, setEnabled] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [update, setUpdate] = useState(null)

  function readWhisper() {
    fetch('/api/update')
      .then((r) => r.json())
      .then(setUpdate)
      .catch(() => setUpdate(null))
  }

  useEffect(() => {
    fetchSettings()
      .then((s) => {
        setEnabled(!!s.update_check_enabled)
        setLoaded(true)
        if (s.update_check_enabled) readWhisper()
      })
      .catch((e) => { console.warn('[lumina:Settings] update settings load failed:', e); setLoaded(true) })
  }, [])

  function toggle(next) {
    setEnabled(next)
    saveSettings({ update_check_enabled: next })
      .then(() => {
        window.dispatchEvent(new Event('lumina-settings-changed'))
        // Toggling ON asks right away (the backend kicks a check on save);
        // give the question a moment to come home, then read the answer.
        if (next) setTimeout(readWhisper, 2500)
        else setUpdate(null)
      })
      .catch((e) => console.warn('[lumina:Settings] update toggle save failed:', e))
  }

  if (!loaded) return null

  return (
    <section className="setting-block">
      <div className="setting-row">
        <div className="setting-text">
          <h2 className="setting-name">Ask about updates</h2>
          <p className="setting-desc">
            When Lumina starts, she can ask one anonymous question — "is
            there a newer me?" — to a small public file on GitHub. Nothing
            about you goes with it, and the answer only ever appears here,
            quietly. She works forever as installed either way. Off until
            you say so.
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Update check">
          <button className={`seg ${!enabled ? 'seg-on' : ''}`} onClick={() => toggle(false)}>Off</button>
          <button className={`seg ${enabled ? 'seg-on' : ''}`} onClick={() => toggle(true)}>On</button>
        </div>
      </div>
      {enabled && update && update.checked && (
        update.update_available ? (
          <p className="setting-desc">
            A newer Lumina exists (v{update.latest}). Yours works forever as
            installed — if you'd like the new one, it's waiting in your{' '}
            <a href={update.url || 'https://baerdev.gumroad.com/l/lumina'} target="_blank" rel="noreferrer">
              Gumroad library
            </a>. Install it over the top; your conversations, memories, and
            notes stay exactly where they are.
            {update.note ? ` What's new: ${update.note}` : ''}
          </p>
        ) : (
          <p className="setting-desc">You're on the newest Lumina (v{update.current}).</p>
        )
      )}
    </section>
  )
}

/* Her brain — the wizard's shelf, living on in Settings (the wizard visits
   these pieces first; nothing is wizard-exclusive). Switching to an installed
   brain takes effect on her NEXT REPLY — the backend reads the choice per
   call. An uninstalled brain downloads first behind a deliberate confirm:
   nobody pulls 5 GB by mis-tap. The shelf is the menu; power users can point
   settings.json at any Ollama tag by hand and own the consequences. */
function BrainSettings({ model, setModel }) {
  const [wstate, setWstate] = useState(null)
  const [confirming, setConfirming] = useState(null)   // card id awaiting the download nod
  const [pulling, setPulling] = useState(null)         // /api/wizard/pull payload
  const [pendingSwitch, setPendingSwitch] = useState(null)
  const [switched, setSwitched] = useState(false)
  const [extraPick, setExtraPick] = useState('')

  useEffect(() => {
    fetch('/api/wizard/state')
      .then((r) => r.json())
      .then(setWstate)
      .catch((e) => console.warn('[lumina:Settings] brain shelf failed:', e))
    // Resume-aware: a download started earlier lives in the backend, not the
    // browser — coming back here picks the narration up where it truly is.
    fetch('/api/wizard/pull')
      .then((r) => r.json())
      .then((s) => {
        if (s.status === 'pulling') { setPulling(s); setPendingSwitch(s.brain) }
      })
      .catch(() => {})
  }, [])

  const isPulling = pulling?.status === 'pulling'
  useEffect(() => {
    if (!isPulling) return
    const t = setInterval(() => {
      fetch('/api/wizard/pull')
        .then((r) => r.json())
        .then((s) => {
          setPulling(s)
          if (s.status === 'done' && pendingSwitch) {
            setModel(pendingSwitch)
            setPendingSwitch(null)
            setSwitched(true)
          }
        })
        .catch(() => {})
    }, 1500)
    return () => clearInterval(t)
  }, [isPulling, pendingSwitch, setModel])

  if (!wstate || !wstate.shelf) return null
  const installed = new Set((wstate.ollama?.models || []).map((m) => m.name))
  const hw = wstate.hardware || {}
  // Models the person pulled themselves — recognized, offered, but not
  // vouched for (no fit verdicts off the shelf). The embed filter is a
  // heuristic: embedding models answer no chats.
  const shelfIds = new Set(wstate.shelf.map((c) => c.id))
  const extras = (wstate.ollama?.models || []).filter(
    (m) => !shelfIds.has(m.name) && !m.name.toLowerCase().includes('embed')
  )

  function choose(card) {
    const blocked = card.fit === 'too_big' || card.disk_ok === false
    if (blocked || card.id === model || isPulling) return
    setSwitched(false)
    if (installed.has(card.id)) {
      setModel(card.id)
      setSwitched(true)
      setConfirming(null)
      return
    }
    setConfirming(card.id)
  }

  function confirmDownload(card) {
    setConfirming(null)
    setPendingSwitch(card.id)
    fetch('/api/wizard/pull', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brain: card.id }),
    })
      .then((r) => r.json())
      .then(setPulling)
      .catch((e) => console.warn('[lumina:Settings] brain download failed to start:', e))
  }

  const pct =
    pulling && pulling.total_gb > 0
      ? Math.min(100, Math.round((pulling.completed_gb / pulling.total_gb) * 100))
      : 0

  return (
    <section className="setting-block">
      <div className="setting-row">
        <div className="setting-text">
          <h2 className="setting-name">Her brain</h2>
          <p className="setting-desc">
            The model doing her thinking. Bigger brains are smarter and need a
            stronger computer — a switch takes effect on her very next reply.
          </p>
        </div>
      </div>
      <details className="brain-details">
        <summary className="brain-summary">
          Current: {wstate.shelf.find((c) => c.id === model)?.label || model} — tap to change
        </summary>
        {hw.ram_gb ? (
          <p className="weather-place">
            Memory: {hw.ram_gb} GB · Disk free: {hw.free_disk_gb} GB
            {hw.vram_gb ? ` · Graphics card: ${hw.vram_gb} GB` : ''}
          </p>
        ) : null}
        <div className="brain-list">
        {wstate.shelf.map((card) => {
          const blocked = card.fit === 'too_big' || card.disk_ok === false
          const current = card.id === model
          return (
            <div key={card.id} className={`brain-card ${current ? 'is-current' : ''} ${blocked ? 'is-blocked' : ''}`}>
              <button className="brain-pick" onClick={() => choose(card)} disabled={blocked}>
                <span className="brain-label">{card.label}{current ? ' — current' : ''}</span>
                <span className="brain-id">{card.id} · {card.download_gb} GB</span>
                <span className="brain-blurb">{card.blurb}</span>
                {installed.has(card.id) && !current && !blocked && (
                  <span className="brain-note is-good">✓ on this computer — switches instantly</span>
                )}
                {card.fit === 'tight' && !blocked && (
                  <span className="brain-note is-tight">Fits, but it's a tight squeeze — thinking will be slower</span>
                )}
                {card.gpu_fit === 'full' && !blocked && (
                  <span className="brain-note is-good">Runs fully on your graphics card — quick</span>
                )}
                {card.gpu_fit === 'partial' && !blocked && (
                  <span className="brain-note is-muted">Won't fit fully on your graphics card — she'll think more slowly</span>
                )}
                {card.fit === 'too_big' && (
                  <span className="brain-note is-muted">Needs ~{card.min_ram_gb} GB memory; this computer has {card.ram_gb}</span>
                )}
                {card.fit !== 'too_big' && card.disk_ok === false && (
                  <span className="brain-note is-muted">Needs {card.disk_needed_gb} GB free; you have {card.disk_free_gb}</span>
                )}
              </button>
              {confirming === card.id && (
                <div className="brain-confirm">
                  <span className="brain-confirm-q">One-time ~{card.download_gb} GB download.</span>
                  <button className="weather-loc-save" onClick={() => confirmDownload(card)}>
                    Download &amp; switch
                  </button>
                  <button className="notes-migrate-leave" onClick={() => setConfirming(null)}>
                    Never mind
                  </button>
                </div>
              )}
            </div>
          )
        })}
        </div>
        {extras.length > 0 && (
          <div className="brain-extra">
            <select
              className="brain-extra-select"
              value={extraPick}
              onChange={(e) => setExtraPick(e.target.value)}
            >
              <option value="">Also on this computer…</option>
              {extras.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name} · {m.size_gb} GB
                </option>
              ))}
            </select>
            <button
              className="weather-loc-save"
              disabled={!extraPick || extraPick === model || isPulling}
              onClick={() => { setModel(extraPick); setSwitched(true); setExtraPick('') }}
            >
              Switch
            </button>
            <p className="brain-extra-hint">
              Models you pulled yourself — I can't vouch for the fit, but they're yours.
            </p>
          </div>
        )}
      </details>
      {isPulling && (
        <p className="weather-place">
          Downloading — {pct}% · {pulling.detail}. She'll switch the moment it lands.
        </p>
      )}
      {pulling?.status === 'error' && (
        <p className="voice-error">The download hit a snag: {pulling.error}</p>
      )}
      {switched && !isPulling && (
        <p className="weather-place">Switched — she's thinking with {model} from her next reply.</p>
      )}
    </section>
  )
}

/* The voice shelf. Six curated Kokoro presets (two accents, both registers —
   taste over inventory, same muscle as the personality presets), each with a
   hear-a-sample button. Fully local: no network after the one-time model
   download, so under the ladder doctrine there's no consent toggle — voice
   lives on the private side of the boundary, like the LLM itself. */
function VoiceSettings() {
  const [voices, setVoices] = useState([])
  const [sampleText, setSampleText] = useState('')
  const [preset, setPreset] = useState('af_heart')
  const [playing, setPlaying] = useState(null)   // voice id being sampled, or `loading:<id>`
  const [voiceError, setVoiceError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [vocabResult, setVocabResult] = useState(null)  // relearn report, or { error }
  const [loaded, setLoaded] = useState(false)
  const [voiceReady, setVoiceReady] = useState(null)  // null = still asking
  const [vfetch, setVfetch] = useState(null)          // /api/wizard/voice payload
  const audioRef = useRef(null)

  useEffect(() => {
    Promise.all([
      fetch('/api/voice/menu').then((r) => r.json()),
      fetchSettings(),
    ])
      .then(([menu, s]) => {
        setVoices(menu.voices || [])
        setSampleText(menu.sample_text || '')
        setPreset(s.voice_preset || 'af_heart')
        setLoaded(true)
      })
      .catch((e) => { console.warn('[lumina:Settings] voice menu load failed:', e); setLoaded(true) })
    return () => { if (audioRef.current) audioRef.current.pause() }
  }, [])

  /* Wizard-decliner honesty: her voice may not be on this computer yet, and
     the first sample would otherwise trigger a silent ~830MB download. Ask
     first, announce, let them choose — the wizard's own courtesy, at home. */
  useEffect(() => {
    fetch('/api/wizard/voice')
      .then((r) => r.json())
      .then((s) => { setVfetch(s); setVoiceReady(Boolean(s.ready || s.status === 'done')) })
      .catch(() => setVoiceReady(true))  // can't ask -> don't block; /api/speak stays honest
  }, [])

  const vfetching = vfetch?.status === 'fetching'
  useEffect(() => {
    if (!vfetching) return
    const t = setInterval(() => {
      fetch('/api/wizard/voice')
        .then((r) => r.json())
        .then((s) => {
          setVfetch(s)
          if (s.status === 'done' || s.ready) setVoiceReady(true)
        })
        .catch(() => {})
    }, 2000)
    return () => clearInterval(t)
  }, [vfetching])

  function pick(id) {
    setPreset(id)
    saveSettings({ voice_preset: id }).catch((e) => console.warn('[lumina:Settings] voice save failed:', e))
  }

  async function sample(id) {
    if (voiceReady === false) return  // the announce owns this moment
    if (audioRef.current) { audioRef.current.pause(); audioRef.current = null }
    if (playing === id) { setPlaying(null); return }
    setPlaying('loading:' + id)
    try {
      const res = await fetch('/api/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: sampleText, voice: id }),
      })
      if (!res.ok) throw new Error((await res.json()).detail || 'voice unavailable')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      audioRef.current = audio
      audio.onended = () => { setPlaying(null); URL.revokeObjectURL(url) }
      setPlaying(id)
      audio.play()
    } catch (e) {
      console.warn('[lumina:Settings] sample failed:', e)
      setPlaying(null)
      // Relay the backend's diagnosis — it now distinguishes "not installed"
      // from "installed but stumbled"; overriding it here would re-create
      // the wrong-prescription bug we just fixed server-side.
      setVoiceError(String(e && e.message ? e.message : e))
      setTimeout(() => setVoiceError(null), 10000)
    }
  }

  /* The granny path for teaching files and word packs: drop the file in,
     tap refresh, the words are known. Lands on POST /api/voice/relearn.
     (Additions and changes apply live; deletions need a restart — the
     backend's docstring owns that story.) */
  async function refreshVocabulary() {
    setRefreshing(true)
    setVocabResult(null)
    try {
      const res = await fetch('/api/voice/relearn', { method: 'POST' })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      setVocabResult(await res.json())
    } catch (e) {
      console.warn('[lumina:Settings] vocabulary refresh failed:', e)
      setVocabResult({ error: "Couldn't refresh — is the backend running?" })
    } finally {
      setRefreshing(false)
    }
  }

  function vocabSummary(r) {
    const n = r.learned
    let line = `Learned ${n} word${n === 1 ? '' : 's'}`
    // Per-file breakdown only when there's more than one source — the
    // receipt that proves a freshly installed pack actually loaded.
    const parts = (r.files || [])
      .filter((f) => f.learned > 0)
      .map((f) => `${f.learned} from ${f.file}`)
    if (parts.length > 1) line += ` (${parts.join(', ')})`
    return line + '.'
  }

  if (!loaded || voices.length === 0) return null

  return (
    <section className="setting-block">
      <div className="setting-row">
        <div className="setting-text">
          <h2 className="setting-name">Voice</h2>
          <p className="setting-desc">
            Your AI can read its replies and your morning brief aloud, all on
            this computer. Pick the voice that sounds right; the ▶ plays a
            short sample.
          </p>
        </div>
      </div>
      {voiceError && <p className="voice-error">{voiceError}</p>}
      {voiceReady === false && (
        <div className="voice-announce">
          {vfetching ? (
            <p className="weather-place">
              Fetching {vfetch?.phase || ''}… Downloaded once, hers for good — and fully offline from then on.
            </p>
          ) : vfetch?.status === 'error' ? (
            <p className="voice-error">The download hit a snag: {vfetch.error}</p>
          ) : (
            <p className="setting-desc">
              Her voice and ears aren't on this computer yet — a one-time ~830MB
              download, then fully offline forever.
            </p>
          )}
          {!vfetching && (
            <button
              className="weather-loc-save"
              onClick={() =>
                fetch('/api/wizard/voice', { method: 'POST' })
                  .then((r) => r.json())
                  .then(setVfetch)
                  .catch(() => {})
              }
            >
              {vfetch?.status === 'error' ? 'Try again' : 'Fetch her voice (~830MB)'}
            </button>
          )}
        </div>
      )}
      <div className="voice-grid">
        {voices.map((v) => (
          <div key={v.id} className={`voice-card ${preset === v.id ? 'voice-on' : ''}`}>
            <button className="voice-pick" onClick={() => pick(v.id)}>
              <span className="voice-label">{v.label}</span>
              <span className="voice-blurb">{v.blurb}</span>
            </button>
            <button
              className="voice-sample"
              onClick={() => sample(v.id)}
              disabled={voiceReady === false}
              aria-label={`Hear a sample of ${v.label}`}
            >
              {playing === 'loading:' + v.id ? '…' : playing === v.id ? '■' : '▶'}
            </button>
          </div>
        ))}
      </div>
      <div className="setting-row">
        <div className="setting-text">
          <h2 className="setting-name">Refresh her vocabulary</h2>
          <p className="setting-desc">
            You can teach her words she doesn't know. Word packs drop into the{' '}
            <code>pronunciations</code> folder inside YourAI, and your own words
            go in <code>pronunciations.json</code> right beside it. After adding
            either, tap Refresh — she learns them right away, no restart needed.
          </p>
        </div>
        <button className="weather-loc-save" onClick={refreshVocabulary} disabled={refreshing}>
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      {vocabResult && vocabResult.error && <p className="voice-error">{vocabResult.error}</p>}
      {vocabResult && !vocabResult.error && (
        <>
          <p className="weather-place">
            {vocabResult.pipelines === 0 ? vocabResult.note : vocabSummary(vocabResult)}
          </p>
          {(vocabResult.problems || []).length > 0 && (
            <details className="vocab-problems">
              <summary>Some words didn't take — here's why</summary>
              <ul>
                {vocabResult.problems.map((prob, i) => (
                  <li key={i}>{prob}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  )
}

/* Where notes live. Plain Markdown in a folder — which is exactly what an
   Obsidian vault is. Point this at a folder INSIDE a vault (e.g.
   D:/MyVault/Lumina) and Lumina's notes join the vault: synced, linkable,
   in the graph. Lumina only ever touches that one folder. */
function NotesSettings() {
  const [dir, setDir] = useState('')
  const [savedDir, setSavedDir] = useState('')
  const [migrateOffer, setMigrateOffer] = useState(null)   // { fromDir, count }
  const [migrateResult, setMigrateResult] = useState(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    fetchSettings()
      .then((s) => { setDir(s.notes_dir || ''); setSavedDir(s.notes_dir || ''); setLoaded(true) })
      .catch((e) => { console.warn('[lumina:Settings] notes settings load failed:', e); setLoaded(true) })
  }, [])

  function saveDir() {
    const next = dir.trim()
    const prev = savedDir   // the old home, captured before it's forgotten
    saveSettings({ notes_dir: next })
      .then(() => {
        setSavedDir(next)
        setMigrateOffer(null)
        setMigrateResult(null)
        if (prev === next) return
        // The migration offer: if notes remain in the old home, offer to
        // bring them along — the setting changes where Lumina LOOKS, not
        // where files live, and stranded notes are a silent surprise.
        fetch('/api/notes/migrate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from_dir: prev, dry_run: true }),
        })
          .then((r) => {
            if (!r.ok) throw new Error('migrate check HTTP ' + r.status)
            return r.json()
          })
          .then((res) => {
            console.log('[lumina:Settings] migrate check:', prev || '(default)', '→', res)
            if (res && res.count > 0) setMigrateOffer({ fromDir: prev, count: res.count })
          })
          .catch((e) => console.warn('[lumina:Settings] migrate check failed:', e))
      })
      .catch((e) => console.warn('[lumina:Settings] notes dir save failed:', e))
  }

  function doMigrate() {
    const offer = migrateOffer
    if (!offer) return
    setMigrateOffer(null)
    fetch('/api/notes/migrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from_dir: offer.fromDir }),
    })
      .then((r) => r.json())
      .then((res) => {
        const n = (res && res.moved) || 0
        setMigrateResult(`Moved ${n} note${n === 1 ? '' : 's'} to the new home.`)
      })
      .catch((e) => console.warn('[lumina:Settings] migration failed:', e))
  }

  if (!loaded) return null

  return (
    <section className="setting-block">
      <div className="setting-row">
        <div className="setting-text">
          <h2 className="setting-name">Where your notes live</h2>
          <p className="setting-desc">
            Notes are plain Markdown files in a folder. Leave this empty for
            the usual spot. Or point it at a folder inside your Obsidian
            vault (like <code>MyVault\Lumina</code>) and your Lumina notes
            join the vault: on your phone, in your graph, linkable like any
            other note. Your AI only ever reads and writes that one folder,
            and it's created for you if it doesn't exist yet. One editor per
            note at a time is the honest rule: last save wins.
          </p>
        </div>
      </div>
      <div className="notes-dir-row">
        <input
          name="notes-directory"
          className="weather-loc-input"
          type="text"
          value={dir}
          placeholder="Empty = the usual spot"
          onChange={(e) => setDir(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') saveDir() }}
        />
        <button className="weather-loc-save" onClick={saveDir} disabled={dir.trim() === savedDir}>
          Set folder
        </button>
      </div>
      <p className={`weather-place ${savedDir ? '' : 'is-missing'}`}>
        {savedDir ? `Notes live in: ${savedDir}` : 'Using the usual spot (the YourAI folder on this computer)'}
      </p>
      {migrateOffer && (
        <div className="notes-migrate">
          <span className="notes-migrate-q">
            {migrateOffer.count} note{migrateOffer.count === 1 ? ' is' : 's are'} still in the old
            spot. Bring {migrateOffer.count === 1 ? 'it' : 'them'} along?
          </span>
          <button className="weather-loc-save" onClick={doMigrate}>Move {migrateOffer.count === 1 ? 'it' : 'them'}</button>
          <button className="notes-migrate-leave" onClick={() => setMigrateOffer(null)}>Leave {migrateOffer.count === 1 ? 'it' : 'them'}</button>
        </div>
      )}
      {migrateResult && <p className="weather-place">{migrateResult}</p>}
    </section>
  )
}

/* Under the hood: the glass-box applied to itself. Nothing in this panel
   is hardcoded. The model name comes from the backend (whatever it is
   ACTUALLY running), and the internet inventory is computed live from the
   same consent toggles above: flip one, and this panel updates in front of
   you. A trust panel should be a receipt, not a slogan. */
function UnderTheHood() {
  const [about, setAbout] = useState(null)
  const [conns, setConns] = useState(null)

  function load() {
    fetch('/api/about')
      .then((r) => r.json())
      .then(setAbout)
      .catch(() => setAbout({ model: null }))
    fetchSettings()
      .then((s) => setConns({
        weather: !!s.weather_enabled,
        news: !!s.news_enabled,
        wikipedia: !!s.wikipedia_enabled,
        updates: !!s.update_check_enabled,
      }))
      .catch(() => setConns(null))
  }

  useEffect(() => {
    load()
    // The consent toggles above announce their saves; the receipt reacts.
    window.addEventListener('lumina-settings-changed', load)
    return () => window.removeEventListener('lumina-settings-changed', load)
  }, [])

  const active = conns
    ? [
        conns.weather && 'Weather (your town, to a free weather service)',
        conns.news && 'News (headlines from the outlets you picked)',
        conns.wikipedia && 'Wikipedia (the topic of a question, when one needs checking)',
        conns.updates && 'Update check (one anonymous version question to GitHub, at startup)',
      ].filter(Boolean)
    : []

  return (
    <section className="setting-block">
      <h2 className="glass-title">Under the hood</h2>
      <p className="setting-desc glass-intro">
        Built local-first: the AI, your words, and your memories live on this
        machine. Anything that touches the internet is switched on by you,
        above, by name.
      </p>
      <dl className="glass-grid">
        <dt>This Lumina</dt>
        <dd>{about === null ? '\u2026' : about.version ? `v${about.version}` : '\u2014'}</dd>
        <dt>The AI</dt>
        <dd>{about === null ? '\u2026' : about.model ? `${about.model}, running on this computer` : "Can't reach the backend right now"}</dd>
        <dt>Your words</dt>
        <dd>Conversations, memories, and notes stay on this device.</dd>
        <dt>Your data lives in</dt>
        <dd>The <code>YourAI</code> folder on this computer</dd>
        <dt>If you uninstall</dt>
        <dd>Lumina leaves; your conversations, memories, and notes stay right
        where they are — removing her never removes you. Want them gone too?
        Delete the <code>YourAI</code> folder yourself.</dd>
        <dt>Internet use right now</dt>
        <dd>
          {conns === null
            ? '\u2026'
            : active.length === 0
              ? 'None. Everything stays home.'
              : `Only what you switched on: ${active.join(' \u00b7 ')}. Turn any of these off above and the requests stop. None of them ever carries more than a place name, a feed address, or a short topic — never your conversations, memories, or notes.`}
        </dd>
      </dl>
    </section>
  )
}

export default SettingsRoom
