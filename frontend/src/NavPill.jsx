import { useState, useRef, useEffect } from 'react'
import { ROOMS } from './rooms'
import './NavPill.css'

/* The nav pill (scope-doc locked): top-right, collapsed at rest showing just
   the current room (colored dot + label + chevron). Click expands DOWNWARD
   into the full room list. No icons — colored dots do the wayfinding; the
   active room's dot glows. */
function NavPill({ room, setRoom }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  const current = ROOMS.find((r) => r.id === room)

  // Close the dropdown when you click anywhere outside the pill.
  useEffect(() => {
    function onClickOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [])

  function pick(id) {
    setRoom(id)
    setOpen(false)
  }

  return (
    <div className="navpill" ref={ref}>
      <button
        className="navpill-current"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="true"
        aria-expanded={open}
      >
        <span
          className="dot dot-glow"
          style={{ '--dot-color': current.dot }}
          aria-hidden="true"
        />
        <span className="navpill-label">{current.label}</span>
        <svg
          className={`chev ${open ? 'chev-up' : ''}`}
          width="11"
          height="11"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M3 4.5L6 7.5L9 4.5"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <ul className="navpill-menu" role="menu">
          {ROOMS.map((r) => (
            <li key={r.id} role="none">
              <button
                role="menuitem"
                className={`navpill-item ${r.id === room ? 'is-active' : ''}`}
                onClick={() => pick(r.id)}
              >
                <span
                  className={`dot ${r.id === room ? 'dot-glow' : ''}`}
                  style={{ '--dot-color': r.dot }}
                  aria-hidden="true"
                />
                <span>{r.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default NavPill
