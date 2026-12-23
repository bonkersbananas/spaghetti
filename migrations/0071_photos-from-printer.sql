ALTER TABLE `photos` ADD `from_printer` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- The printer's frames so far. The bridge makes a photo's id from its attempt's (stableId, a version 5 UUID), everyone
-- else's are random (version 4), so the id says it however old the photo is; the change feed keeps only a month.
UPDATE `photos` SET `from_printer` = 1 WHERE `attempt_id` IS NOT NULL AND substr(`id`, 15, 1) = '5';
