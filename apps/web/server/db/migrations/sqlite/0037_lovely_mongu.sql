ALTER TABLE `attachments` ADD `import_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `attachments_import_key_unique` ON `attachments` (`import_key`);--> statement-breakpoint
ALTER TABLE `comments` ADD `import_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `comments_import_key_unique` ON `comments` (`import_key`);--> statement-breakpoint
ALTER TABLE `tickets` ADD `import_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `tickets_import_key_unique` ON `tickets` (`import_key`);--> statement-breakpoint
ALTER TABLE `users` ADD `import_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `users_import_key_unique` ON `users` (`import_key`);