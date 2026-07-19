import './Placeholder.css'

/* A shared, honest "coming soon" room. Glass-box ethos: we don't fake
   functionality — a room that isn't built says so warmly, in Lumina's voice,
   rather than pretending. Each stub room passes its own title + line. */
function Placeholder({ title, line, dot }) {
  return (
    <div className="placeholder">
      <span
        className="placeholder-dot"
        style={{ '--dot-color': dot }}
        aria-hidden="true"
      />
      <h1 className="placeholder-title">{title}</h1>
      <p className="placeholder-line">{line}</p>
      <p className="placeholder-soon">Coming soon</p>
    </div>
  )
}

export default Placeholder
