import { useState, useEffect, useCallback, useRef } from 'react'
import './App.css'
import NavPill from './NavPill'
import ConversationDrawer from './ConversationDrawer'
import ChatRoom from './rooms/ChatRoom'
import TuneRoom from './rooms/TuneRoom'
import MemoryRoom from './rooms/MemoryRoom'
import LibraryRoom from './rooms/LibraryRoom'
import TodayRoom from './rooms/TodayRoom'
import SettingsRoom from './rooms/SettingsRoom'
import Wizard from './Wizard'
import {
  fetchSettings,
  saveSettings,
  listConversations,
  loadConversation,
  saveConversation,
  deleteConversation,
  renameConversation,
} from './settingsApi'

// Every room the nav knows. Kept beside App so the refresh-restore below
// can validate what it reads — a stale or renamed value falls back to chat.
const ROOMS = ['chat', 'tune', 'today', 'memory', 'library', 'settings']

function App() {
  // The room survives a refresh — same localStorage pattern as the theme.
  const [room, setRoom] = useState(() => {
    const saved = localStorage.getItem('lumina-room')
    return ROOMS.includes(saved) ? saved : 'chat'
  })

  const [theme, setTheme] = useState(
    () => localStorage.getItem('lumina-theme') || 'light'
  )
  const [userName, setUserName] = useState('')
  // Deep-link target: a memory id the Memory room should open focused on
  // (set by a chat receipt's "Edit in Memory" link).
  const [memoryFocusId, setMemoryFocusId] = useState(null)
  const [aiName, setAiName] = useState('Lumina')
  const [pronouns, setPronouns] = useState('')
  const [creativity, setCreativity] = useState(0.7)
  const [contextMessages, setContextMessages] = useState(16)
  const [recallThreshold, setRecallThreshold] = useState(0.40)
  const [extractionStyle, setExtractionStyle] = useState('scribe')
  const [personality, setPersonality] = useState('warm')
  const [customPersonality, setCustomPersonality] = useState('')

  // Conversations: the full list (for the drawer) + which one is open + its
  // messages. The open conversation lives in a backend file.
  const [conversations, setConversations] = useState([])
  const [convId, setConvId] = useState(() => makeConvId())
  const [messages, setMessages] = useState([])

  // Hold the first paint until settings + conversations have loaded, so the app
  // appears once in the correct state instead of flashing defaults then
  // correcting (the theme/name flash and the empty-then-populated chat flash).
  const [loading, setLoading] = useState(true)

  // The first-handshake gate: true only when no settings file exists yet —
  // a brand-new home. Existing installs never see the wizard.
  const [wizardNeeded, setWizardNeeded] = useState(false)
  const [model, setModel] = useState('llama3.2:3b')

  // Refresh the conversation list from the backend.
  const refreshList = useCallback(() => {
    return listConversations()
      .then(setConversations)
      .catch((e) => console.warn('[lumina:App] request failed:', e))
  }, [])

  // Startup: load settings, the conversation list, and open the most recent.
  // Both run in parallel; we reveal the app only once both have settled.
  useEffect(() => {
    const settingsLoad = fetchSettings()
      .then((s) => {
        if (s.theme) setTheme(s.theme)
        setUserName(s.user_name || '')
        setAiName(s.ai_name || 'Lumina')
        setPronouns(s.pronouns || '')
        if (typeof s.creativity === 'number') setCreativity(s.creativity)
        if (typeof s.context_messages === 'number') setContextMessages(s.context_messages)
        if (typeof s.recall_threshold === 'number') setRecallThreshold(s.recall_threshold)
        if (s.extraction_style) setExtractionStyle(s.extraction_style)
        if (s.personality) setPersonality(s.personality)
        if (typeof s.custom_personality === 'string') setCustomPersonality(s.custom_personality)
        if (s.model) setModel(s.model)
      })
      .catch((e) => console.warn('[lumina:App] request failed:', e))

    const convLoad = listConversations()
      .then((list) => {
        setConversations(list)
        if (list.length > 0) {
          return loadConversation(list[0].id).then((conv) => {
            if (conv && !conv.error) {
              setConvId(conv.id)
              setMessages(conv.messages || [])
            }
          })
        }
      })
      .catch((e) => console.warn('[lumina:App] request failed:', e))

    const wizardCheck = fetch('/api/wizard/state')
      .then((r) => r.json())
      .then((s) => setWizardNeeded(Boolean(s.needed)))
      .catch((e) => console.warn('[lumina:App] request failed:', e))

    Promise.all([settingsLoad, convLoad, wizardCheck]).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('lumina-theme', theme)
  }, [theme])

  useEffect(() => {
    localStorage.setItem('lumina-room', room)
  }, [room])

  // The heartbeat: tells the backend a window is alive. When every window
  // closes, the beats stop, and the frozen app turns its own lights off
  // instead of lingering for Task Manager. One immediate beat, then ~10s.
  useEffect(() => {
    const beat = () => fetch('/api/heartbeat', { method: 'POST' }).catch(() => {})
    beat()
    const t = setInterval(beat, 10000)
    return () => clearInterval(t)
  }, [])

  function updateTheme(next) {
    setTheme(next); saveSettings({ theme: next }).catch((e) => console.warn('[lumina:App] request failed:', e))
  }
  function updateUserName(next) {
    setUserName(next); saveSettings({ user_name: next }).catch((e) => console.warn('[lumina:App] request failed:', e))
  }
  function updateAiName(next) {
    setAiName(next); saveSettings({ ai_name: next }).catch((e) => console.warn('[lumina:App] request failed:', e))
  }
  function updatePronouns(next) {
    setPronouns(next); saveSettings({ pronouns: next }).catch((e) => console.warn('[lumina:App] request failed:', e))
  }
  function updateModel(next) {
    setModel(next); saveSettings({ model: next }).catch((e) => console.warn('[lumina:App] request failed:', e))
  }
  function updateCreativity(next) {
    setCreativity(next); saveSettings({ creativity: next }).catch((e) => console.warn('[lumina:App] request failed:', e))
  }
  function updateContextMessages(next) {
    setContextMessages(next); saveSettings({ context_messages: next }).catch((e) => console.warn('[lumina:App] request failed:', e))
  }
  function updateRecallThreshold(next) {
    setRecallThreshold(next); saveSettings({ recall_threshold: next }).catch((e) => console.warn('[lumina:App] request failed:', e))
  }
  function updateExtractionStyle(next) {
    setExtractionStyle(next); saveSettings({ extraction_style: next }).catch((e) => console.warn('[lumina:App] request failed:', e))
  }
  function updatePersonality(next) {
    setPersonality(next); saveSettings({ personality: next }).catch((e) => console.warn('[lumina:App] request failed:', e))
  }
  // Debounced: the textarea updates on every keystroke, but the save waits
  // for a typing pause (600ms) — one write per thought, not per letter.
  const personalitySaveTimer = useRef(null)
  function updateCustomPersonality(next) {
    setCustomPersonality(next)
    if (personalitySaveTimer.current) clearTimeout(personalitySaveTimer.current)
    personalitySaveTimer.current = setTimeout(() => {
      saveSettings({ custom_personality: next }).catch((e) => console.warn('[lumina:App] custom personality save failed:', e))
    }, 600)
  }

  // After a reply completes: persist the conversation, then refresh the list
  // (so a brand-new conversation appears, and titles/timestamps update).
  function persistConversation(finalMessages) {
    saveConversation(convId, finalMessages)
      .then(() => refreshList())
      .catch((e) => console.warn('[lumina:App] request failed:', e))
  }

  // Start a fresh conversation (lazy: not on disk until first reply).
  function newConversation() {
    setConvId(makeConvId())
    setMessages([])
    setRoom('chat')
  }

  // Switch to an existing conversation: load its messages.
  function switchConversation(id) {
    loadConversation(id)
      .then((conv) => {
        if (conv && !conv.error) {
          setConvId(conv.id)
          setMessages(conv.messages || [])
          setRoom('chat')
        }
      })
      .catch((e) => console.warn('[lumina:App] request failed:', e))
  }

  // Delete a conversation. If it's the open one, fall back to the next most
  // recent (or a fresh blank chat).
  function removeConversation(id) {
    deleteConversation(id)
      .then(() => listConversations())
      .then((list) => {
        setConversations(list)
        if (id === convId) {
          if (list.length > 0) {
            switchConversation(list[0].id)
          } else {
            newConversation()
          }
        }
      })
      .catch((e) => console.warn('[lumina:App] request failed:', e))
  }

  function renameConv(id, title) {
    renameConversation(id, title)
      .then(() => refreshList())
      .catch((e) => console.warn('[lumina:App] request failed:', e))
  }

  // The title of the currently-open conversation (for the drawer bar).
  const currentTitle =
    conversations.find((c) => c.id === convId)?.title ||
    (messages.length === 0 ? 'New conversation' : '…')

  function renderRoom() {
    switch (room) {
      case 'chat':
        return (
          <ChatRoom
            aiName={aiName}
            messages={messages}
            setMessages={setMessages}
            onTurnComplete={persistConversation}
            onGoToMemory={(id) => { setMemoryFocusId(id || null); setRoom('memory') }}
            onGoToToday={() => setRoom('today')}
            onNewConversation={newConversation}
          />
        )
      case 'tune':
        return (
          <TuneRoom
            creativity={creativity}
            setCreativity={updateCreativity}
            contextMessages={contextMessages}
            setContextMessages={updateContextMessages}
            recallThreshold={recallThreshold}
            setRecallThreshold={updateRecallThreshold}
            extractionStyle={extractionStyle}
            setExtractionStyle={updateExtractionStyle}
            personality={personality}
            setPersonality={updatePersonality}
            customPersonality={customPersonality}
            setCustomPersonality={updateCustomPersonality}
          />
        )
      case 'today':
        return (
          <TodayRoom
            userName={userName}
            aiName={aiName}
            onGoToLibrary={() => setRoom('library')}
          />
        )
      case 'memory':
        return (
          <MemoryRoom
            focusId={memoryFocusId}
            onFocusConsumed={() => setMemoryFocusId(null)}
          />
        )
      case 'library':
        return <LibraryRoom />
      case 'settings':
        return (
          <SettingsRoom
            theme={theme}
            setTheme={updateTheme}
            userName={userName}
            setUserName={updateUserName}
            aiName={aiName}
            setAiName={updateAiName}
            pronouns={pronouns}
            setPronouns={updatePronouns}
            model={model}
            setModel={updateModel}
          />
        )
      default:
        return (
          <ChatRoom
            aiName={aiName}
            messages={messages}
            setMessages={setMessages}
            onTurnComplete={persistConversation}
            onGoToMemory={(id) => { setMemoryFocusId(id || null); setRoom('memory') }}
            onGoToToday={() => setRoom('today')}
            onNewConversation={newConversation}
          />
        )
    }
  }

  // While the first load is in flight, show a calm splash (just the breathing
  // presence dot) so the app reveals once, already in the right state.
  if (loading) {
    return (
      <div className="app app-loading">
        <span className="presence-dot" aria-hidden="true" />
      </div>
    )
  }

  // A brand-new home: the wizard takes the whole first moment. When it
  // finishes it has WRITTEN settings.json, so a full reload boots the app
  // the ordinary way, already in its birthed state — one honest restart
  // instead of a hand-managed state sync.
  if (wizardNeeded) {
    return <Wizard onComplete={() => window.location.reload()} />
  }

  return (
    <div className={`app ${room === 'memory' ? 'app-wide' : ''}`}>
      <header className="topbar">
        <span className="presence-dot" aria-hidden="true" />
        <span className="wordmark">{aiName}</span>
        <div className="topbar-right">
          <NavPill room={room} setRoom={setRoom} />
        </div>
      </header>

      {/* The conversation drawer sits just below the top bar, above the chat.
          Only shown in the chat room (other rooms don't need it). */}
      {room === 'chat' && (
        <ConversationDrawer
          conversations={conversations}
          currentId={convId}
          currentTitle={currentTitle}
          onNew={newConversation}
          onSwitch={switchConversation}
          onDelete={removeConversation}
          onRename={renameConv}
        />
      )}

      {renderRoom()}
    </div>
  )
}

function makeConvId() {
  return 'conv_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)
}

export default App
