"""Read-only reconciliation of a consistent schema-6 SQLite backup and the offline instance root."""

import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import sys

INSTANCE = re.compile(r"[a-z0-9][a-z0-9_-]{0,62}")


def inspect(snapshot, root):
    for path in (snapshot, root):
        if not path.is_absolute() or path != path.resolve(strict=True):
            raise ValueError("Use absolute paths without symlinks")
    if not snapshot.is_file() or not root.is_dir() or root == Path("/"):
        raise ValueError("Provide a standalone database backup and its instance root")
    if any(os.path.lexists(str(snapshot) + s) for s in ("-wal", "-shm", "-journal")):
        raise ValueError("A standalone, consistent database backup is required")
    # immutable=1 is appropriate only for a closed, standalone backup.
    with closing(sqlite3.connect(snapshot.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        if db.execute("PRAGMA user_version").fetchone() != (6,):
            raise ValueError("Expected TonimPanel schema 6")
        if db.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("Database integrity check failed")
        rows = {}
        for name, folder, dev, ino in db.execute(
            "SELECT id,directory,directory_dev,directory_ino FROM instances"
        ):
            if not isinstance(name, str) or not INSTANCE.fullmatch(name):
                raise ValueError("Invalid instance identity")
            rows[name] = (folder, dev, ino)

    findings = []

    def flag(name, reason):
        findings.append({"entry": name, "review": reason})

    # Only descend by name in the database comparison. Never open world files
    # or follow a filesystem location stored in a row.
    for item in sorted(root.iterdir()):
        name = item.name
        if name.startswith(".bds-"):
            flag(name, "unfinished staging entry")
            continue
        if name.startswith((".retired-", ".backups-")):
            continue
        entry = rows.pop(name, None)
        info = item.lstat()
        if not stat.S_ISDIR(info.st_mode):
            flag(name, "unexpected entry or link")
        elif entry is None:
            flag(name, "unregistered directory")
        elif entry != (str(item), info.st_dev, info.st_ino):
            flag(name, "registered path or filesystem identity mismatch")
    for name, (folder, _, _) in sorted(rows.items()):
        if folder is not None:
            flag(name, "registered directory missing")
    return findings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--snapshot", type=Path, required=True, help="closed SQLite backup, never a live DB"
    )
    parser.add_argument(
        "--instances", type=Path, required=True, help="original instance root with writers stopped"
    )
    args = parser.parse_args()
    try:
        findings = inspect(args.snapshot, args.instances)
    except (ValueError, RuntimeError, OSError, sqlite3.Error) as err:
        print("Inventory inconclusive. No changes made.", type(err).__name__, file=sys.stderr)
        return 2
    print(json.dumps({"findings": findings}, indent=2))
    return 1 if findings else 0


if __name__ == "__main__":
    raise SystemExit(main())
