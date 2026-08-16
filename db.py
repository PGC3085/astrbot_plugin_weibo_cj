"""SQLite storage for fetched Weibo posts.

Keeps the 10 most recent posts per monitored UID so the WebUI can show the
latest post date and the test-push endpoint can resend the newest stored post
without hitting the Weibo API again.
"""

from __future__ import annotations

import asyncio
import json
import sqlite3
import threading
from pathlib import Path
from typing import Any

_DDL = """
CREATE TABLE IF NOT EXISTS weibo_posts (
    uid TEXT NOT NULL,
    post_id TEXT NOT NULL,
    bid TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT '',
    link TEXT NOT NULL DEFAULT '',
    image_urls_json TEXT NOT NULL DEFAULT '[]',
    fetched_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (uid, post_id)
);
CREATE INDEX IF NOT EXISTS idx_weibo_posts_uid_post
    ON weibo_posts (uid, post_id DESC);
"""


def _now() -> str:
    import datetime

    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


class WeiboDatabase:
    """Thread-safe SQLite store for the latest fetched Weibo posts.

    Args:
        db_path: Path of the SQLite file. Parent directory must exist.
    """

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self._lock = threading.RLock()
        self._conn: sqlite3.Connection | None = None

    def _ensure_conn_locked(self) -> sqlite3.Connection:
        """Open the connection if needed; caller must already hold ``_lock``."""
        if self._conn is None:
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
            self._conn = sqlite3.connect(
                str(self.db_path), timeout=30, check_same_thread=False
            )
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.executescript(_DDL)
            self._conn.commit()
        return self._conn

    def init(self) -> None:
        """Open the database and create tables (idempotent)."""
        with self._lock:
            self._ensure_conn_locked()

    def close(self) -> None:
        """Close the underlying connection (idempotent)."""
        with self._lock:
            if self._conn is not None:
                self._conn.close()
                self._conn = None

    @staticmethod
    def _normalize_post(post: dict[str, Any]) -> dict[str, str] | None:
        post_id = str(post.get("post_id") or post.get("_post_id") or "").strip()
        if not post_id:
            return None
        images = post.get("image_urls") or post.get("images") or []
        if not isinstance(images, list):
            images = []
        return {
            "uid": str(post.get("uid") or post.get("_uid") or "").strip(),
            "post_id": post_id,
            "bid": str(post.get("bid") or "").strip(),
            "username": str(post.get("username") or "").strip(),
            "text": str(post.get("text") or ""),
            "created_at": str(post.get("created_at") or ""),
            "link": str(post.get("link") or ""),
            "image_urls_json": json.dumps(
                [str(url) for url in images if url], ensure_ascii=False
            ),
            "fetched_at": _now(),
        }

    def _upsert_sync(self, uid: str, posts: list[dict[str, Any]]) -> int:
        stored = 0
        with self._lock:
            conn = self._ensure_conn_locked()
            try:
                for raw_post in posts:
                    row = self._normalize_post(raw_post)
                    if not row:
                        continue
                    if not row["uid"]:
                        row["uid"] = uid
                    conn.execute(
                        """
                        INSERT INTO weibo_posts (
                            uid, post_id, bid, username, text, created_at, link,
                            image_urls_json, fetched_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(uid, post_id) DO UPDATE SET
                            bid = excluded.bid,
                            username = excluded.username,
                            text = excluded.text,
                            created_at = excluded.created_at,
                            link = excluded.link,
                            image_urls_json = excluded.image_urls_json,
                            fetched_at = excluded.fetched_at
                        """,
                        (
                            row["uid"],
                            row["post_id"],
                            row["bid"],
                            row["username"],
                            row["text"],
                            row["created_at"],
                            row["link"],
                            row["image_urls_json"],
                            row["fetched_at"],
                        ),
                    )
                    stored += 1
                # Prune to the newest 10 posts per UID.
                conn.execute(
                    """
                    DELETE FROM weibo_posts
                    WHERE uid = ?
                      AND post_id NOT IN (
                          SELECT post_id FROM weibo_posts
                          WHERE uid = ?
                          ORDER BY CAST(post_id AS INTEGER) DESC
                          LIMIT 10
                      )
                    """,
                    (uid, uid),
                )
                conn.commit()
            except Exception:
                conn.rollback()
                raise
        return stored

    def _get_latest_sync(
        self, uid: str, limit: int = 10
    ) -> list[dict[str, Any]]:
        with self._lock:
            conn = self._ensure_conn_locked()
            rows = conn.execute(
                """
                SELECT uid, post_id, bid, username, text, created_at, link,
                       image_urls_json, fetched_at
                FROM weibo_posts
                WHERE uid = ?
                ORDER BY CAST(post_id AS INTEGER) DESC
                LIMIT ?
                """,
                (str(uid), max(1, min(int(limit), 50))),
            ).fetchall()
        result = []
        for row in rows:
            try:
                image_urls = json.loads(row[7] or "[]")
            except (TypeError, ValueError):
                image_urls = []
            result.append(
                {
                    "uid": row[0],
                    "post_id": row[1],
                    "bid": row[2],
                    "username": row[3],
                    "text": row[4],
                    "created_at": row[5],
                    "link": row[6],
                    "image_urls": image_urls,
                    "fetched_at": row[8],
                }
            )
        return result

    def _count_sync(self, uid: str) -> int:
        with self._lock:
            conn = self._ensure_conn_locked()
            row = conn.execute(
                "SELECT COUNT(*) FROM weibo_posts WHERE uid = ?", (str(uid),)
            ).fetchone()
        return int(row[0]) if row else 0

    async def upsert_posts(
        self, uid: str, posts: list[dict[str, Any]]
    ) -> int:
        """Store fetched posts (max 10 newest kept per UID).

        Returns:
            Number of rows written.
        """
        return await asyncio.to_thread(self._upsert_sync, uid, posts)

    async def get_latest_posts(
        self, uid: str, limit: int = 10
    ) -> list[dict[str, Any]]:
        """Return the newest stored posts for a UID."""
        return await asyncio.to_thread(self._get_latest_sync, uid, limit)

    async def get_latest_post(self, uid: str) -> dict[str, Any] | None:
        """Return the single newest stored post, if any."""
        posts = await self.get_latest_posts(uid, 1)
        return posts[0] if posts else None

    async def count(self, uid: str) -> int:
        """Return the number of stored posts for a UID."""
        return await asyncio.to_thread(self._count_sync, uid)
