from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest

from inspect_instance_recovery import inspect


class Recovery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name).resolve()
        self.home = base / "instances"
        self.home.mkdir()
        self.world = self.home / "bedrock-one"
        self.world.mkdir()
        self.db = base / "saved.db"
        info = self.world.stat()
        with closing(sqlite3.connect(self.db)) as db:
            db.executescript(
                "PRAGMA user_version=6; CREATE TABLE instances(id,directory,directory_dev,directory_ino);"
            )
            db.execute(
                "INSERT INTO instances VALUES(?,?,?,?)",
                (self.world.name, str(self.world), info.st_dev, info.st_ino),
            )
            db.commit()

    def test_clean_and_orphans(self):
        for sub in (".backups-world", ".retired-old"):
            (self.home / sub).mkdir()
        self.assertEqual(inspect(self.db, self.home), [])
        for sub in ("orphan", ".bds-partial"):
            (self.home / sub).mkdir()
        (self.home / "link").symlink_to(self.world)
        old = self.db.read_bytes()
        paths = sorted(self.home.iterdir())
        flags = inspect(self.db, self.home)
        self.assertEqual({f["entry"] for f in flags}, {"orphan", ".bds-partial", "link"})
        self.assertEqual(self.db.read_bytes(), old)
        self.assertEqual(sorted(self.home.iterdir()), paths)

    def test_replacement_and_missing(self):
        self.world.rename(self.home / ".retired-test")
        self.assertIn("missing", inspect(self.db, self.home)[0]["review"])
        self.world.mkdir()
        self.assertIn("mismatch", inspect(self.db, self.home)[0]["review"])

    def test_refuse_sidecars_and_symlinks(self):
        alias = self.db.with_name("alias")
        alias.symlink_to(self.db)
        with self.assertRaises(ValueError):
            inspect(alias, self.home)
        Path(str(self.db) + "-wal").touch()
        with self.assertRaises(ValueError):
            inspect(self.db, self.home)


if __name__ == "__main__":
    unittest.main()
