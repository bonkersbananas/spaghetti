CREATE TABLE `idea_moves` (
	`id` text PRIMARY KEY NOT NULL,
	`idea_id` text NOT NULL,
	`target_id` text NOT NULL,
	`moved_at` integer NOT NULL,
	`followed` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`idea_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idea_moves_idea_idx` ON `idea_moves` (`idea_id`);