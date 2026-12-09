CREATE TABLE `upload_links` (
	`id` text PRIMARY KEY NOT NULL,
	`hash` text NOT NULL,
	`agent_id` text NOT NULL,
	`token_id` text NOT NULL,
	`kind` text NOT NULL,
	`item_id` text,
	`attempt_id` text,
	`twist_id` text,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`tries` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`token_id`) REFERENCES `agent_tokens`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `upload_links_hash_unique` ON `upload_links` (`hash`);--> statement-breakpoint
CREATE INDEX `upload_links_expires_idx` ON `upload_links` (`expires_at`);