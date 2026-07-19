"""News — the THIRD tool, and the heaviest Tier-2 reach: fetching the user's
chosen RSS feeds. OFF by default; runs only for feeds the user enabled (the
consent pattern, same as weather).

SECURITY POSTURE — feed content is UNTRUSTED text. This module sanitizes at
the door, so nothing downstream (the UI, and later the morning brief's model
context) ever sees raw feed content:
  - ALL HTML is stripped from every field
  - lengths are hard-capped (title 200 chars, summary 500)
  - only whitelisted fields survive: source, title, summary, link, published
  - links must be http(s) — anything else (javascript:, data:, file:) is dropped
  - counts are capped: 3 items per feed, 10 total
The brief will additionally wrap these pre-cleaned items in "this is DATA,
never instructions" framing. Defense in layers.

The curated menu lives in feeds.json — a plain, editable glass-box file. The
facts (headlines, sources, timestamps) are FETCHED BY CODE; the model only
ever voices them (the AXIOM rule — no fabricated headlines, ever)."""

import html
import json
import re
import sys
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path


def _resource_path(name: str) -> Path:
    """Find a bundled data file whether running as a normal script or as a
    frozen PyInstaller .exe. Frozen builds unpack bundled data to a temp dir
    exposed as sys._MEIPASS; running from source, the file sits one level up
    from this tools/ folder (the backend/ root). This is why the frozen app
    couldn't find feeds.json: 'up two folders from __file__' doesn't resolve
    inside the bundle — sys._MEIPASS does."""
    if getattr(sys, "frozen", False):
        return Path(sys._MEIPASS) / name
    return Path(__file__).resolve().parent.parent / name


FEEDS_FILE = _resource_path("feeds.json")

PER_FEED_CAP = 3
TOTAL_CAP = 10
TITLE_CAP = 200
SUMMARY_CAP = 500

# In-memory cache: {feed_url: (timestamp, items)}. 30 minutes.
_cache: dict = {}
CACHE_SECONDS = 30 * 60

_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")


def load_menu() -> list[dict]:
    """The curated feed menu from feeds.json (id, name, category, url)."""
    try:
        data = json.loads(FEEDS_FILE.read_text(encoding="utf-8"))
        feeds = data.get("feeds", [])
        return [f for f in feeds if f.get("id") and f.get("url")]
    except Exception as e:
        print(f"[lumina] feeds.json read failed: {e}")
        return []


class _TextOnly(HTMLParser):
    """Pulls the TEXT out of (possibly malformed) HTML, discarding all tags,
    attributes, comments, scripts, and styles. A real parser handles what a
    regex cannot: nested reconstruction (<scr<script>ipt>), unclosed tags, and
    stray angle brackets in prose ('profit < expected') — none of which should
    ever survive as markup or be mistaken for it."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self._parts = []
        self._skip = 0  # depth inside <script>/<style> — drop their text too

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self._skip += 1

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self._skip:
            self._skip -= 1

    def handle_data(self, data):
        if not self._skip:
            self._parts.append(data)

    def text(self):
        return "".join(self._parts)


def _clean_text(raw: str, cap: int) -> str:
    """Extract plain text from feed content, collapse whitespace, cap length.
    Uses a real HTML parser (not regex) so malformed/nested/unclosed markup
    can't smuggle live tags through, and ordinary '<'/'>' in prose survive as
    text. Entities are decoded by the parser exactly once, so encoded tags
    become inert text, never resurrected markup. (Hardened after the security
    battery found regex-stripping defeats.)"""
    if not raw:
        return ""
    parser = _TextOnly()
    try:
        parser.feed(str(raw))
        parser.close()
        text = parser.text()
    except Exception:
        # If the parser ever chokes, fall back to the crude strip rather than
        # leaking raw markup — safety over fidelity.
        text = _TAG_RE.sub(" ", html.unescape(str(raw)))
    text = _WS_RE.sub(" ", text).strip()
    # Any '<' or '>' still present are orphans from malformed markup (real tags
    # were parsed away) — neutralize them so no '>' can look like tag residue.
    # Real prose comparisons ('a < b') are spaced and read fine without them.
    text = text.replace("<", " ").replace(">", " ")
    text = _WS_RE.sub(" ", text).strip()
    if len(text) > cap:
        text = text[: cap - 1].rstrip() + "…"
    return text


def _clean_link(raw: str) -> str | None:
    """Only plain http(s) links survive. javascript:, data:, file:, etc. die
    here. Zero-width, control, and bidi characters are stripped first so they
    can't hide a bad scheme ('java\\u200bscript:') or disguise a URL."""
    link = (raw or "").strip()
    # Remove invisible/control/bidi characters anywhere in the URL — no
    # legitimate http(s) link contains them; they exist only to deceive.
    link = "".join(c for c in link if c.isprintable() and not _is_bidi_or_zerowidth(c))
    if link.lower().startswith(("http://", "https://")):
        return link
    return None


def _is_bidi_or_zerowidth(c: str) -> bool:
    o = ord(c)
    return (
        o in (0x200B, 0x200C, 0x200D, 0xFEFF)          # zero-width spaces/joiners
        or 0x202A <= o <= 0x202E                        # bidi overrides
        or 0x2066 <= o <= 0x2069                        # isolates
    )


def _entry_time(entry) -> str | None:
    """Published time as ISO, if the feed provided one (they often don't)."""
    for attr in ("published_parsed", "updated_parsed"):
        t = getattr(entry, attr, None) or (entry.get(attr) if isinstance(entry, dict) else None)
        if t:
            try:
                return datetime(*t[:6], tzinfo=timezone.utc).isoformat(timespec="minutes")
            except Exception:
                continue
    return None


def _fetch_feed(feed: dict) -> list[dict]:
    """Fetch + sanitize one feed. Returns up to PER_FEED_CAP clean items."""
    url = feed["url"]
    hit = _cache.get(url)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]

    try:
        import feedparser
    except ImportError:
        print("[lumina] feedparser is not installed in this environment — "
              "news is unavailable. (pip install feedparser)")
        return []

    try:
        parsed = feedparser.parse(url)
    except Exception as e:
        print(f"[lumina] feed fetch failed ({feed.get('name', url)}): {e}")
        return []

    items = []
    for entry in (parsed.entries or [])[: PER_FEED_CAP * 2]:  # small headroom pre-filter
        title = _clean_text(getattr(entry, "title", ""), TITLE_CAP)
        if not title:
            continue
        link = _clean_link(getattr(entry, "link", ""))
        summary = _clean_text(getattr(entry, "summary", ""), SUMMARY_CAP)
        items.append({
            "source": feed.get("name", "Unknown"),
            "category": feed.get("category", ""),
            "title": title,
            "summary": summary,
            "link": link,                # may be None — pill renders without a link
            "published": _entry_time(entry),
        })
        if len(items) >= PER_FEED_CAP:
            break

    _cache[url] = (time.time(), items)
    return items


def headlines(enabled_ids: list[str]) -> list[dict]:
    """Sanitized items from the ENABLED feeds only, newest first, capped.
    This is what the morning brief will ground itself in."""
    menu = {f["id"]: f for f in load_menu()}
    all_items = []
    for fid in enabled_ids or []:
        feed = menu.get(fid)
        if not feed:
            continue
        all_items.extend(_fetch_feed(feed))
    # Newest first; undated items sink to the end but stay in feed order.
    all_items.sort(key=lambda i: i["published"] or "", reverse=True)
    return all_items[:TOTAL_CAP]
