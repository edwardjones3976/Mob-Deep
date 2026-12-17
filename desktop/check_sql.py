"""Run against the shipped schema, query and Portable catalog using only Python 3."""
import json
import sqlite3
from pathlib import Path


def check(schema, search, catalog):
    db = sqlite3.connect(":memory:")
    db.executescript(schema)
    assert db.execute("PRAGMA foreign_keys").fetchone() == (1,)
    assert db.execute("PRAGMA user_version").fetchone() == (1,)
    for _ in range(2):
        db.executemany("INSERT OR IGNORE INTO refs(id,body,builtin) VALUES(?,?,1)",
                       [(r["id"], json.dumps(r)) for r in catalog["items"]])
    db.commit()

    def find(q="", kind="", platform="", board=None, limit=50, offset=0):
        params = (q, kind, platform, json.dumps(board) if board is not None else None,
                  limit, offset)
        return [json.loads(row[0])["id"] for row in db.execute(search, params)]

    assert db.execute("SELECT count(*) FROM terms").fetchone() == (36,)
    assert len(find()) == 36
    assert [len(find(kind=k)) for k in ("screen", "flow", "section")] == [26, 4, 6]
    assert len(find('"onboard"*', "flow")) == 2
    assert find('"mobile"* AND "checkout"*', "flow") == ["shop"]
    assert len(find(platform="web", kind="section")) == 6
    assert find(limit=7) + find(offset=7) == find()
    for board in catalog["boards"]:
        assert set(find(board=board["ids"])) == set(board["ids"])
    ids = {r["id"] for r in catalog["items"] if r["kind"] != "flow"}
    assert len(ids) == 32
    assert all(f["key"] in ids for r in catalog["items"] for f in r["frames"])
    test = {**catalog["items"][0], "id":"u"+"1"*36, "title":"Quietfixture"}
    db.execute("INSERT INTO refs(id,body) VALUES(?,?)", (test["id"], json.dumps(test)))
    db.execute("INSERT INTO pictures VALUES(?,1,?,?)", (test["id"], b"test", b"preview"))
    db.commit()
    term = '"quietfixture"*'
    assert find(term) == []
    db.execute("UPDATE refs SET shared=1 WHERE builtin=0")
    assert find(term) == [test["id"]]
    db.rollback()
    assert find(term) == []
    db.execute("DELETE FROM refs WHERE builtin=0")
    assert db.execute("SELECT count(*) FROM pictures").fetchone() == (0,)
    assert db.execute("SELECT count(*) FROM terms").fetchone() == (36,)
    db.commit()
    db.execute("PRAGMA query_only=ON")
    assert find(term) == [] and len(find()) == 36
    try:
        db.execute("DELETE FROM refs")
    except sqlite3.OperationalError as exc:
        assert "readonly" in str(exc)
    else:
        raise AssertionError("query-only connection allowed a write")
    db.close()
    print("PASS | SQLite", sqlite3.sqlite_version, "| catalog, FTS, filters, pagination, visibility, rollback, deletion, read-only")


if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    page = (root.parent / "Mob-Deep Portable.html").read_text(encoding="utf-8")
    seed = page.split('<script id="catalog" type="application/json">')[1].split('</script>')[0]
    check((root/"schema.sql").read_text(), (root/"search.sql").read_text(), json.loads(seed))
