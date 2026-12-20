-- Search finds an idea or a build by the names of its model files: the file's name ("Pepparkakslada-kompakt-lock.3mf")
-- and the objects inside it ("Bandörhängen"). Often a file's name is the only place a model's own name appears.
--
-- No new column (FTS5 can't add one without a rebuild): the words go into `printed`, the column of the names a print
-- had at the printer. Its weight (6) is what a file name should have: under a title (8), level with a print's name. The
-- tokenizer already splits "-", "_" and "." into words and folds accents; the extension is cut off here so that "3mf"
-- doesn't find everything. camelCase is not split (SQLite has no regex): "HouseSnowglobe" stays one word.
--
-- A build's row holds the words of its own files and of every live attempt's; an attempt's row those of its own.
-- A file counts while it is not removed (soft delete), so removing hides it and restoring finds it again. A removed
-- attempt's own row keeps its files' words; its build's row leaves them out until it is restored.
-- One simple view for each table, not a UNION: SQLite flattens these, so a lookup by item_id or attempt_id uses the
-- table's index instead of reading every file on every write. An attempt's view doesn't look at the attempt's
-- deleted_at: its own row keeps its file words while it is removed (the build's row leaves them out, below).
CREATE VIEW `search_item_file_words` AS
SELECT f.item_id AS item_id, f.id AS file_id,
	trim(
		CASE
			WHEN lower(f.name) LIKE '%.gcode.3mf' THEN substr(f.name, 1, length(f.name) - 10)
			WHEN lower(f.name) LIKE '%.3mf' OR lower(f.name) LIKE '%.stl' THEN substr(f.name, 1, length(f.name) - 4)
			ELSE f.name
		END || ' ' ||
		-- A value that isn't JSON loses only its own object words, never a write.
		CASE WHEN json_valid(f.objects) THEN coalesce((SELECT group_concat(value, ' ') FROM json_each(f.objects)), '') ELSE '' END
	) AS words
FROM item_files AS f WHERE f.deleted_at IS NULL;
--> statement-breakpoint
CREATE VIEW `search_attempt_file_words` AS
SELECT f.attempt_id AS attempt_id, f.id AS file_id,
	trim(
		CASE
			WHEN lower(f.name) LIKE '%.gcode.3mf' THEN substr(f.name, 1, length(f.name) - 10)
			WHEN lower(f.name) LIKE '%.3mf' OR lower(f.name) LIKE '%.stl' THEN substr(f.name, 1, length(f.name) - 4)
			ELSE f.name
		END || ' ' ||
		-- A value that isn't JSON loses only its own object words, never a write.
		CASE WHEN json_valid(f.objects) THEN coalesce((SELECT group_concat(value, ' ') FROM json_each(f.objects)), '') ELSE '' END
	) AS words
FROM attempt_files AS f WHERE f.deleted_at IS NULL;
--> statement-breakpoint
DROP VIEW `search_item_printed`;
--> statement-breakpoint
CREATE VIEW `search_item_printed` AS
SELECT
	i.id AS item_id,
	trim(
		coalesce((
			SELECT group_concat(DISTINCT j.name)
			FROM attempts AS a JOIN print_jobs AS j ON j.attempt_id = a.id
			WHERE a.item_id = i.id AND a.deleted_at IS NULL AND j.name IS NOT NULL
		), '') || ' ' ||
		coalesce((SELECT group_concat(w.words, ' ') FROM search_item_file_words AS w WHERE w.item_id = i.id), '') || ' ' ||
		coalesce((
			SELECT group_concat(w.words, ' ')
			FROM attempts AS a JOIN search_attempt_file_words AS w ON w.attempt_id = a.id
			WHERE a.item_id = i.id AND a.deleted_at IS NULL
		), '')
	) AS printed
FROM items AS i;
--> statement-breakpoint
CREATE VIEW `search_attempt_printed` AS
SELECT
	a.id AS attempt_id,
	trim(
		coalesce((SELECT j.name FROM print_jobs AS j WHERE j.attempt_id = a.id), '') || ' ' ||
		coalesce((SELECT group_concat(w.words, ' ') FROM search_attempt_file_words AS w WHERE w.attempt_id = a.id), '')
	) AS printed
FROM attempts AS a;
--> statement-breakpoint
-- The attempt's document reads its printed column from the new view (the rest is as 0058 left it).
DROP TRIGGER `search_attempts_insert`;
--> statement-breakpoint
DROP TRIGGER `search_attempts_update`;
--> statement-breakpoint
DROP TRIGGER `search_coach_insert`;
--> statement-breakpoint
DROP TRIGGER `search_coach_update`;
--> statement-breakpoint
DROP VIEW `search_attempt_docs`;
--> statement-breakpoint
CREATE VIEW `search_attempt_docs` AS
SELECT
	a.id AS ref_id,
	a.item_id AS item_id,
	coalesce(i.title, '') AS title,
	(SELECT p.printed FROM search_attempt_printed AS p WHERE p.attempt_id = a.id) AS printed,
	trim(a.note || ' ' || coalesce((
		SELECT group_concat(coalesce(json_extract(s.value, '$.title'), '') || ' ' || coalesce(json_extract(s.value, '$.why'), ''), ' ')
		FROM coach_runs AS c, json_each(c.suggestions) AS s
		WHERE c.attempt_id = a.id AND c.status = 'done'
			AND json_extract(s.value, '$.id') NOT IN (SELECT value FROM json_each(c.dismissed))
	), '')) AS body,
	trim(
		coalesce((SELECT group_concat(value, ' ') FROM json_each(a.failure_tags)), '') || ' ' ||
		coalesce((SELECT group_concat(value, ' ') FROM json_each(a.success_notes)), '') || ' ' ||
		CASE a.outcome WHEN 'failed' THEN 'spaghetti failed' WHEN 'partial' THEN 'partly' WHEN 'success' THEN 'worked' ELSE '' END
	) AS tags,
	coalesce((
		SELECT group_concat(
			coalesce(json_extract(f.value, '$.type'), '') || ' ' ||
			coalesce(json_extract(f.value, '$.brand'), '') || ' ' ||
			coalesce(json_extract(f.value, '$.colorName'), '') || ' ' ||
			coalesce(json_extract(f.value, '$.profile'), ''),
			' ')
		FROM json_each(a.settings, '$.filaments') AS f
	), '') AS materials,
	trim(
		coalesce(json_extract(a.settings, '$.bedType'), '') || ' ' ||
		coalesce(json_extract(a.settings, '$.processPreset'), '') || ' ' ||
		CASE json_extract(a.settings, '$.nozzle') WHEN 'auxiliary' THEN 'auxiliary nozzle' WHEN 'main' THEN 'main nozzle' ELSE '' END || ' ' ||
		CASE WHEN json_extract(a.settings, '$.supportEnabled') THEN coalesce(json_extract(a.settings, '$.supportType'), '') || ' supports' ELSE '' END || ' ' ||
		CASE WHEN json_extract(a.settings, '$.brim') THEN 'brim' ELSE '' END || ' ' ||
		CASE WHEN json_extract(a.settings, '$.filamentDried') THEN 'dried' ELSE '' END || ' ' ||
		coalesce('bed temperature ' || json_extract(a.settings, '$.bedTemperature') || ' ', '') ||
		coalesce('nozzle temperature ' || json_extract(a.settings, '$.nozzleTemperature') || ' ', '') ||
		coalesce('chamber temperature ' || json_extract(a.settings, '$.chamberTemperature') || ' ', '') ||
		coalesce('nozzle diameter ' || json_extract(a.settings, '$.nozzleDiameter') || ' mm ', '') ||
		coalesce('layer height ' || json_extract(a.settings, '$.layerHeight') || ' mm ', '') ||
		coalesce('infill ' || json_extract(a.settings, '$.infillDensity') || ' ', '') ||
		coalesce('walls ' || json_extract(a.settings, '$.wallLoops') || ' ', '')
	) AS settings
FROM attempts AS a
JOIN items AS i ON i.id = a.item_id;
--> statement-breakpoint
CREATE TRIGGER `search_attempts_insert` AFTER INSERT ON `attempts` BEGIN
	INSERT INTO search (kind, ref_id, item_id, title, body, tags, materials, settings, printed)
	SELECT 'attempt', ref_id, item_id, title, body, tags, materials, settings, printed FROM search_attempt_docs WHERE ref_id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_attempts_update` AFTER UPDATE OF note, outcome, failure_tags, success_notes, settings, item_id ON `attempts` BEGIN
	DELETE FROM search WHERE kind = 'attempt' AND ref_id = OLD.id;
	INSERT INTO search (kind, ref_id, item_id, title, body, tags, materials, settings, printed)
	SELECT 'attempt', ref_id, item_id, title, body, tags, materials, settings, printed FROM search_attempt_docs WHERE ref_id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_coach_insert` AFTER INSERT ON `coach_runs` BEGIN
	DELETE FROM search WHERE kind = 'attempt' AND ref_id = NEW.attempt_id;
	INSERT INTO search (kind, ref_id, item_id, title, body, tags, materials, settings, printed)
	SELECT 'attempt', ref_id, item_id, title, body, tags, materials, settings, printed FROM search_attempt_docs WHERE ref_id = NEW.attempt_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_coach_update` AFTER UPDATE OF status, suggestions, dismissed ON `coach_runs` BEGIN
	DELETE FROM search WHERE kind = 'attempt' AND ref_id = NEW.attempt_id;
	INSERT INTO search (kind, ref_id, item_id, title, body, tags, materials, settings, printed)
	SELECT 'attempt', ref_id, item_id, title, body, tags, materials, settings, printed FROM search_attempt_docs WHERE ref_id = NEW.attempt_id;
END;
--> statement-breakpoint
-- A print's name arrives, changes or goes: its attempt's row (name and files) and its build's row follow.
DROP TRIGGER `search_print_insert`;
--> statement-breakpoint
DROP TRIGGER `search_print_name`;
--> statement-breakpoint
DROP TRIGGER `search_print_delete`;
--> statement-breakpoint
CREATE TRIGGER `search_print_insert` AFTER INSERT ON `print_jobs` BEGIN
	UPDATE search SET printed = (SELECT printed FROM search_attempt_printed WHERE attempt_id = NEW.attempt_id) WHERE kind = 'attempt' AND ref_id = NEW.attempt_id;
	UPDATE search SET printed = (SELECT printed FROM search_item_printed WHERE item_id = search.ref_id)
	WHERE kind = 'item' AND ref_id = (SELECT item_id FROM attempts WHERE id = NEW.attempt_id);
END;
--> statement-breakpoint
CREATE TRIGGER `search_print_name` AFTER UPDATE OF name ON `print_jobs` WHEN OLD.name IS NOT NEW.name BEGIN
	UPDATE search SET printed = (SELECT printed FROM search_attempt_printed WHERE attempt_id = NEW.attempt_id) WHERE kind = 'attempt' AND ref_id = NEW.attempt_id;
	UPDATE search SET printed = (SELECT printed FROM search_item_printed WHERE item_id = search.ref_id)
	WHERE kind = 'item' AND ref_id = (SELECT item_id FROM attempts WHERE id = NEW.attempt_id);
END;
--> statement-breakpoint
CREATE TRIGGER `search_print_delete` AFTER DELETE ON `print_jobs` BEGIN
	UPDATE search SET printed = (SELECT printed FROM search_attempt_printed WHERE attempt_id = OLD.attempt_id) WHERE kind = 'attempt' AND ref_id = OLD.attempt_id;
	UPDATE search SET printed = (SELECT printed FROM search_item_printed WHERE item_id = search.ref_id)
	WHERE kind = 'item' AND ref_id = (SELECT item_id FROM attempts WHERE id = OLD.attempt_id);
END;
--> statement-breakpoint
-- A file of an idea or build: added, renamed, read again (objects), removed or restored, moved, or gone for good.
CREATE TRIGGER `search_item_files_insert` AFTER INSERT ON `item_files` BEGIN
	UPDATE search SET printed = (SELECT printed FROM search_item_printed WHERE item_id = search.ref_id)
	WHERE kind = 'item' AND ref_id = NEW.item_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_item_files_update` AFTER UPDATE OF name, objects, deleted_at, item_id ON `item_files` BEGIN
	UPDATE search SET printed = (SELECT printed FROM search_item_printed WHERE item_id = search.ref_id)
	WHERE kind = 'item' AND ref_id IN (OLD.item_id, NEW.item_id);
END;
--> statement-breakpoint
CREATE TRIGGER `search_item_files_delete` AFTER DELETE ON `item_files` BEGIN
	UPDATE search SET printed = (SELECT printed FROM search_item_printed WHERE item_id = search.ref_id)
	WHERE kind = 'item' AND ref_id = OLD.item_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_attempt_files_insert` AFTER INSERT ON `attempt_files` BEGIN
	UPDATE search SET printed = (SELECT printed FROM search_attempt_printed WHERE attempt_id = NEW.attempt_id) WHERE kind = 'attempt' AND ref_id = NEW.attempt_id;
	UPDATE search SET printed = (SELECT printed FROM search_item_printed WHERE item_id = search.ref_id)
	WHERE kind = 'item' AND ref_id = (SELECT item_id FROM attempts WHERE id = NEW.attempt_id);
END;
--> statement-breakpoint
CREATE TRIGGER `search_attempt_files_update` AFTER UPDATE OF name, objects, deleted_at, attempt_id ON `attempt_files` BEGIN
	UPDATE search SET printed = (SELECT printed FROM search_attempt_printed WHERE attempt_id = search.ref_id)
	WHERE kind = 'attempt' AND ref_id IN (OLD.attempt_id, NEW.attempt_id);
	UPDATE search SET printed = (SELECT printed FROM search_item_printed WHERE item_id = search.ref_id)
	WHERE kind = 'item' AND ref_id IN (
		SELECT item_id FROM attempts WHERE id IN (OLD.attempt_id, NEW.attempt_id)
	);
END;
--> statement-breakpoint
CREATE TRIGGER `search_attempt_files_delete` AFTER DELETE ON `attempt_files` BEGIN
	UPDATE search SET printed = (SELECT printed FROM search_attempt_printed WHERE attempt_id = OLD.attempt_id) WHERE kind = 'attempt' AND ref_id = OLD.attempt_id;
	UPDATE search SET printed = (SELECT printed FROM search_item_printed WHERE item_id = search.ref_id)
	WHERE kind = 'item' AND ref_id = (SELECT item_id FROM attempts WHERE id = OLD.attempt_id);
END;
--> statement-breakpoint
-- Everything already written, read in.
UPDATE search SET printed = (SELECT printed FROM search_item_printed WHERE item_id = search.ref_id) WHERE kind = 'item';
--> statement-breakpoint
UPDATE search SET printed = (SELECT printed FROM search_attempt_printed WHERE attempt_id = search.ref_id) WHERE kind = 'attempt';
