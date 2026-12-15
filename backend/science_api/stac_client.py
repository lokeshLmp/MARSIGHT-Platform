"""Small synchronous client for the USGS Astrogeology STAC API with bounded TTL caching."""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from typing import Any, Optional
from urllib.parse import quote

import httpx

from .config import Settings


class StacUnavailable(Exception):
    """The STAC service could not be reached or returned an unusable response."""


class _BoundedTtlCache:
    """Thread-safe bounded LRU+TTL cache to curb upstream STAC load on rapid viewport pans."""

    def __init__(self, max_entries: int, ttl_sec: float):
        self._max_entries = max(1, int(max_entries))
        self._ttl_sec = max(0.0, float(ttl_sec))
        self._lock = threading.Lock()
        self._store: OrderedDict[tuple[Any, ...], tuple[float, dict[str, Any]]] = OrderedDict()
        self.hits = 0
        self.misses = 0

    def get(self, key: tuple[Any, ...]) -> Optional[dict[str, Any]]:
        if self._ttl_sec <= 0:
            return None
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                self.misses += 1
                return None
            expires_at, value = entry
            if now >= expires_at:
                del self._store[key]
                self.misses += 1
                return None
            self._store.move_to_end(key)
            self.hits += 1
            return value

    def set(self, key: tuple[Any, ...], value: dict[str, Any]) -> None:
        if self._ttl_sec <= 0:
            return
        expires_at = time.monotonic() + self._ttl_sec
        with self._lock:
            if key in self._store:
                self._store.move_to_end(key)
            self._store[key] = (expires_at, value)
            while len(self._store) > self._max_entries:
                self._store.popitem(last=False)

    def __len__(self) -> int:
        with self._lock:
            return len(self._store)


class StacClient:
    def __init__(self, settings: Settings, client: Optional[httpx.Client] = None):
        self.base_url = settings.stac_url.rstrip("/")
        self._client = client or httpx.Client(
            timeout=httpx.Timeout(settings.stac_read_timeout, connect=settings.stac_connect_timeout),
            headers={"User-Agent": settings.user_agent, "Accept": "application/json"},
            follow_redirects=True,
        )
        self._search_cache = _BoundedTtlCache(settings.stac_cache_max_entries, settings.stac_cache_ttl_sec)
        self._item_cache = _BoundedTtlCache(max(32, settings.stac_cache_max_entries // 2), settings.stac_cache_ttl_sec)

    def close(self) -> None:
        self._client.close()

    def cache_stats(self) -> dict[str, int]:
        return {
            "search_entries": len(self._search_cache),
            "search_hits": self._search_cache.hits,
            "search_misses": self._search_cache.misses,
            "item_entries": len(self._item_cache),
            "item_hits": self._item_cache.hits,
            "item_misses": self._item_cache.misses,
        }

    def item_url(self, collection: str, item_id: str) -> str:
        return f"{self.base_url}/collections/{quote(collection, safe='')}/items/{quote(item_id, safe='')}"

    def _get_json(self, url: str, params: Optional[dict[str, Any]] = None) -> Optional[dict[str, Any]]:
        try:
            response = self._client.get(url, params=params)
        except httpx.TimeoutException as exc:
            raise StacUnavailable("STAC request timed out") from exc
        except httpx.HTTPError as exc:
            raise StacUnavailable(f"STAC request failed ({type(exc).__name__})") from exc
        if response.status_code == 404:
            return None
        if response.status_code >= 400:
            raise StacUnavailable(f"STAC returned HTTP {response.status_code}")
        try:
            data = response.json()
        except ValueError as exc:
            raise StacUnavailable("STAC returned a non-JSON response") from exc
        if not isinstance(data, dict):
            raise StacUnavailable("STAC returned an unexpected JSON shape")
        return data

    def search(self, collection: str, bbox: list[float], limit: int, page: int = 1) -> dict[str, Any]:
        """Bounding-box search in one collection with bounded TTL caching."""
        bbox_key = tuple(round(float(v), 5) for v in bbox)
        cache_key = (collection, bbox_key, int(limit), int(page))
        cached = self._search_cache.get(cache_key)
        if cached is not None:
            return cached

        params: dict[str, Any] = {
            "collections": collection,
            "bbox": ",".join(f"{v:g}" for v in bbox),
            "limit": limit,
        }
        if page > 1:
            params["page"] = page
        data = self._get_json(f"{self.base_url}/search", params=params)
        if data is None or "features" not in data:
            raise StacUnavailable("STAC search returned no feature list")
        if not isinstance(data["features"], list):
            raise StacUnavailable("STAC search returned an invalid feature list")
        self._search_cache.set(cache_key, data)
        return data

    def get_item(self, collection: str, item_id: str) -> Optional[dict[str, Any]]:
        """Fetch one item, or None if it does not exist in that collection."""
        cache_key = (collection, item_id)
        cached = self._item_cache.get(cache_key)
        if cached is not None:
            return cached
        item = self._get_json(self.item_url(collection, item_id))
        if item is not None:
            self._item_cache.set(cache_key, item)
        return item
