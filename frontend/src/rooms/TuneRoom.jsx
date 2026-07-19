import { useState, useEffect } from 'react'
import { fetchPersonalities, getLastContext, fetchSettings, saveSettings } from '../settingsApi'
import InfoTip from '../InfoTip'
import './TuneRoom.css'

/* The Tune room — shape how your AI thinks and feels. Two real knobs:
   creativity (→ the model's temperature) and personality (→ its system prompt).
   Both persist to settings.json via App's wrappers and take effect on the very
   next message. */
function TuneRoom({ creativity, setCreativity, personality, setPersonality, contextMessages, setContextMessages, customPersonality, setCustomPersonality, recallThreshold, setRecallThreshold, extractionStyle, setExtractionStyle }) {
  const [personalities, setPersonalities] = useState([])
  const [ctx, setCtx] = useState(null)
  const [ctxLoading, setCtxLoading] = useState(false)
  const [showRaw, setShowRaw] = useState(false)

  // Load the available personality presets from the backend.
  useEffect(() => {
    fetchPersonalities()
      .then(setPersonalities)
      .catch((e) => { console.warn('[lumina:Tune] personalities load failed:', e); setPersonalities([]) })
  }, [])

  // Pull the most recent turn's assembled context (glass-box for her thinking).
  function loadContext() {
    setCtxLoading(true)
    getLastContext()
      .then((data) => setCtx(data && !data.empty ? data : null))
      .catch((e) => { console.warn('[lumina:Tune] context load failed:', e); setCtx(null) })
      .finally(() => setCtxLoading(false))
  }

  // Fetch it when the room opens, so there's something there to see.
  useEffect(() => { loadContext() }, [])

  // Project the token budget for the CURRENT slider value, using the last real
  // turn as the basis: the system prompt is a fixed cost, and we estimate the
  // conversation cost from the average size of the messages that were sent. So
  // dragging the slider shows a grounded projection (confirmed on next send).
  let budget = null
  if (ctx && ctx.tokens) {
    const window = ctx.context_window || 8192
    const sysTokens = ctx.tokens.system_prompt || 0
    const sentCount = ctx.recent_message_count || 0
    const convTokens = ctx.tokens.conversation || 0
    // Average tokens per message from the last turn (fallback to a sane guess).
    const perMsg = sentCount > 0 ? convTokens / sentCount : 50
    const projectedConv = Math.round(perMsg * contextMessages)
    const projected = sysTokens + projectedConv
    const over = projected > window
    budget = {
      window,
      projected,
      free: Math.max(0, window - projected),
      pct: (projected / window) * 100,
      over,
    }
  }

  // A little human-readable label for where the creativity slider sits.
  function creativityLabel(v) {
    if (v <= 0.3) return 'Focused'
    if (v <= 0.6) return 'Balanced'
    if (v <= 0.8) return 'Creative'
    return 'Wild'
  }

  return (
    <div className="tune">
      <h1 className="tune-title">Tune</h1>
      <p className="tune-intro">
        Shape how your AI thinks and feels. Changes take effect on your next
        message.
      </p>

      {/* --- Creativity ------------------------------------------------- */}
      <section className="tune-block">
        <div className="tune-head">
          <h2 className="tune-name">Creativity</h2>
          <span className="tune-value">{creativityLabel(creativity)}</span>
        </div>
        <p className="tune-desc">
          Lower stays focused and predictable. Higher wanders and invents.
        </p>
        <input name="creativity" aria-label="Creativity"
          className="slider"
          type="range"
          min="0"
          max="1"
          step="0.1"
          value={creativity}
          onChange={(e) => setCreativity(parseFloat(e.target.value))}
        />
        <div className="slider-ends">
          <span>Focused</span>
          <span>Wild</span>
        </div>
      </section>

      {/* --- Personality ------------------------------------------------ */}
      <section className="tune-block">
        <h2 className="tune-name">Personality</h2>
        <p className="tune-desc">How your AI carries itself in conversation.</p>
        <div className="persona-grid">
          {personalities.map((p) => (
            <button
              key={p.id}
              className={`persona ${p.id === personality ? 'persona-on' : ''}`}
              onClick={() => setPersonality(p.id)}
            >
              <span className="persona-label">{p.label}</span>
              <span className="persona-blurb">{p.blurb}</span>
            </button>
          ))}
          <button
            className={`persona ${personality === 'custom' ? 'persona-on' : ''}`}
            onClick={() => setPersonality('custom')}
          >
            <span className="persona-label">Custom</span>
            <span className="persona-blurb">Describe your own voice.</span>
          </button>
        </div>

        {personality === 'custom' && (
          <div className="persona-custom">
            <textarea name="custom-personality"
              className="persona-custom-input"
              value={customPersonality}
              placeholder="Describe how you'd like your AI to be: its tone, its quirks, how it talks to you. For example: &quot;Warm and a little witty, like a sharp friend who's always in your corner. Keeps things concise but never cold.&quot;"
              onChange={(e) => setCustomPersonality(e.target.value)}
              rows={5}
            />
            <p className="persona-custom-hint">
              This becomes your AI's voice. It still follows its core principles:
              you're shaping the style, not the substance.
            </p>
          </div>
        )}
      </section>

      {/* Conversation window — how many recent messages get sent to the model.
          A control for the short-term window (long-term memory is separate). */}
      <section className="tune-block">
        <div className="tune-head">
          <h2 className="tune-name">Conversation window</h2>
          <div className="cw-head-right">
            {contextMessages !== 16 && (
              <button className="cw-default" onClick={() => setContextMessages(16)}>
                Reset
              </button>
            )}
            <span className="tune-value">{contextMessages} messages</span>
          </div>
        </div>
        <p className="tune-desc">
          How many recent messages your AI keeps in mind during a chat. This is
          the live conversation — separate from long-term memory.
        </p>
        <input name="context-window" aria-label="Conversation window size"
          className="slider"
          type="range"
          min="2"
          max="200"
          step="1"
          value={contextMessages}
          onChange={(e) => setContextMessages(Number(e.target.value))}
        />

        {/* Budget readout — projects token use for the current setting based on
            the last real turn, and warns (color, no icon) when over the window. */}
        {budget && (
          <div className="cw-budget">
            <div className={`cw-bar ${budget.over ? 'is-over' : ''}`}>
              <div
                className="cw-bar-fill"
                style={{ width: `${Math.min(100, budget.pct)}%` }}
              />
            </div>
            <div className="cw-budget-text">
              <span className={budget.over ? 'cw-over-text' : ''}>
                ~{budget.projected.toLocaleString()} / {budget.window.toLocaleString()} tokens
                {budget.over
                  ? ' · over the window'
                  : ` · ${budget.free.toLocaleString()} free`}
              </span>
              <InfoTip label="About the conversation window">
                <div className="infotip-grid">
                  <div>
                    <span className="infotip-h">Turning it up</span>
                    <p>Better continuity on long chats, with fewer "I already told you" moments. But it uses more of the token budget, can slow replies, and past the window limit the oldest messages drop off anyway.</p>
                  </div>
                  <div>
                    <span className="infotip-h">Turning it down</span>
                    <p>Leaner and faster, focused on the immediate exchange. But your AI loses track of earlier parts of the current chat sooner.</p>
                  </div>
                </div>
              </InfoTip>
            </div>
          </div>
        )}
      </section>

      {/* Memory recall strictness — how closely a memory must match the current
          conversation to surface. The viewer's scores are the calibration tool. */}
      <section className="tune-block">
        <div className="tune-head">
          <h2 className="tune-name">Memory recall</h2>
          <div className="cw-head-right">
            {recallThreshold !== 0.40 && (
              <button className="cw-default" onClick={() => setRecallThreshold(0.40)}>
                Reset
              </button>
            )}
            <span className="tune-value">{Number(recallThreshold).toFixed(2)}</span>
            <InfoTip label="About memory recall strictness">
              <div className="infotip-grid">
                <div>
                  <span className="infotip-h">What the number means</span>
                  <p>Every memory gets a match score (0–1) against what you're talking about. Only memories scoring above this bar get recalled. You can see each recalled memory's score below in "What she's thinking with". That is your guide for tuning this.</p>
                </div>
                <div>
                  <span className="infotip-h">Lower (looser)</span>
                  <p>More memories surface, giving richer context, but sometimes loosely-related ones tag along.</p>
                </div>
                <div>
                  <span className="infotip-h">Higher (stricter)</span>
                  <p>Only close matches surface. At the top of the range (0.70) recall is very selective. A memory basically has to be what you're talking about.</p>
                </div>
              </div>
            </InfoTip>
          </div>
        </div>
        <p className="tune-desc">
          How closely a memory must match the conversation before your AI recalls
          it. Watch the scores in the context viewer to find your sweet spot.
        </p>
        <input name="recall-threshold" aria-label="Memory recall threshold"
          className="slider"
          type="range"
          min="0.25"
          max="0.70"
          step="0.01"
          value={recallThreshold}
          onChange={(e) => setRecallThreshold(Number(e.target.value))}
        />
        <div className="slider-ends">
          <span>More memories</span>
          <span>Only close matches</span>
        </div>
      </section>

      {/* Note-taking style — how bold the automatic memory extraction is. */}
      <section className="tune-block">
        <div className="tune-head">
          <h2 className="tune-name">How she takes notes</h2>
          <InfoTip label="About note-taking style">
            <div className="infotip-grid">
              <div>
                <span className="infotip-h">Scribe</span>
                <p>Writes down only what you actually say. "I'm going hiking Saturday" gets noted; hints and vibes don't. Fewer notes, near-zero wrong ones.</p>
              </div>
              <div>
                <span className="infotip-h">Companion</span>
                <p>May also note things you clearly imply, softly worded, like "Seems interested in hiking." Richer memory, but the occasional off-base impression. Every note still shows a receipt and lives in the Memory room, so nothing is hidden and anything can be deleted.</p>
              </div>
            </div>
          </InfoTip>
        </div>
        <p className="tune-desc">
          Whether your AI notes only what you say outright, or may also jot down
          what you clearly imply.
        </p>
        <div className="persona-grid">
          <button
            className={`persona ${extractionStyle === 'scribe' ? 'persona-on' : ''}`}
            onClick={() => setExtractionStyle('scribe')}
          >
            <span className="persona-label">Scribe</span>
            <span className="persona-blurb">Only what you actually say.</span>
          </button>
          <button
            className={`persona ${extractionStyle === 'companion' ? 'persona-on' : ''}`}
            onClick={() => setExtractionStyle('companion')}
          >
            <span className="persona-label">Companion</span>
            <span className="persona-blurb">May note what you clearly imply.</span>
          </button>
        </div>
      </section>

      {/* Memory placement — the lost-in-the-middle control. Sits right above
          the context viewer on purpose: flip a knob, send a message, watch
          the raw view change. */}
      <MemoryPlacementTune />

      {/* Live context viewer — the glass-box applied to her thinking. Shows
          exactly what went into the most recent reply. */}
      <section className="tune-block">
        <div className="tune-head">
          <h2 className="tune-name">What she's thinking with</h2>
          <button className="ctx-refresh" onClick={loadContext} disabled={ctxLoading}>
            {ctxLoading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
        <p className="tune-desc">
          A peek at what your AI actually considered on the last message: her
          personality, what she remembered, and how much she was holding in mind.
        </p>

        {!ctx ? (
          <div className="ctx-empty">
            No turn yet. Say something to your AI, then come back to see what she
            was working with.
          </div>
        ) : (
          <div className="ctx-view">
            <div className="ctx-row">
              <span className="ctx-label">Personality</span>
              <span className="ctx-val">{ctx.personality}</span>
            </div>
            <div className="ctx-row">
              <span className="ctx-label">Creativity</span>
              <span className="ctx-val">{ctx.temperature}</span>
            </div>
            <div className="ctx-row">
              <span className="ctx-label">Recent messages held</span>
              <span className="ctx-val">
                {ctx.recent_message_count}
                {ctx.available_message_count > ctx.recent_message_count &&
                  ` of ${ctx.available_message_count}`}
              </span>
            </div>
            {ctx.recall_threshold != null && (
              <div className="ctx-row">
                <span className="ctx-label">Recall bar</span>
                <span className="ctx-val">{Number(ctx.recall_threshold).toFixed(2)}</span>
              </div>
            )}

            <div className="ctx-mem">
              <div className="ctx-mem-head">
                <span className="ctx-label">
                  Memories in context
                  {ctx.recalled_memories?.length > 0 && (
                    <span className="ctx-mem-counts">
                      {' '}({ctx.pinned_count || 0} pinned · {ctx.relevant_count || 0} relevant)
                    </span>
                  )}
                </span>
                <InfoTip label="About memories in context">
                  <div className="infotip-grid">
                    <div>
                      <span className="infotip-h">Pinned · "always"</span>
                      <p>Memories you've pinned in the Memory room. Your AI keeps these in mind every message, no matter the topic. Good for core facts about you.</p>
                    </div>
                    <div>
                      <span className="infotip-h">Relevant · scored</span>
                      <p>Memories that surfaced because they relate to what you're talking about right now. The number is how closely they matched. Higher is closer.</p>
                    </div>
                  </div>
                </InfoTip>
              </div>

              {/* Pinned cost nudge — pinned memories ride along EVERY turn, so
                  once they eat a meaningful slice of the window, show the cost
                  (color shifts when it's a big share). Illuminate, don't cap. */}
              {ctx.pinned_count > 0 && ctx.pinned_tokens != null && (() => {
                const share = ctx.pinned_tokens / (ctx.context_window || 8192)
                const heavy = share >= 0.25
                return (
                  <p className={`ctx-pin-cost ${heavy ? 'is-heavy' : ''}`}>
                    {ctx.pinned_count} pinned {ctx.pinned_count === 1 ? 'memory costs' : 'memories cost'}
                    {' '}~{ctx.pinned_tokens.toLocaleString()} tokens every message
                    {heavy && ' (a big share of the window)'}
                  </p>
                )
              })()}
              {ctx.recalled_memories?.length > 0 ? (
                <ul className="ctx-mem-list">
                  {ctx.recalled_memories.map((m, i) => (
                    <li key={i} className={`ctx-mem-item ${m.pinned ? 'is-pinned' : ''}`}>
                      <span className="ctx-mem-text">
                        {m.text}
                      </span>
                      {m.pinned ? (
                        <span className="ctx-mem-tag">always</span>
                      ) : (
                        m.score != null && (
                          <span className="ctx-mem-score">{m.score}</span>
                        )
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ctx-mem-none">Nothing surfaced this turn.</p>
              )}
            </div>

            <div className="ctx-tokens">
              <span className="ctx-label">Context used</span>
              <div className="ctx-bar">
                <div
                  className="ctx-bar-fill"
                  style={{
                    width: `${Math.min(100, (ctx.tokens.total / ctx.context_window) * 100)}%`,
                  }}
                />
              </div>
              <span className="ctx-tokens-text">
                ~{ctx.tokens.total} / {ctx.context_window} tokens
                {' '}({ctx.tokens.system_prompt} prompt + {ctx.tokens.conversation} chat)
              </span>
            </div>

            {/* The raw wall — the literal text the model reads. Collapsed by
                default so the summary stays clean; expand to see everything. */}
            <div className="ctx-raw">
              <button
                className="ctx-raw-toggle"
                onClick={() => setShowRaw((s) => !s)}
              >
                {showRaw ? '▾ Hide raw context' : '▸ Show raw context'}
              </button>
              {showRaw && (
                <div className="ctx-raw-body">
                  {ctx.raw_messages?.map((m, i) => (
                    <div key={i} className={`ctx-raw-msg ctx-raw-${m.role}`}>
                      <div className="ctx-raw-role">{m.role}</div>
                      <pre className="ctx-raw-text">{m.content}</pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

/* Memory placement — the "lost in the middle" control. Models attend hardest
   to the start and end of what they read; these knobs decide where the memory
   block sits and which memories get the privileged edges. Self-contained
   (owns its settings fields via fetchSettings/saveSettings, same pattern as
   the Settings room's consent blocks) to keep App's prop-drilling sane. */
function MemoryPlacementTune() {
  const [placement, setPlacement] = useState('top')
  const [order, setOrder] = useState('pinned_first')
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    fetchSettings()
      .then((s) => {
        setPlacement(s.memory_placement || 'top')
        setOrder(s.memory_order || 'pinned_first')
        setLoaded(true)
      })
      .catch((e) => { console.warn('[lumina:Tune] memory placement load failed:', e); setLoaded(true) })
  }, [])

  function pickPlacement(v) {
    setPlacement(v)
    saveSettings({ memory_placement: v }).catch((e) => console.warn('[lumina:Tune] placement save failed:', e))
  }

  function pickOrder(v) {
    setOrder(v)
    saveSettings({ memory_order: v }).catch((e) => console.warn('[lumina:Tune] order save failed:', e))
  }

  if (!loaded) return null

  return (
    <section className="tune-block">
      <div className="tune-head">
        <h2 className="tune-name">Where her memories sit</h2>
        <InfoTip label="About memory placement">
          <p>
            Language models pay the most attention to the <strong>start</strong>{' '}
            and <strong>end</strong> of what they read. Things buried in the
            middle get skimmed. Researchers call it "lost in the middle."
          </p>
          <svg width="210" height="98" viewBox="0 0 210 98" aria-hidden="true" style={{ display: 'block', margin: '10px auto' }}>
            <rect x="8" y="6"  width="96" height="12" rx="3" fill="currentColor" opacity="0.85" />
            <rect x="8" y="24" width="96" height="12" rx="3" fill="currentColor" opacity="0.5" />
            <rect x="8" y="42" width="96" height="12" rx="3" fill="currentColor" opacity="0.2" />
            <rect x="8" y="60" width="96" height="12" rx="3" fill="currentColor" opacity="0.5" />
            <rect x="8" y="78" width="96" height="12" rx="3" fill="currentColor" opacity="0.85" />
            <text x="114" y="16" fontSize="10.5" fill="currentColor" opacity="0.8">read closely</text>
            <text x="114" y="52" fontSize="10.5" fill="currentColor" opacity="0.55">skimmed</text>
            <text x="114" y="88" fontSize="10.5" fill="currentColor" opacity="0.8">read closely</text>
          </svg>
          <p>
            These knobs decide where the memory block sits in her context, and
            which memories get the well-attended edges. Flip one, send a
            message, then open the raw view below. You will see the block move.
          </p>
        </InfoTip>
      </div>
      <p className="tune-desc">
        Models read like tired students: the start and the end stick, the
        middle blurs. Choose where her memories sit, then watch the raw view
        below change.
      </p>
      <div className="persona-grid">
        <button
          className={`persona ${placement === 'top' ? 'persona-on' : ''}`}
          onClick={() => pickPlacement('top')}
        >
          <span className="persona-label">With her instructions</span>
          <span className="persona-blurb">Memories live at the top, alongside who she is.</span>
        </button>
        <button
          className={`persona ${placement === 'end' ? 'persona-on' : ''}`}
          onClick={() => pickPlacement('end')}
        >
          <span className="persona-label">Last thing she reads</span>
          <span className="persona-blurb">Memories arrive after the conversation, right before she replies.</span>
        </button>
      </div>
      <p className="tune-subdesc">And within the block, who gets the privileged edges:</p>
      <div className="persona-grid grid-3">
        <button
          className={`persona ${order === 'pinned_first' ? 'persona-on' : ''}`}
          onClick={() => pickOrder('pinned_first')}
        >
          <span className="persona-label">Pinned first</span>
          <span className="persona-blurb">Your always-know-this list leads.</span>
        </button>
        <button
          className={`persona ${order === 'relevance_first' ? 'persona-on' : ''}`}
          onClick={() => pickOrder('relevance_first')}
        >
          <span className="persona-label">Most relevant first</span>
          <span className="persona-blurb">Best match for this moment leads.</span>
        </button>
        <button
          className={`persona ${order === 'edges' ? 'persona-on' : ''}`}
          onClick={() => pickOrder('edges')}
        >
          <span className="persona-label">Important at the edges</span>
          <span className="persona-blurb">Strongest bookend the block; weakest sit mid-list.</span>
        </button>
      </div>
    </section>
  )
}

export default TuneRoom
