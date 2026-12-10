CREATE TABLE `tag_offers` (
	`item_id` text NOT NULL,
	`key` text NOT NULL,
	`label` text NOT NULL,
	`source` text NOT NULL,
	`why` text,
	`dismissed_at` integer,
	`dismissed_by` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`item_id`, `key`),
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `tag_reads` (
	`item_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`claimed_at` integer,
	`tries` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`ran_at` integer,
	`run_outcome` text,
	`detail` text,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
