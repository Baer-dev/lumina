import { useState, useEffect, useRef } from 'react'
import './InfoTip.css'

/* A small line-icon "ⓘ" that toggles a popover explainer on click. Closes on
   click-away, scroll, or the ×. Reusable everywhere we want to teach a concept
   without cluttering the UI — pass the explainer content as children.

   Positioning is FIXED, computed from the icon's live position when opened —
   so the popover escapes any scroll container (field finding 7/5: the
   Library's 280px sidebar clipped a 320px popover; absolute positioning can
   never win inside overflow:auto). It clamps to the viewport horizontally and
   flips below the icon when there's no headroom above.

   Usage:
     <InfoTip label="About the conversation window">
       <p>Some explanation…</p>
     </InfoTip>

   Optional props:
     align — "right" (default) or "left": which edge PREFERS to hug the icon
     (still honored, within the viewport clamp). */
function InfoTip({ children, label = 'More info', align = 'right' }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)   // { left, top, width, below }
  const ref = useRef(null)

  function toggle() {
    if (!open && ref.current) {
      const r = ref.current.getBoundingClientRect()
      const margin = 12
      const width = Math.min(320, window.innerWidth - margin * 2)
      let left = align === 'left' ? r.left : r.right - width
      left = Math.max(margin, Math.min(left, window.innerWidth - width - margin))
      // Prefer opening above; flip below when the icon sits near the top.
      const below = r.top < 300
      const top = below ? r.bottom + 8 : r.top - 8
      setPos({ left, top, width, below })
    }
    setOpen((o) => !o)
  }

  useEffect(() => {
    if (!open) return
    function onDocClick(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    // A fixed popover doesn't follow its icon through a scroll — close instead
    // of drifting apart.
    function onScroll() { setOpen(false) }
    document.addEventListener('mousedown', onDocClick)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  return (
    <span className="infotip" ref={ref}>
      <button
        className="infotip-btn"
        onClick={toggle}
        aria-label={label}
        type="button"
      >
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.3" />
          <line x1="8" y1="7" x2="8" y2="11.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          <circle cx="8" cy="4.6" r="0.9" fill="currentColor" />
        </svg>
      </button>
      {open && pos && (
        <div
          className="infotip-pop"
          style={{
            left: pos.left,
            top: pos.top,
            width: pos.width,
            transform: pos.below ? 'none' : 'translateY(-100%)',
          }}
        >
          <button
            className="infotip-close"
            onClick={() => setOpen(false)}
            type="button"
          >
            ×
          </button>
          {children}
        </div>
      )}
    </span>
  )
}

export default InfoTip
