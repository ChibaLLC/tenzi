CREATE TABLE `email_contacts` (
	`address` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `email_contacts_user_idx` ON `email_contacts` (`user_id`);--> statement-breakpoint
CREATE TABLE `email_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`direction` text NOT NULL,
	`message_id` text,
	`address` text NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`outcome` text NOT NULL,
	`ticket_id` integer,
	`comment_id` integer,
	`unverified` integer DEFAULT false NOT NULL,
	`text` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`comment_id`) REFERENCES `comments`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_messages_key_unique` ON `email_messages` (`key`);--> statement-breakpoint
CREATE INDEX `email_messages_ticket_idx` ON `email_messages` (`ticket_id`);--> statement-breakpoint
CREATE INDEX `email_messages_message_idx` ON `email_messages` (`message_id`);--> statement-breakpoint
CREATE INDEX `email_messages_created_idx` ON `email_messages` (`created_at`);