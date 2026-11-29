CREATE TABLE `idempotent_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`method` text NOT NULL,
	`path` text NOT NULL,
	`body_hash` text,
	`status` integer NOT NULL,
	`body` text,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idempotent_requests_at_idx` ON `idempotent_requests` (`at`);