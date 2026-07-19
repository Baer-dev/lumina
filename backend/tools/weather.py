"""Weather — the SECOND tool, and Lumina's first reach OUTSIDE the machine.

Tier-2 of the API ladder: a public API (Open-Meteo), no key, no account. This
tool only runs when the user has consented (the Settings toggle — OFF by
default). Everything else about Lumina stays local; this one feature phones
out, and the user explicitly turned it on. That consent beat IS the lesson.

Facts are fetched and computed in CODE (the AXIOM rule): temperature, wind,
and a plain-words condition from the WMO weather code. The model never invents
weather; someday the brief will VOICE these code-fetched facts.

No new dependencies — stdlib urllib. Responses cached ~30 minutes so the
Today room can render freely without hammering a free public service."""

import json
import time
import urllib.parse
import urllib.request

GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"

# WMO weather interpretation codes → plain words.
WMO_CODES = {
    0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "overcast",
    45: "foggy", 48: "icy fog",
    51: "light drizzle", 53: "drizzle", 55: "heavy drizzle",
    56: "freezing drizzle", 57: "freezing drizzle",
    61: "light rain", 63: "rain", 65: "heavy rain",
    66: "freezing rain", 67: "freezing rain",
    71: "light snow", 73: "snow", 75: "heavy snow",
    77: "snow grains",
    80: "light showers", 81: "showers", 82: "heavy showers",
    85: "snow showers", 86: "heavy snow showers",
    95: "thunderstorms", 96: "thunderstorms with hail", 99: "thunderstorms with hail",
}

# In-memory cache: {key: (timestamp, data)}. 30 minutes.
_cache: dict = {}
CACHE_SECONDS = 30 * 60


def _get_json(url: str, timeout: int = 8) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "Lumina/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def geocode(place: str) -> dict | None:
    """Resolve a place name ('Carbondale, CO') to coordinates. Returns
    {name, admin1, country, latitude, longitude} or None if not found."""
    place = (place or "").strip()
    if not place:
        return None
    # The geocoder matches on the town name; a trailing region ("', CO'")
    # narrows AFTER search, so query on the first comma-part and filter.
    parts = [p.strip() for p in place.split(",")]
    query = urllib.parse.urlencode({"name": parts[0], "count": 10})
    try:
        data = _get_json(f"{GEOCODE_URL}?{query}")
    except Exception as e:
        print(f"[lumina] geocoding failed: {e}")
        return None
    results = data.get("results") or []
    if not results:
        return None
    # If the user gave a region hint, prefer matches whose admin1/country agree.
    if len(parts) > 1:
        hint = parts[1].lower()
        for r in results:
            hay = " ".join(str(r.get(k, "")) for k in ("admin1", "admin1_id", "country", "country_code")).lower()
            if hint in hay:
                results = [r]
                break
    r = results[0]
    return {
        "name": r.get("name"),
        "admin1": r.get("admin1", ""),
        "country": r.get("country", ""),
        "latitude": r.get("latitude"),
        "longitude": r.get("longitude"),
    }


def current(latitude: float, longitude: float, unit: str = "fahrenheit") -> dict | None:
    """Current conditions at coordinates. Cached ~30 min. Returns
    {temperature, feels_like, wind, condition, code, unit} or None on failure."""
    unit = "celsius" if unit == "celsius" else "fahrenheit"
    key = f"{round(latitude, 3)},{round(longitude, 3)},{unit}"
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]

    query = urllib.parse.urlencode({
        "latitude": latitude,
        "longitude": longitude,
        "current": "temperature_2m,apparent_temperature,weather_code,wind_speed_10m",
        "temperature_unit": unit,
        "wind_speed_unit": "mph" if unit == "fahrenheit" else "kmh",
    })
    try:
        data = _get_json(f"{FORECAST_URL}?{query}")
    except Exception as e:
        print(f"[lumina] weather fetch failed: {e}")
        return None
    cur = data.get("current") or {}
    if "temperature_2m" not in cur:
        return None
    code = cur.get("weather_code")
    result = {
        "temperature": round(cur["temperature_2m"]),
        "feels_like": round(cur.get("apparent_temperature", cur["temperature_2m"])),
        "wind": round(cur.get("wind_speed_10m", 0)),
        "condition": WMO_CODES.get(code, "…"),
        "code": code,
        "unit": "°C" if unit == "celsius" else "°F",
    }
    _cache[key] = (time.time(), result)
    return result
