SELECT r.body
FROM refs AS r
WHERE (r.builtin=1 OR r.shared=1)
  AND (?1='' OR r.id IN (SELECT id FROM terms WHERE terms MATCH ?1))
  AND (?2='' OR json_extract(r.body,'$.kind')=?2)
  AND (?3='' OR json_extract(r.body,'$.platform')=?3)
  AND (?4 IS NULL OR r.id IN (SELECT value FROM json_each(?4)))
ORDER BY r.builtin, r.rowid DESC
LIMIT ?5 OFFSET ?6
