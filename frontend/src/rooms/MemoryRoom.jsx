import { useState, useEffect, useRef, useCallback } from 'react'
import {
  forceSimulation,
  forceManyBody,
  forceCenter,
  forceCollide,
  forceX,
  forceY,
} from 'd3-force'
import {
  listMemory,
  editMemory,
  deleteMemory,
  pinMemory,
  categorizeMemory,
  getConnections,
  searchMemory,
  addMemory,
  getSimilarMemories,
} from '../settingsApi'
import './MemoryRoom.css'

/* The Memory room — a living constellation of what Lumina knows about you.
   Each memory is a glowing node, colored by category. Click a node to open the
   edit panel (edit / re-categorize / pin / delete). Rendered on Canvas with a
   d3-force physics layout so it stays smooth as the constellation grows.

   This is stage 1: the constellation + selection + edit panel. Relevance-glow
   and semantic-zoom clusters come in later stages. */

// The dusty, muted category palette (the graph gets its OWN palette — functional
// color, allowed to use blue/purple here unlike the warm brand skin).
const CATEGORY_COLORS = {
  fact: '#8095A6',       // dusty blue
  person: '#A98BA6',     // dusty purple
  event: '#C99069',      // dusty terracotta
  place: '#9DAB8E',      // dusty sage
  preference: '#C9A961', // dusty ochre
}
const CATEGORY_LIST = ['fact', 'person', 'event', 'place', 'preference']

