from contextlib import contextmanager
from pathlib import Path
import os
import sqlite3


class Database:
    def __init__(self, path: str | Path):
        self.path = Path(path)

    def initialize(self, *schemas: str) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(self.path, os.O_CREAT | os.O_RDWR, 0o600)
        os.close(fd)
        with self._connection() as conn:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript("BEGIN IMMEDIATE;\n" + "\n".join(schemas) + "\nCOMMIT;")

    @contextmanager
    def _connection(self):
        conn = sqlite3.connect(self.path, timeout=20, isolation_level=None)
        try:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys = ON")
            yield conn
        finally:
            conn.close()

    @contextmanager
    def _transaction(self, statement: str):
        with self._connection() as conn:
            conn.execute(statement)
            try:
                yield conn
                conn.commit()
            except BaseException:
                conn.rollback()
                raise

    def read(self):
        return self._transaction("BEGIN")

    def write(self):
        return self._transaction("BEGIN IMMEDIATE")
