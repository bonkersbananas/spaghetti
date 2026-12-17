CREATE TABLE `model_times` (
	`item_id` text PRIMARY KEY NOT NULL,
	`link` text NOT NULL,
	`minutes` integer,
	`differs` integer DEFAULT false NOT NULL,
	`reason` text,
	`via` text,
	`tries` integer DEFAULT 1 NOT NULL,
	`checked_at` integer NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
