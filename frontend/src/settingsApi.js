/* One place for talking to the backend's settings endpoints. Everything that
   reads or writes settings goes through here, so the fetch details live in a
   single tested spot. All backend routes live under /api, which the Vite proxy
   forwards to the FastAPI server (and which works unchanged in production). */

export async function fetchSettings() {
  const res = await fetch('/api/settings')
  if (!res.ok) throw new Error('Failed to load settings')
  return res.json()
}

/* Saves a PARTIAL update — pass only the keys you're changing, e.g.
   saveSettings({ theme: 'dark' }). The backend merges it, leaving other
   fields untouched, and returns the full saved settings. */
export async function saveSettings(partial) {
  const res = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(partial),
  })
  if (!res.ok) throw new Error('Failed to save settings')
  return res.json()
}

/* The list of personality presets (id, label, blurb) the Tune room offers. */
export async function fetchPersonalities() {
  const res = await fetch('/api/personalities')
  if (!res.ok) throw new Error('Failed to load personalities')
  return res.json()
}

/* --- Conversations -------------------------------------------------------- */

export async function listConversations() {
  const res = await fetch('/api/conversations')
  if (!res.ok) throw new Error('Failed to list conversations')
  return res.json()
}

export async function loadConversation(id) {
  const res = await fetch(`/api/conversations/${id}`)
  if (!res.ok) throw new Error('Failed to load conversation')
  return res.json()
}

/* Save (create or update) a conversation's messages. Called when a reply
   finishes, so the file reflects the latest exchange. */
export async function saveConversation(id, messages, title = null) {
  const res = await fetch(`/api/conversations/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, title }),
  })
  if (!res.ok) throw new Error('Failed to save conversation')
  return res.json()
}

export async function deleteConversation(id) {
  const res = await fetch(`/api/conversations/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete conversation')
  return res.json()
}

/* --- Notes (Library) ------------------------------------------------------ */

export async function listNotes() {
  const res = await fetch('/api/notes')
  if (!res.ok) throw new Error('Failed to list notes')
  return res.json()
}

export async function loadNote(id) {
  const res = await fetch(`/api/notes/${id}`)
  if (!res.ok) throw new Error('Failed to load note')
  return res.json()
}

export async function saveNote(id, content) {
  const res = await fetch(`/api/notes/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  })
  if (!res.ok) throw new Error('Failed to save note')
  return res.json()
}

export async function deleteNote(id) {
  const res = await fetch(`/api/notes/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete note')
  return res.json()
}

/* --- Memory engine -------------------------------------------------------- */

export async function listMemory() {
  const res = await fetch('/api/memory')
  if (!res.ok) throw new Error('Failed to list memory')
  return res.json()
}

export async function addMemory(text, category = 'fact', source = 'you added this') {
  const res = await fetch('/api/memory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, category, source }),
  })
  if (!res.ok) throw new Error('Failed to add memory')
  return res.json()
}

export async function editMemory(id, text) {
  const res = await fetch(`/api/memory/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  if (!res.ok) throw new Error('Failed to edit memory')
  return res.json()
}

export async function deleteMemory(id) {
  const res = await fetch(`/api/memory/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete memory')
  return res.json()
}

export async function pinMemory(id, pinned) {
  const res = await fetch(`/api/memory/${id}/pin`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinned }),
  })
  if (!res.ok) throw new Error('Failed to pin memory')
  return res.json()
}

export async function categorizeMemory(id, category) {
  const res = await fetch(`/api/memory/${id}/category`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category }),
  })
  if (!res.ok) throw new Error('Failed to categorize memory')
  return res.json()
}

export async function getConnections() {
  const res = await fetch('/api/memory/connections')
  if (!res.ok) throw new Error('Failed to get connections')
  return res.json()
}

export async function searchMemory(query) {
  const res = await fetch(`/api/memory/relevant?q=${encodeURIComponent(query)}`)
  if (!res.ok) throw new Error('Failed to search memory')
  return res.json()
}

export async function renameConversation(id, title) {
  const res = await fetch(`/api/conversations/${id}/rename`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  })
  if (!res.ok) throw new Error('Failed to rename conversation')
  return res.json()
}

export async function getLastContext() {
  const res = await fetch('/api/context/last')
  if (!res.ok) throw new Error('Failed to get last context')
  return res.json()
}

export async function getSimilarMemories() {
  const res = await fetch('/api/memory/similar')
  if (!res.ok) throw new Error('Failed to find similar memories')
  return res.json()
}

/* --- Reminders (the first tool) --- */
export async function getRemindersToday() {
  const res = await fetch('/api/reminders/today')
  if (!res.ok) throw new Error('Failed to load reminders')
  return res.json()
}

export async function addReminder(text, due = null) {
  const res = await fetch('/api/reminders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, due }),
  })
  if (!res.ok) throw new Error('Failed to add reminder')
  return res.json()
}

export async function completeReminder(id) {
  const res = await fetch(`/api/reminders/${id}/complete`, { method: 'POST' })
  if (!res.ok) throw new Error('Failed to complete reminder')
  return res.json()
}

export async function dismissReminder(id) {
  const res = await fetch(`/api/reminders/${id}/dismiss`, { method: 'POST' })
  if (!res.ok) throw new Error('Failed to dismiss reminder')
  return res.json()
}

export async function editReminder(id, fields) {
  const res = await fetch(`/api/reminders/${id}/edit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  })
  if (!res.ok) throw new Error('Failed to edit reminder')
  return res.json()
}

/* --- Skills (Library) — markdown files whose FILENAME is the binding --- */
export async function listSkills() {
  const res = await fetch('/api/skills')
  if (!res.ok) throw new Error('Failed to load skills')
  return res.json()
}

export async function loadSkill(id) {
  const res = await fetch(`/api/skills/${id}`)
  if (!res.ok) throw new Error('Failed to load skill')
  return res.json()
}

export async function saveSkill(id, content) {
  const res = await fetch(`/api/skills/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  })
  if (!res.ok) throw new Error('Failed to save skill')
  return res.json()
}

export async function deleteSkill(id) {
  const res = await fetch(`/api/skills/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete skill')
  return res.json()
}
