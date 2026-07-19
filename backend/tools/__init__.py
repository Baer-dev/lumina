"""Lumina's tools layer — each tool is a bounded set of functions the app (and
eventually the model) can use on the user's behalf. Tools own their storage,
compute their own facts in CODE (never the model), and keep everything in
plain, human-readable files under ~/YourAI/ — the glass-box, always."""
