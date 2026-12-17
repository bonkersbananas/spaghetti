ALTER TABLE `print_jobs` ADD `answered_unsure` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `print_jobs` ADD `settled_by_answer` integer DEFAULT false NOT NULL;