function MemoryRoom({ focusId, onFocusConsumed }) {
  const canvasRef = useRef(null)
  const wrapRef = useRef(null)
  const simRef = useRef(null)
  const nodesRef = useRef([])
  const connectionsRef = useRef([])
  // Search: which memory ids are "lit" by the current query, and how strongly
  // (id -> score 0-1). Kept in a ref so the canvas draw can read it without
  // re-rendering, plus a state copy to drive the input + re-draw triggers.
  const glowRef = useRef({})
  const [searchQuery, setSearchQuery] = useState('')
  // Add-memory form: whether it's open, the draft text, and chosen category.
  const [adding, setAdding] = useState(false)
  const [addText, setAddText] = useState('')
  const [addCat, setAddCat] = useState('fact')
  // Tidy tool: similar-pair review & merge.
  const [tidying, setTidying] = useState(false)
  const [pairs, setPairs] = useState([])
  const [tidyLoading, setTidyLoading] = useState(false)
  const [mergeIdx, setMergeIdx] = useState(null)     // which pair is being merged
  const [mergeText, setMergeText] = useState('')     // the combined text draft
  const [dismissed, setDismissed] = useState(new Set())  // "keep both" pairs
  const searchTimer = useRef(null)
  const [selected, setSelected] = useState(null)
  // Error voice: a user action that fails must SAY so (granny rule 2). These
  // are the named verbs — add, merge, delete, edit, pin — not background
  // loads (those degrade gracefully and stay console-only).
  const [whisper, setWhisper] = useState(null)
  const [editText, setEditText] = useState('')
  const [loading, setLoading] = useState(true)
  const [empty, setEmpty] = useState(false)
  // Semantic zoom: 'galaxy' shows category clusters, 'stars' shows the nodes of
  // one category. activeCat is which category we've zoomed into.
  const [view, setView] = useState('galaxy')
  const [activeCat, setActiveCat] = useState(null)
  // Meaning map: position stars by SEMANTIC coordinates (PCA over embeddings)
  // instead of category huddles. A different way of seeing the same sky.
  const [meaning, setMeaning] = useState(false)
  const meaningRef = useRef(false)
  const meaningCoordsRef = useRef({})   // id -> {x, y} in 0..1 meaning-space
  const viewRef = useRef('galaxy')      // draw() reads these without re-binding
  const activeCatRef = useRef(null)
  const clustersRef = useRef([])        // computed galaxy clusters (one per category)
  // Pan: canvas translate offset, and drag tracking (to tell a click from a drag).
  const panRef = useRef({ x: 0, y: 0 })
  const dragRef = useRef({ active: false, moved: false, sx: 0, sy: 0, ox: 0, oy: 0 })
  // Zoom (meaning lens only): 1 = the fitted view. Wheel scales toward the
  // cursor; pan stays in SCREEN pixels (translate happens before scale), so
  // the drag math never changes.
  const zoomRef = useRef(1)
  const spinStartRef = useRef(Date.now())  // when the galaxy rotation began
  const rafRef = useRef(null)              // requestAnimationFrame handle
  // device pixel ratio for crisp rendering on high-dpi screens
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1

  // Load memories and build the node objects the simulation will move around.
  const loadNodes = useCallback(() => {
    return listMemory()
      .then((mems) => {
        setEmpty(mems.length === 0)
        const wrap = wrapRef.current
        const w = wrap ? wrap.clientWidth : 800
        const h = wrap ? wrap.clientHeight : 600
        // Preserve positions for nodes that already exist (so a refresh doesn't
        // jump everything); new nodes start near center.
        const prev = new Map(nodesRef.current.map((n) => [n.id, n]))
        nodesRef.current = mems.map((m) => {
          const old = prev.get(m.id)
          return {
            ...m,
            x: old ? old.x : w / 2 + (Math.random() - 0.5) * 60,
            y: old ? old.y : h / 2 + (Math.random() - 0.5) * 60,
            vx: 0,
            vy: 0,
            r: m.pinned ? 11 : 8,
          }
        })
        setLoading(false)
        computeClusters()
        // If the meaning map is active, its projection shifts when the memory
        // set changes — refetch coords and re-lay.
        if (meaningRef.current) {
          fetch('/api/memory/map')
            .then((r) => r.json())
            .then((coords) => {
              if (!coords || coords.length < 3) { meaningRef.current = false; setMeaning(false); return }
              const byId = {}
              for (const c of coords) byId[c.id] = c
              meaningCoordsRef.current = byId
              computeMeaningLayout()
            })
            .catch((e) => console.warn('[lumina:Memory] meaning map refresh failed:', e))
        }
        // Start in galaxy view — just draw the clusters (no node sim needed).
        draw()
        // Fetch the semantic connections (used in star view). Non-blocking.
        getConnections()
          .then((conns) => {
            connectionsRef.current = conns || []
            draw()
          })
          .catch((e) => console.warn('[lumina:Memory] request failed:', e))
      })
      .catch((e) => { console.warn('[lumina:Memory] memories load failed:', e); setLoading(false) })
  }, [])

  // Keep refs in sync with state so the canvas draw/hit-test read current values.
  useEffect(() => { viewRef.current = view }, [view])
  useEffect(() => { activeCatRef.current = activeCat }, [activeCat])

  // The galaxy huddles rotate slowly, so we need a continuous animation loop
  // while in galaxy view. In star view the force sim drives redraws, so we idle.
  useEffect(() => {
    if (view !== 'galaxy') {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      return
    }
    let running = true
    const loop = () => {
      if (!running) return
      draw()
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)
    return () => {
      running = false
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, empty])

  // Toggle the meaning map. Coords come from /api/memory/map (PCA over the
  // embedding vectors, computed in code, deterministic). Fewer than 3 memories
  // can't be projected — the endpoint returns [] and we stay in huddles.
  function toggleMeaning() {
    if (meaningRef.current) {
      meaningRef.current = false
      setMeaning(false)
      zoomRef.current = 1   // huddles never zoom; leave the sky as found
      return
    }
    fetch('/api/memory/map')
      .then((r) => r.json())
      .then((coords) => {
        if (!coords || coords.length < 3) return  // not enough stars to map
        const byId = {}
        for (const c of coords) byId[c.id] = c
        meaningCoordsRef.current = byId
        computeMeaningLayout()
        meaningRef.current = true
        setMeaning(true)
        setSelected(null)
        zoomRef.current = 1   // enter at the fitted view
      })
      .catch((e) => console.warn('[lumina:Memory] meaning map load failed:', e))
  }

  // Scale 0..1 meaning-space into the canvas (with margins), then relax
  // collisions — same trick the huddles use, on absolute positions.
  function computeMeaningLayout() {
    const wrap = wrapRef.current
    const w = wrap ? wrap.clientWidth : 800
    const h = wrap ? wrap.clientHeight : 600
    const mX = 70, mY = 60
    const coords = meaningCoordsRef.current
    const placed = []
    for (const n of nodesRef.current) {
      const c = coords[n.id]
      if (!c) continue
      n._mx = mX + c.x * (w - mX * 2)
      n._my = mY + c.y * (h - mY * 2)
      placed.push(n)
    }
    // Light pairwise relaxation so overlapping twins separate readably.
    const minGap = 22
    for (let iter = 0; iter < 24; iter++) {
      let moved = false
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          const a = placed[i], b = placed[j]
          const dx = b._mx - a._mx, dy = b._my - a._my
          const d = Math.hypot(dx, dy) || 0.001
          if (d < minGap) {
            const push = (minGap - d) / 2
            const ux = dx / d, uy = dy / d
            a._mx -= ux * push; a._my -= uy * push
            b._mx += ux * push; b._my += uy * push
            moved = true
          }
        }
      }
      if (!moved) break
    }
  }

  // Compute the galaxy clusters: each category becomes a HUDDLE of its actual
  // nodes, gathered around a cluster center (laid out in a ring), with a soft
  // halo and label. Each huddle slowly rotates. We give every node a position
  // relative to its huddle center (hx, hy = offset) plus a base angle so the
  // rotation can spin them around the center.
  function computeClusters() {
    const nodes = nodesRef.current
    const wrap = wrapRef.current
    const w = wrap ? wrap.clientWidth : 800
    const h = wrap ? wrap.clientHeight : 600
    const byCat = {}
    for (const n of nodes) {
      const c = n.category || 'fact'
      ;(byCat[c] = byCat[c] || []).push(n)
    }
    const cats = CATEGORY_LIST.filter((c) => byCat[c] && byCat[c].length > 0)
    const cx = w / 2
    const cy = h / 2
    const ringR = Math.min(w, h) * 0.28

    clustersRef.current = cats.map((c, i) => {
      const angle = (i / cats.length) * Math.PI * 2 - Math.PI / 2
      const members = byCat[c]
      const count = members.length
      const centerX = cats.length === 1 ? cx : cx + Math.cos(angle) * ringR
      const centerY = cats.length === 1 ? cy : cy + Math.sin(angle) * ringR
      // Huddle radius grows gently with count.
      const huddleR = 14 + Math.min(46, count * 7)

      // Arrange members around the huddle center. Position is derived from a
      // hash of the node's OWN id — stable across reloads — so adding/removing
      // one memory never reshuffles the others (no flash on merge/delete).
      // Sort by id first so the relaxation below is deterministic too.
      members.sort((m1, m2) => (m1.id < m2.id ? -1 : 1))
      members.forEach((n) => {
        let hash = 7
        for (let k = 0; k < n.id.length; k++) {
          hash = (hash * 31 + n.id.charCodeAt(k)) >>> 0
        }
        const a = (hash % 3600) / 3600 * Math.PI * 2
        // vary distance a touch so it's organic, not a perfect ring
        const dist = count === 1 ? 0 : huddleR * (0.45 + 0.55 * (((hash >> 7) % 100) / 100))
        n._ha = a           // base angle within the huddle
        n._hd = dist        // distance from huddle center
        n.r = n.pinned ? 7 : 5   // smaller in galaxy view (they're clustered tight)
      })

      // Collision relaxation: hash placement can land two stars on top of each
      // other; gently push overlapping pairs apart. Fully deterministic (fixed
      // iteration order, no randomness) so the layout stays stable.
      const minGap = 15
      for (let iter = 0; iter < 30; iter++) {
        let moved = false
        for (let i = 0; i < members.length; i++) {
          for (let j = i + 1; j < members.length; j++) {
            const A = members[i]
            const B = members[j]
            let ax = Math.cos(A._ha) * A._hd
            let ay = Math.sin(A._ha) * A._hd
            let bx = Math.cos(B._ha) * B._hd
            let by = Math.sin(B._ha) * B._hd
            let dx = bx - ax
            let dy = by - ay
            let d = Math.hypot(dx, dy)
            if (d < minGap) {
              moved = true
              if (d < 0.001) { dx = 1; dy = 0; d = 1 }  // exactly stacked: fixed nudge
              const push = (minGap - d) / 2
              const ux = dx / d
              const uy = dy / d
              ax -= ux * push; ay -= uy * push
              bx += ux * push; by += uy * push
              A._ha = Math.atan2(ay, ax); A._hd = Math.hypot(ax, ay)
              B._ha = Math.atan2(by, bx); B._hd = Math.hypot(bx, by)
            }
          }
        }
        if (!moved) break
      }
      // Keep everyone within the halo.
      for (const n of members) {
        if (n._hd > huddleR) n._hd = huddleR
      }

      return {
        category: c,
        count,
        x: centerX,
        y: centerY,
        r: huddleR,         // used for the halo + click target
        members,
      }
    })
  }

  // Draw the constellation each tick — galaxy (clusters) or stars (nodes).
  function draw() {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const w = canvas.width / dpr
    const h = canvas.height / dpr
    ctx.clearRect(0, 0, w, h)

    // Apply pan (drag-to-move). Everything is drawn in this translated space.
    const pan = panRef.current
    ctx.save()
    ctx.translate(pan.x, pan.y)
    ctx.scale(zoomRef.current, zoomRef.current)

    if (viewRef.current === 'galaxy') {
      if (meaningRef.current) drawMeaning(ctx)
      else drawGalaxy(ctx)
    } else {
      drawStars(ctx)
    }
    ctx.restore()
  }

  // Meaning view: every star positioned by what it MEANS — similar memories
  // sit near each other, category shown by color. No rotation (motion would
  // scramble the semantics); the layout itself is the information.
  function drawMeaning(ctx) {
    const glow = glowRef.current
    const searching = Object.keys(glow).length > 0
    const nodes = nodesRef.current
    // Labels: readable few, in the readable zoom window only. Zoomed OUT
    // they're soup; zoomed far IN they scale up and collide (field finding
    // 7/5) — past the window, the node itself is the affordance: tap to read.
    const z = zoomRef.current
    const showLabels = nodes.length <= 30 && z >= 0.75 && z < 1.6
    const sel = selected
    for (const n of nodes) {
      if (n._mx === undefined) continue
      const color = CATEGORY_COLORS[n.category || 'fact'] || CATEGORY_COLORS.fact
      const hot = searching && glow[n.id]
      const dim = searching && !hot
      ctx.globalAlpha = dim ? 0.3 : 1
      // soft glow
      const gR = hot ? 16 : 10
      const grad = ctx.createRadialGradient(n._mx, n._my, 1, n._mx, n._my, gR)
      grad.addColorStop(0, color + 'aa')
      grad.addColorStop(1, color + '00')
      ctx.beginPath(); ctx.arc(n._mx, n._my, gR, 0, Math.PI * 2)
      ctx.fillStyle = grad; ctx.fill()
      // the star
      ctx.beginPath(); ctx.arc(n._mx, n._my, hot ? 6 : 4.5, 0, Math.PI * 2)
      ctx.fillStyle = color; ctx.fill()
      // selected ring
      if (sel && sel.id === n.id) {
        ctx.beginPath(); ctx.arc(n._mx, n._my, 9, 0, Math.PI * 2)
        ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.stroke()
      }
      // label (small counts only — labels at scale would be soup)
      if (showLabels) {
        ctx.font = '10.5px sans-serif'
        ctx.fillStyle = 'rgba(120, 116, 108, ' + (dim ? 0.35 : 0.85) + ')'
        ctx.textAlign = 'center'
        const t = n.text.length > 26 ? n.text.slice(0, 25) + '…' : n.text
        ctx.fillText(t, n._mx, n._my + 18)
      }
      ctx.globalAlpha = 1
    }
  }

  // Galaxy view: each category is a slowly-rotating huddle of its actual nodes,
  // wrapped in a soft halo, with a label. The spin is gentle — enough to catch
  // the eye, slow enough to feel calm.
  function drawGalaxy(ctx) {
    const glow = glowRef.current
    const searching = Object.keys(glow).length > 0
    const hitCats = new Set()
    if (searching) {
      for (const n of nodesRef.current) {
        if (glow[n.id]) hitCats.add(n.category || 'fact')
      }
    }
    // Time-based rotation angle (radians). Slow, languid drift (~63s per turn).
    const spin = (Date.now() - spinStartRef.current) / 88735 * Math.PI * 2

    for (const cl of clustersRef.current) {
      const color = CATEGORY_COLORS[cl.category] || CATEGORY_COLORS.fact
      const hot = searching && hitCats.has(cl.category)
      const dim = searching && !hot
      const alpha = dim ? 0.4 : 1

      // soft halo (the nebula cloud that gathers the huddle)
      const haloR = cl.r + 26
      ctx.beginPath()
      ctx.arc(cl.x, cl.y, haloR, 0, Math.PI * 2)
      const grad = ctx.createRadialGradient(cl.x, cl.y, cl.r * 0.2, cl.x, cl.y, haloR)
      grad.addColorStop(0, hexA(color, (hot ? 0.34 : 0.2) * alpha))
      grad.addColorStop(1, hexA(color, 0))
      ctx.fillStyle = grad
      ctx.fill()

      // the actual member nodes, huddled + slowly rotating around the center
      for (const n of cl.members) {
        const a = n._ha + spin
        const nx = cl.x + Math.cos(a) * n._hd
        const ny = cl.y + Math.sin(a) * n._hd
        const lit = glow[n.id] || 0
        // node glow
        ctx.beginPath()
        ctx.arc(nx, ny, n.r + 4 + lit * 8, 0, Math.PI * 2)
        const ng = ctx.createRadialGradient(nx, ny, n.r * 0.4, nx, ny, n.r + 4 + lit * 8)
        ng.addColorStop(0, hexA(color, (lit > 0 ? 0.6 : 0.4) * alpha))
        ng.addColorStop(1, hexA(color, 0))
        ctx.fillStyle = ng
        ctx.fill()
        // node core
        ctx.beginPath()
        ctx.arc(nx, ny, n.r, 0, Math.PI * 2)
        ctx.fillStyle = dim ? hexA(color, 0.5) : color
        ctx.fill()
      }

      // label + count, sitting just below the huddle
      ctx.fillStyle = dim ? hexA('#2B2926', 0.4) : (document.documentElement.getAttribute('data-theme') === 'dark' ? '#EDE8DC' : '#2B2926')
      ctx.font = '600 14px "DM Sans", sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(`${cap(cl.category)} · ${cl.count}`, cl.x, cl.y + haloR + 14)
    }
  }

  // Star view: the individual nodes of the active category (with connections,
  // glow, selection — same as before, but scoped to the category).
  function drawStars(ctx) {
    const cat = activeCatRef.current
    const nodes = nodesRef.current.filter((n) => (n.category || 'fact') === cat)
    const idSet = new Set(nodes.map((n) => n.id))
    const posById = {}
    for (const n of nodes) posById[n.id] = n

    // connections within this category
    for (const c of connectionsRef.current) {
      if (!idSet.has(c.a) || !idSet.has(c.b)) continue
      const a = posById[c.a]
      const b = posById[c.b]
      if (!a || !b) continue
      const t = Math.max(0, Math.min(1, (c.strength - 0.55) / 0.45))
      const alpha = 0.12 + t * 0.35
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.strokeStyle = `rgba(190, 178, 150, ${alpha})`
      ctx.lineWidth = 0.75 + t * 1.25
      ctx.stroke()
    }

    const glow = glowRef.current
    const searching = Object.keys(glow).length > 0

    for (const n of nodes) {
      const color = CATEGORY_COLORS[n.category] || CATEGORY_COLORS.fact
      const isSel = selected && n.id === selected.id
      const lit = glow[n.id] || 0
      const dimmed = searching && lit === 0
      const baseAlpha = dimmed ? 0.18 : 1

      const glowR = n.r + (n.pinned ? 10 : 6) + lit * 14
      ctx.beginPath()
      ctx.arc(n.x, n.y, glowR, 0, Math.PI * 2)
      const grad = ctx.createRadialGradient(n.x, n.y, n.r * 0.4, n.x, n.y, glowR)
      const glowStrength = lit > 0 ? 0.4 + lit * 0.5 : (n.pinned ? 0.5 : 0.32)
      grad.addColorStop(0, hexA(color, glowStrength * baseAlpha))
      grad.addColorStop(1, hexA(color, 0))
      ctx.fillStyle = grad
      ctx.fill()

      ctx.beginPath()
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2)
      ctx.fillStyle = dimmed ? hexA(color, 0.3) : color
      ctx.fill()

      if (isSel) {
        ctx.beginPath()
        ctx.arc(n.x, n.y, n.r + 5, 0, Math.PI * 2)
        ctx.strokeStyle = color
        ctx.lineWidth = 2
        ctx.stroke()
      }
    }
  }

  // Size the canvas to its container (crisp on high-dpi).
  const resize = useCallback(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return
    const w = wrap.clientWidth
    const h = wrap.clientHeight
    canvas.width = w * dpr
    canvas.height = h * dpr
    canvas.style.width = w + 'px'
    canvas.style.height = h + 'px'
    canvas.getContext('2d').scale(dpr, dpr)
    draw()
  }, [dpr])

  useEffect(() => {
    resize()
    loadNodes()
    window.addEventListener('resize', resize)
    // Wheel-zoom for the MEANING lens: scroll to zoom toward the cursor.
    // Refs only — the rAF loop repaints next frame. Non-passive so the page
    // doesn't scroll while the sky scales.
    const wheelCanvas = canvasRef.current
    function onWheel(e) {
      if (!(viewRef.current === 'galaxy' && meaningRef.current)) return
      e.preventDefault()
      const z0 = zoomRef.current
      const z1 = Math.min(2.5, Math.max(0.35, z0 * Math.exp(-e.deltaY * 0.0012)))
      if (z1 === z0) return
      const rect = wheelCanvas.getBoundingClientRect()
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      const pan = panRef.current
      // Keep the point under the cursor fixed while the world scales.
      panRef.current = { x: mx - (mx - pan.x) * (z1 / z0), y: my - (my - pan.y) * (z1 / z0) }
      zoomRef.current = z1
    }
    if (wheelCanvas) wheelCanvas.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      window.removeEventListener('resize', resize)
      if (wheelCanvas) wheelCanvas.removeEventListener('wheel', onWheel)
      if (simRef.current) simRef.current.stop()
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      if (panAnimRef.current) cancelAnimationFrame(panAnimRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Redraw when selection changes (so the ring updates even when sim is at rest).
  useEffect(() => { draw() /* eslint-disable-next-line */ }, [selected])

  // Deep-link: a chat receipt sent us here to edit one specific memory.
  useEffect(() => {
    if (!focusId || loading) return
    const node = nodesRef.current.find((n) => n.id === focusId)
    if (node) {
      zoomIntoCategory(node.category || 'fact')
      setSelected(node)
      setEditText(node.text)
    }
    if (onFocusConsumed) onFocusConsumed()
    // eslint-disable-next-line
  }, [focusId, loading])

  // --- Pointer handling: distinguish a click (select / zoom) from a drag (pan).
  // Coordinates are adjusted by the pan offset so hit-testing lines up with what's
  // drawn in the translated space.
  function pointerPos(e) {
    const rect = canvasRef.current.getBoundingClientRect()
    const pan = panRef.current
    const z = zoomRef.current
    return {
      x: (e.clientX - rect.left - pan.x) / z,
      y: (e.clientY - rect.top - pan.y) / z,
    }
  }

  function onPointerDown(e) {
    const rect = canvasRef.current.getBoundingClientRect()
    dragRef.current = {
      active: true,
      moved: false,
      sx: e.clientX - rect.left,
      sy: e.clientY - rect.top,
      ox: panRef.current.x,
      oy: panRef.current.y,
    }
  }

  function onPointerMove(e) {
    const d = dragRef.current
    if (!d.active) return
    const rect = canvasRef.current.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    const dx = mx - d.sx
    const dy = my - d.sy
    // A small threshold so a tiny wiggle still counts as a click, not a drag.
    if (!d.moved && Math.hypot(dx, dy) > 5) d.moved = true
    if (d.moved) {
      panRef.current = { x: d.ox + dx, y: d.oy + dy }
      draw()
    }
  }

  function onPointerUp(e) {
    const d = dragRef.current
    d.active = false
    if (d.moved) return // it was a pan, not a click

    // It was a click — hit-test in the (pan-adjusted) space.
    const { x: mx, y: my } = pointerPos(e)

    if (viewRef.current === 'galaxy' && meaningRef.current) {
      // Meaning map — click a star to select it (no category zoom here; the
      // map IS the whole sky).
      let hit = null
      for (const n of nodesRef.current) {
        if (n._mx === undefined) continue
        if (Math.hypot(mx - n._mx, my - n._my) <= 12 / Math.min(zoomRef.current, 1)) { hit = n; break }
      }
      if (hit) {
        setSelected(hit)
        setEditText(hit.text)
      } else {
        setSelected(null)
      }
    } else if (viewRef.current === 'galaxy') {
      // Click a huddle → zoom into that category. Use a generous radius that
      // matches the visible halo so the whole cluster is an easy target.
      for (const cl of clustersRef.current) {
        if (Math.hypot(mx - cl.x, my - cl.y) <= cl.r + 30) {
          zoomIntoCategory(cl.category)
          return
        }
      }
    } else {
      // Star view — click a node to select it.
      const cat = activeCatRef.current
      let hit = null
      for (const n of nodesRef.current) {
        if ((n.category || 'fact') !== cat) continue
        const dx = mx - n.x
        const dy = my - n.y
        if (dx * dx + dy * dy <= (n.r + 6) * (n.r + 6)) { hit = n; break }
      }
      if (hit) {
        setSelected(hit)
        setEditText(hit.text)
        nudgeForPanel(hit)
      } else {
        setSelected(null)
        restoreNudge()
      }
    }
  }

  // When the edit panel opens it covers the right ~300px. If the selected node
  // sits under that zone, glide the whole view left just enough to keep it clear.
  const PANEL_W = 300
  const nudgeSavedRef = useRef(null)  // pan to restore when the panel closes
  function nudgeForPanel(node) {
    const wrap = wrapRef.current
    if (!wrap) return
    const w = wrap.clientWidth
    const pan = panRef.current
    const screenX = node.x + pan.x           // where the node currently sits on screen
    const safeRight = w - PANEL_W - 40        // keep nodes 40px clear of the panel
    if (screenX > safeRight) {
      nudgeSavedRef.current = { ...pan }
      const shift = screenX - safeRight
      animatePan({ x: pan.x - shift, y: pan.y })
    }
  }
  function restoreNudge() {
    if (nudgeSavedRef.current) {
      animatePan(nudgeSavedRef.current)
      nudgeSavedRef.current = null
    }
  }

  // Smoothly glide the pan offset to a target (ease-out over ~320ms).
  const panAnimRef = useRef(null)
  function animatePan(target) {
    if (panAnimRef.current) cancelAnimationFrame(panAnimRef.current)
    const start = { ...panRef.current }
    const t0 = performance.now()
    const dur = 320
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur)
      const e = 1 - Math.pow(1 - t, 3)  // ease-out cubic
      panRef.current = {
        x: start.x + (target.x - start.x) * e,
        y: start.y + (target.y - start.y) * e,
      }
      draw()
      if (t < 1) panAnimRef.current = requestAnimationFrame(step)
      else panAnimRef.current = null
    }
    panAnimRef.current = requestAnimationFrame(step)
  }

  // Leaving the canvas just ends any active drag — it must NOT run the click
  // logic (that would deselect a node when the mouse moves toward the panel).
  function onPointerLeave() {
    dragRef.current.active = false
  }

  // Zoom from the galaxy into one category's stars. Re-layout just those nodes,
  // reset the pan, and switch view.
  function zoomIntoCategory(cat) {
    setSelected(null)
    nudgeSavedRef.current = null
    setActiveCat(cat)
    activeCatRef.current = cat
    setView('stars')
    viewRef.current = 'stars'
    panRef.current = { x: 0, y: 0 }
    layoutCategory(cat)
  }

  // Zoom back out to the galaxy.
  function zoomOut() {
    setSelected(null)
    nudgeSavedRef.current = null
    setView('galaxy')
    viewRef.current = 'galaxy'
    setActiveCat(null)
    activeCatRef.current = null
    panRef.current = { x: 0, y: 0 }
    if (simRef.current) simRef.current.stop()
    computeClusters()
    draw()
  }

  // Run a force layout over just one category's nodes so they spread nicely.
  function layoutCategory(cat) {
    const wrap = wrapRef.current
    const w = wrap ? wrap.clientWidth : 800
    const h = wrap ? wrap.clientHeight : 600
    const sub = nodesRef.current.filter((n) => (n.category || 'fact') === cat)
    // re-seed positions near center so the sim spreads them within this view,
    // and restore the normal (larger) star-view radius.
    for (const n of sub) {
      n.x = w / 2 + (Math.random() - 0.5) * 80
      n.y = h / 2 + (Math.random() - 0.5) * 80
      n.vx = 0
      n.vy = 0
      n.r = n.pinned ? 11 : 8
    }
    if (simRef.current) simRef.current.stop()
    const sim = forceSimulation(sub)
      .force('charge', forceManyBody().strength(-140))
      .force('center', forceCenter(w / 2, h / 2))
      .force('collide', forceCollide().radius((d) => d.r + 16))
      .force('x', forceX(w / 2).strength(0.05))
      .force('y', forceY(h / 2).strength(0.05))
      .alpha(0.9)
      .on('tick', draw)
    simRef.current = sim
  }

  // Search the constellation: type a query, the relevant nodes light up by
  // score. Debounced so we don't fire on every keystroke. Empty query clears
  // the glow (the sky returns to rest).
  function say(msg) {
    setWhisper(msg)
    setTimeout(() => setWhisper(null), 6000)
  }

  function onSearch(value) {
    setSearchQuery(value)
    if (searchTimer.current) clearTimeout(searchTimer.current)
    const q = value.trim()
    if (!q) {
      glowRef.current = {}
      draw()
      return
    }
    searchTimer.current = setTimeout(() => {
      searchMemory(q)
        .then((hits) => {
          const g = {}
          for (const h of hits) g[h.id] = h.score || 0
          glowRef.current = g
          draw()
        })
        .catch((e) => console.warn('[lumina:Memory] request failed:', e))
    }, 300)
  }


  // Create a user-authored memory, then refresh the constellation.
  function submitAdd() {
    const text = addText.trim()
    if (!text) return
    addMemory(text, addCat)
      .then(() => {
        setAddText('')
        setAdding(false)
        // Return to galaxy so the new star lands in its category huddle.
        setView('galaxy')
        viewRef.current = 'galaxy'
        setActiveCat(null)
        activeCatRef.current = null
        return loadNodes()
      })
      .catch((e) => { console.warn('[lumina:Memory] submitAdd failed:', e); say("I couldn't save that memory just now. Try again?") })
  }

  // --- Tidy tool: find similar pairs, let the user merge / keep / delete. ---
  function openTidy() {
    setTidying(true)
    setAdding(false)
    setTidyLoading(true)
    setMergeIdx(null)
    setDismissed(new Set())
    getSimilarMemories()
      .then((p) => setPairs(p || []))
      .catch((e) => { console.warn('[lumina:Memory] similar-pairs load failed:', e); setPairs([]); say("I couldn't look for overlaps just now.") })
      .then(() => setTidyLoading(false))
  }

  function startMerge(idx) {
    const p = pairs[idx]
    // Seed the draft with the longer text — usually the more complete version.
    const seed = (p.a.text.length >= p.b.text.length ? p.a.text : p.b.text)
    setMergeIdx(idx)
    setMergeText(seed)
  }

  // Commit a merge: the merged text replaces pair.a (re-embeds), pair.b is
  // deleted. One memory carries the combined fact; the redundant one goes.
  function commitMerge() {
    const p = pairs[mergeIdx]
    const text = mergeText.trim()
    if (!p || !text) return
    editMemory(p.a.id, text)
      .then(() => deleteMemory(p.b.id))
      .then(() => {
        setMergeIdx(null)
        return loadNodes()
      })
      .then(() => openTidy())  // refresh the pair list (others may involve b)
      .catch((e) => { console.warn('[lumina:Memory] commitMerge failed:', e); say("I couldn't merge those just now. Both are still here.") })
  }

  function keepBoth(idx) {
    const next = new Set(dismissed)
    next.add(idx)
    setDismissed(next)
  }

  function deleteOne(idx, which) {
    const p = pairs[idx]
    const id = which === 'a' ? p.a.id : p.b.id
    deleteMemory(id)
      .then(() => loadNodes())
      .then(() => openTidy())
      .catch((e) => { console.warn('[lumina:Memory] deleteOne failed:', e); say("I couldn't delete that just now. It's still here.") })
  }

  function saveEdit() {
    if (!selected) return
    editMemory(selected.id, editText)
      .then(() => loadNodes())
      .then(() => setSelected((s) => (s ? { ...s, text: editText } : s)))
      .catch((e) => { console.warn('[lumina:Memory] saveEdit failed:', e); say("I couldn't save that change just now.") })
  }
  function changeCategory(cat) {
    if (!selected) return
    categorizeMemory(selected.id, cat)
      .then(() => loadNodes())
      .then(() => setSelected((s) => (s ? { ...s, category: cat } : s)))
      .catch((e) => { console.warn('[lumina:Memory] changeCategory failed:', e); say("I couldn't change that category just now.") })
  }
  function togglePin() {
    if (!selected) return
    const next = !selected.pinned
    pinMemory(selected.id, next)
      .then(() => loadNodes())
      .then(() => setSelected((s) => (s ? { ...s, pinned: next } : s)))
      .catch((e) => { console.warn('[lumina:Memory] togglePin failed:', e); say("I couldn't pin that just now.") })
  }
  function removeSelected() {
    if (!selected) return
    deleteMemory(selected.id)
      .then(() => loadNodes())
      .then(() => { setSelected(null); nudgeSavedRef.current = null })
      .catch((e) => { console.warn('[lumina:Memory] removeSelected failed:', e); say("I couldn't remove that just now. It's still here.") })
  }

  return (
    <div className="memory">
      {whisper && <p className="mem-whisper">{whisper}</p>}
      <div className="mem-canvas-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="mem-canvas"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerLeave}
        />
        {!loading && !empty && view === 'galaxy' && (
          <div className="mem-lens" role="group" aria-label="Layout">
            <button className={`mem-lens-btn ${!meaning ? 'is-on' : ''}`} onClick={() => meaning && toggleMeaning()}>
              Huddles
            </button>
            <button className={`mem-lens-btn ${meaning ? 'is-on' : ''}`} onClick={() => !meaning && toggleMeaning()}>
              Meaning
            </button>
          </div>
        )}
        {!loading && empty && (
          <div className="mem-empty">
            <p>Nothing here yet.</p>
            <p className="mem-empty-sub">
              As you talk with your AI and tell it about yourself, what it
              remembers will appear here as a constellation you can shape.
            </p>
            {/* The CSS calls this state "an invitation, not a dead end" —
                so hand over an actual door. Found on the VM (7/11): a fresh
                install had NO way to add a first memory, because the add
                button lived in a bottom bar gated behind !empty. */}
            <button
              className="mem-empty-add"
              onClick={() => { setAdding(true); setAddText(''); setAddCat('fact'); setTidying(false) }}
            >
              + Add your first memory
            </button>
          </div>
        )}

        {/* Zoomed-into-a-category: a way back to the galaxy. */}
        {!empty && view === 'stars' && (
          <button className="mem-back" onClick={zoomOut}>
            ← All memories
          </button>
        )}

        {/* Galaxy hint. */}
        {!empty && view === 'galaxy' && (
          <div className="mem-galaxy-hint">
            {meaning ? 'Tap a memory to open it · scroll to zoom' : 'Tap a cluster to explore'}
          </div>
        )}

        {/* Bottom bar: search + add memory, centered together. */}
        {!empty && (
          <div className="mem-bottombar">
            <div className="mem-search">
              <input name="memory-search"
                className="mem-search-input"
                type="text"
                value={searchQuery}
                placeholder="Search your memories…"
                onChange={(e) => onSearch(e.target.value)}
              />
              {searchQuery && (
                <button className="mem-search-clear" onClick={() => onSearch('')}>×</button>
              )}
            </div>
            <button
              className="mem-add-btn"
              onClick={() => { setAdding((a) => !a); setAddText(''); setAddCat('fact'); setTidying(false) }}
              aria-label="Add memory"
            >
              <span className="mem-add-plus">+</span>
              <span className="mem-add-label">Add memory</span>
            </button>
            <button
              className="mem-add-btn mem-tidy-btn"
              onClick={() => (tidying ? setTidying(false) : openTidy())}
              aria-label="Tidy similar memories"
            >
              <span className="mem-add-plus mem-tidy-icon">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
                </svg>
              </span>
              <span className="mem-add-label">Tidy up</span>
            </button>
          </div>
        )}

        {/* Add-memory form (opens above the bottom bar — or above the empty
            state's invitation; the form must never be gated behind having
            memories already). */}
        {adding && (
          <div className="mem-add-form">
            <textarea name="memory-new-text"
              className="mem-add-input"
              value={addText}
              placeholder="Something you'd like your AI to remember…"
              onChange={(e) => setAddText(e.target.value)}
              autoFocus
              rows={2}
            />
            <div className="mem-add-cats">
              {CATEGORY_LIST.map((c) => (
                <button
                  key={c}
                  className={`mem-cat ${addCat === c ? 'is-on' : ''}`}
                  style={addCat === c ? { borderColor: CATEGORY_COLORS[c], color: CATEGORY_COLORS[c] } : {}}
                  onClick={() => setAddCat(c)}
                >
                  {c}
                </button>
              ))}
            </div>
            <div className="mem-add-actions">
              <button className="mem-add-cancel" onClick={() => setAdding(false)}>Cancel</button>
              <button className="mem-add-save" onClick={submitAdd} disabled={!addText.trim()}>
                Add memory
              </button>
            </div>
          </div>
        )}

        {/* Tidy panel — similar-pair review & merge. */}
        {!empty && tidying && (
          <div className="mem-tidy-panel">
            <div className="mem-tidy-head">
              <span className="mem-tidy-title">Similar memories</span>
              <button className="mem-add-cancel" onClick={() => setTidying(false)}>Close</button>
            </div>
            {tidyLoading ? (
              <p className="mem-tidy-empty">Looking for overlaps…</p>
            ) : pairs.filter((_, i) => !dismissed.has(i)).length === 0 ? (
              <p className="mem-tidy-empty">
                Nothing looks redundant. Your constellation is tidy.
              </p>
            ) : (
              <ul className="mem-tidy-list">
                {pairs.map((p, i) =>
                  dismissed.has(i) ? null : (
                    <li key={`${p.a.id}-${p.b.id}`} className="mem-tidy-pair">
                      {mergeIdx === i ? (
                        <>
                          <textarea name="memory-merge-text" aria-label="Merged memory text"
                            className="mem-add-input"
                            value={mergeText}
                            onChange={(e) => setMergeText(e.target.value)}
                            rows={3}
                            autoFocus
                          />
                          <div className="mem-add-actions">
                            <button className="mem-add-cancel" onClick={() => setMergeIdx(null)}>Back</button>
                            <button className="mem-add-save" onClick={commitMerge} disabled={!mergeText.trim()}>
                              Save merged
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="mem-tidy-texts">
                            <div className="mem-tidy-mem">
                              <span className="mem-tidy-text">{p.a.text}</span>
                              <button className="mem-tidy-del" onClick={() => deleteOne(i, 'a')} title="Delete this one">×</button>
                            </div>
                            <div className="mem-tidy-mem">
                              <span className="mem-tidy-text">{p.b.text}</span>
                              <button className="mem-tidy-del" onClick={() => deleteOne(i, 'b')} title="Delete this one">×</button>
                            </div>
                          </div>
                          <div className="mem-tidy-actions">
                            <span className="mem-tidy-score">{Math.round(p.score * 100)}% similar</span>
                            <div className="mem-tidy-btns">
                              <button className="mem-add-cancel" onClick={() => keepBoth(i)}>Keep both</button>
                              <button className="mem-add-save" onClick={() => startMerge(i)}>Merge</button>
                            </div>
                          </div>
                        </>
                      )}
                    </li>
                  )
                )}
              </ul>
            )}
          </div>
        )}

        {/* Legend */}
        {!empty && (
          <div className="mem-legend">
            {CATEGORY_LIST.map((c) => (
              <span key={c} className="mem-legend-item">
                <span className="mem-legend-dot" style={{ background: CATEGORY_COLORS[c] }} />
                {c}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Edit panel — always rendered so it can slide in AND out; is-open
          drives the slide. */}
      <aside className={`mem-panel ${selected ? 'is-open' : ''}`}>
        {selected && (
          <>
            <button className="mem-panel-close" onClick={() => { setSelected(null); restoreNudge() }}>×</button>
            <label className="mem-panel-label">Memory</label>
            <textarea name="memory-edit-text" aria-label="Memory text"
              className="mem-panel-text"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
            />
            <button className="mem-save" onClick={saveEdit}>Save changes</button>

            <label className="mem-panel-label">Category</label>
            <div className="mem-cats">
              {CATEGORY_LIST.map((c) => (
                <button
                  key={c}
                  className={`mem-cat ${selected.category === c ? 'is-on' : ''}`}
                  style={selected.category === c ? { borderColor: CATEGORY_COLORS[c], color: CATEGORY_COLORS[c] } : {}}
                  onClick={() => changeCategory(c)}
                >
                  {c}
                </button>
              ))}
            </div>

            <div className="mem-panel-meta">
              <span>{selected.source}</span>
            </div>

            <div className="mem-panel-actions">
              <button className="mem-pin" onClick={togglePin}>
                {selected.pinned ? 'Unpin' : 'Pin'}
              </button>
              <button className="mem-delete" onClick={removeSelected}>Delete</button>
            </div>
          </>
        )}
      </aside>
    </div>
  )
}

// Capitalize a category label.
function cap(s) {
  return (s || '').charAt(0).toUpperCase() + (s || '').slice(1)
}

// hex + alpha → rgba string
function hexA(hex, a) {
  const h = hex.replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${a})`
}

export default MemoryRoom
