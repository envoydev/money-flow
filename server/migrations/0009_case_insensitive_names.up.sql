-- lower() must fold Cyrillic and accented Latin, or merging by it would keep case twins apart.
DO $$
BEGIN
    IF lower('ҐЄІЇ') <> 'ґєії' OR lower('ÀB') <> 'àb' THEN
        RAISE EXCEPTION 'this database does not lowercase Cyrillic or accented Latin letters';
    END IF;
END $$;

CREATE TEMPORARY TABLE sheet_blocks (name TEXT PRIMARY KEY) ON COMMIT DROP;
INSERT INTO sheet_blocks (name) VALUES
    ('income'), ('carry_over'), ('mandatory'), ('planned'), ('subscriptions'),
    ('daily'), ('personal'), ('apartment'), ('cash_ledger');

-- The winner of each case group: the sheet spelling, else the most-used spelling, else the oldest row.
CREATE TEMPORARY TABLE category_losers ON COMMIT DROP AS
WITH ranked AS (
    SELECT c.id, c.user_id, lower(c.name) AS folded,
           EXISTS (SELECT 1 FROM sheet_blocks AS b WHERE b.name = c.name) AS sheet_spelling,
           (SELECT count(*) FROM records AS r WHERE r.user_id = c.user_id AND r.category_id = c.id) AS uses
      FROM categories AS c
), winners AS (
    SELECT DISTINCT ON (user_id, folded) user_id, folded, id AS winner_id
      FROM ranked
     ORDER BY user_id, folded, sheet_spelling DESC, uses DESC, id
)
SELECT r.id AS loser_id, w.winner_id
  FROM ranked AS r JOIN winners AS w USING (user_id, folded)
 WHERE r.id <> w.winner_id;

UPDATE records AS r SET category_id = l.winner_id
  FROM category_losers AS l
 WHERE r.category_id = l.loser_id;

DELETE FROM categories WHERE id IN (SELECT loser_id FROM category_losers);

CREATE TEMPORARY TABLE tag_losers ON COMMIT DROP AS
WITH ranked AS (
    SELECT t.id, t.user_id, lower(t.name) AS folded,
           EXISTS (SELECT 1 FROM sheet_blocks AS b WHERE b.name = t.name) AS sheet_spelling,
           (SELECT count(*) FROM record_tags AS rt WHERE rt.user_id = t.user_id AND rt.tag_id = t.id) AS uses
      FROM tags AS t
), winners AS (
    SELECT DISTINCT ON (user_id, folded) user_id, folded, id AS winner_id
      FROM ranked
     ORDER BY user_id, folded, sheet_spelling DESC, uses DESC, id
)
SELECT r.id AS loser_id, w.winner_id
  FROM ranked AS r JOIN winners AS w USING (user_id, folded)
 WHERE r.id <> w.winner_id;

INSERT INTO record_tags (user_id, record_id, tag_id)
SELECT DISTINCT rt.user_id, rt.record_id, l.winner_id
  FROM record_tags AS rt JOIN tag_losers AS l ON l.loser_id = rt.tag_id
ON CONFLICT DO NOTHING;

-- The losers' links go with them (ON DELETE CASCADE).
DELETE FROM tags WHERE id IN (SELECT loser_id FROM tag_losers);

UPDATE categories AS c SET name = b.name, updated_at = now(), version = c.version + 1
  FROM sheet_blocks AS b
 WHERE lower(c.name) = b.name AND c.name <> b.name;

UPDATE tags AS t SET name = b.name, updated_at = now(), version = t.version + 1
  FROM sheet_blocks AS b
 WHERE lower(t.name) = b.name AND t.name <> b.name;

DO $$
DECLARE
    target TEXT;
    constraint_name TEXT;
BEGIN
    FOREACH target IN ARRAY ARRAY['categories', 'tags'] LOOP
        SELECT con.conname INTO STRICT constraint_name
          FROM pg_constraint AS con
         WHERE con.conrelid = target::regclass
           AND con.contype = 'u'
           AND con.conkey = ARRAY[
                 (SELECT attnum FROM pg_attribute WHERE attrelid = target::regclass AND attname = 'user_id'),
                 (SELECT attnum FROM pg_attribute WHERE attrelid = target::regclass AND attname = 'name')
               ]::smallint[];
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', target, constraint_name);
    END LOOP;
END $$;

CREATE UNIQUE INDEX categories_user_lower_name_key ON categories (user_id, lower(name));
CREATE UNIQUE INDEX tags_user_lower_name_key ON tags (user_id, lower(name));
