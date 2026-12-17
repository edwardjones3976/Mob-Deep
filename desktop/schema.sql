PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS library (
    singleton INTEGER PRIMARY KEY CHECK (singleton=1),
    rev INTEGER NOT NULL,
    prefs TEXT NOT NULL CHECK(json_valid(prefs))
);
CREATE TABLE IF NOT EXISTS refs (
    id TEXT PRIMARY KEY, body TEXT NOT NULL CHECK(json_valid(body)),
    builtin INTEGER NOT NULL DEFAULT 0, shared INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS pictures (
    id TEXT NOT NULL REFERENCES refs(id) ON DELETE CASCADE,
    step INTEGER NOT NULL CHECK (step BETWEEN 1 AND 12),
    original BLOB, preview BLOB NOT NULL,
    PRIMARY KEY(id,step)
);
CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts5(id UNINDEXED, title, tags, detail, tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS refs_remove AFTER DELETE ON refs BEGIN
    DELETE FROM terms WHERE id=old.id;
END;
CREATE TRIGGER IF NOT EXISTS refs_index AFTER INSERT ON refs BEGIN
    INSERT INTO terms(id,title,tags,detail)
    VALUES(new.id, json_extract(new.body,'$.title'),
    (SELECT group_concat(value,' ') FROM json_each(new.body,'$.tags')),
    json_extract(new.body,'$.kind')||'s '||json_extract(new.body,'$.platform')||' '||
    json_extract(new.body,'$.description')||' '||
    (SELECT group_concat(json_extract(value,'$.title'),' ') FROM json_each(new.body,'$.frames')));
END;
PRAGMA user_version = 1;
