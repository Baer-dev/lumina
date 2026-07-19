/* The rooms, in nav order. This is the SINGLE source of truth — the nav
   pill and the room-renderer both read from here, so adding/renaming a room is
   a one-place change. Dot colors: Chat·gold / Today·lavender / Tune·sage /
   Memory·dusty-blue / Library·charcoal / Settings·terracotta.

   Dots reference the palette variables in index.css (census 7/5: every
   identity color is defined exactly once; NavPill applies these through the
   --dot-color custom property, and var() strings resolve there natively). */

export const ROOMS = [
  { id: 'chat',     label: 'Chat',     dot: 'var(--gold)' },
  { id: 'today',    label: 'Today',    dot: 'var(--lavender)' },
  { id: 'tune',     label: 'Tune',     dot: 'var(--sage)' },
  { id: 'memory',   label: 'Memory',   dot: 'var(--dusty-blue)' },
  { id: 'library',  label: 'Library',  dot: 'var(--charcoal-soft)' },
  { id: 'settings', label: 'Settings', dot: 'var(--terracotta)' },
]
