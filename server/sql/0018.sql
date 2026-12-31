CREATE TABLE IF NOT EXISTS `custom_routes` (
	`id` integer PRIMARY KEY NOT NULL,
	`path` text NOT NULL,
	`component` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`require_login` integer DEFAULT 0 NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`updated_by` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `custom_routes_path_unique` ON `custom_routes` (`path`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `custom_routes_path_idx` ON `custom_routes` (`path`);
