CREATE TABLE `item_tags` (
	`item_id` text NOT NULL,
	`key` text NOT NULL,
	`label` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`item_id`, `key`),
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `item_tags_key_idx` ON `item_tags` (`key`);--> statement-breakpoint
ALTER TABLE `idea_moves` ADD `took_tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
-- An idea's tags are searchable ("40c3" finds every idea tagged 40C3): they go in the item row's tags column, after
-- "for whom" and the part names.
DROP VIEW `search_item_tags`;
--> statement-breakpoint
CREATE VIEW `search_item_tags` AS
SELECT
	i.id AS item_id,
	trim(
		coalesce(i.for_whom, '') || ' ' ||
		coalesce((SELECT group_concat(p.name, ' ') FROM parts AS p WHERE p.item_id = i.id), '') || ' ' ||
		coalesce((SELECT group_concat(t.label, ' ') FROM item_tags AS t WHERE t.item_id = i.id), '')
	) AS tags
FROM items AS i;
--> statement-breakpoint
CREATE TRIGGER `search_item_tags_insert` AFTER INSERT ON `item_tags` BEGIN
	UPDATE search SET tags = (SELECT tags FROM search_item_tags WHERE item_id = NEW.item_id) WHERE kind = 'item' AND ref_id = NEW.item_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_item_tags_label` AFTER UPDATE OF label ON `item_tags` WHEN OLD.label IS NOT NEW.label BEGIN
	UPDATE search SET tags = (SELECT tags FROM search_item_tags WHERE item_id = NEW.item_id) WHERE kind = 'item' AND ref_id = NEW.item_id;
END;
--> statement-breakpoint
CREATE TRIGGER `search_item_tags_delete` AFTER DELETE ON `item_tags` BEGIN
	UPDATE search SET tags = (SELECT tags FROM search_item_tags WHERE item_id = OLD.item_id) WHERE kind = 'item' AND ref_id = OLD.item_id;
END;
