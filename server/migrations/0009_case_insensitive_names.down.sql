-- Merged names stay merged: the up kept no record of which spellings it folded together.
DROP INDEX tags_user_lower_name_key;
DROP INDEX categories_user_lower_name_key;

ALTER TABLE categories ADD CONSTRAINT categories_user_id_name_key UNIQUE (user_id, name);
ALTER TABLE tags ADD CONSTRAINT tags_user_id_name_key UNIQUE (user_id, name);
