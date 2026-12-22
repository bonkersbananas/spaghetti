ALTER TABLE `photos` ADD `from_printer` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- The printer's frames so far, from the change feed (it keeps a month, longer than the bridge has sent frames).
UPDATE `photos` SET `from_printer` = 1 WHERE `attempt_id` IS NOT NULL AND `id` IN (SELECT `entity_id` FROM `changes` WHERE `entity` = 'photo' AND `action` = 'created' AND `actor_kind` = 'agent' AND `actor_id` IN (SELECT `id` FROM `agents` WHERE `printer` = 1));
