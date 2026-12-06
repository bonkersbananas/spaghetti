ALTER TABLE `items` ADD `archived_at` integer;--> statement-breakpoint
ALTER TABLE `items` ADD `archived_by` text REFERENCES users(id);--> statement-breakpoint
CREATE TRIGGER `items_archive_ends` AFTER UPDATE OF stage, archived_at ON `items` WHEN NEW.stage <> 'idea' AND NEW.archived_at IS NOT NULL BEGIN
  UPDATE `items` SET `archived_at` = NULL, `archived_by` = NULL WHERE `id` = NEW.id;
END;
