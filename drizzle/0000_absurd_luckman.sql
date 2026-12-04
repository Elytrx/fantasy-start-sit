CREATE TABLE `odds_budget` (
	`month` text PRIMARY KEY NOT NULL,
	`used` integer DEFAULT 0 NOT NULL,
	`remaining` integer DEFAULT 500 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `source_cache` (
	`key` text PRIMARY KEY NOT NULL,
	`object_key` text,
	`fetched_at` integer DEFAULT 0 NOT NULL,
	`source_at` text,
	`expires_at` integer DEFAULT 0 NOT NULL,
	`lock_until` integer DEFAULT 0 NOT NULL,
	`error` text
);
