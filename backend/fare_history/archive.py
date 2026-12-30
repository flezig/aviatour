"""Append-only SQLite archive. Read operations use a consistent, read-only transaction."""
from contextlib import contextmanager, suppress
from datetime import UTC, date, datetime
from pathlib import Path
import sqlite3
import zlib

from pydantic import TypeAdapter

from .source import Fare, Snapshot


FARES = TypeAdapter(tuple[Fare, ...])
_SCHEMA = """
CREATE TABLE snapshots (
    route TEXT NOT NULL, month TEXT NOT NULL, day TEXT NOT NULL,
    received TEXT NOT NULL, imported TEXT NOT NULL,
    incomplete INTEGER NOT NULL, excluded INTEGER NOT NULL, count INTEGER NOT NULL,
    fares BLOB NOT NULL,
    PRIMARY KEY (month, route, day, received)
) WITHOUT ROWID
"""


@contextmanager
def archive(path: Path, *, write: bool = False):
    path = path.expanduser().absolute()
    if write:
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with suppress(FileExistsError):
            path.touch(mode=0o600, exist_ok=False)
    mode = "rw" if write else "ro"
    db = sqlite3.connect(f"{path.as_uri()}?mode={mode}", uri=True, timeout=15)
    try:
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version == 0 and write and not db.execute("SELECT 1 FROM sqlite_master").fetchone():
            db.execute(_SCHEMA)
            db.execute("PRAGMA user_version=1")
        elif version != 1:
            raise ValueError("Неизвестный формат базы наблюдений")
        yield db
        db.commit()
    finally:
        db.close()  # Rolls back the entire import on error.


def save(db: sqlite3.Connection, snapshot: Snapshot) -> bool:
    key = (snapshot.month, snapshot.route, snapshot.day.isoformat(),
           snapshot.received.astimezone(UTC).isoformat(timespec="microseconds"))
    raw = FARES.dump_json(snapshot.fares)
    row = db.execute(
        "SELECT incomplete, excluded, fares FROM snapshots WHERE month=? AND route=? AND day=? AND received=?",
        key,
    ).fetchone()
    if row:
        stored = zlib.decompress(row[2])
        # Older archives omitted duration_to. Reimporting the original response must
        # neither change the old measurements nor suppress conflicts in newer ones.
        same = stored == raw or stored == FARES.dump_json(snapshot.fares, exclude={"__all__": {"duration_to"}})
        if (row[0], row[1]) != (snapshot.incomplete, snapshot.excluded) or not same:
            raise ValueError("Два разных ответа с одной меткой времени")
        return False
    db.execute(
        """INSERT INTO snapshots(month,route,day,received,imported,incomplete,excluded,count,fares)
           VALUES(?,?,?,?,?,?,?,?,?)""",
        (*key, datetime.now(UTC).isoformat(), snapshot.incomplete, snapshot.excluded,
         len(snapshot.fares), zlib.compress(raw)),
    )
    return True


def available_days(db: sqlite3.Connection, month: str, until: date) -> list[date]:
    return [date.fromisoformat(day) for day, in db.execute(
        "SELECT DISTINCT day FROM snapshots WHERE month=? AND day<=? ORDER BY day",
        (month, until.isoformat()),
    )]


def load(db: sqlite3.Connection, month: str, route: str, day: date, *,
         until: datetime | None = None, offset: int = 0) -> Snapshot | None:
    # Latest response for the day wins even if incomplete. No fallback to a stale price.
    cutoff = until.astimezone(UTC).isoformat(timespec="microseconds") if until else None
    row = db.execute(
        """SELECT received,incomplete,excluded,fares FROM snapshots
           WHERE month=? AND route=? AND day=? AND (? IS NULL OR received<=?)
           ORDER BY received DESC LIMIT 1 OFFSET ?""",
        (month, route, day.isoformat(), cutoff, cutoff, offset),
    ).fetchone()
    if not row:
        return None
    return Snapshot(route, month, datetime.fromisoformat(row[0]), bool(row[1]), row[2],
                    FARES.validate_json(zlib.decompress(row[3])))
