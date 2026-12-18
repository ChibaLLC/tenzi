CREATE TABLE `agent_prompts` (
	`id` text PRIMARY KEY NOT NULL,
	`notification_id` integer,
	`page_id` text,
	`created_by_user_id` text NOT NULL,
	`target_user_id` text NOT NULL,
	`title` text,
	`message` text NOT NULL,
	`options_json` text NOT NULL,
	`selected_option_id` text,
	`responded_by_user_id` text,
	`responded_via` text,
	`responded_at` integer,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`notification_id`) REFERENCES `notifications`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`responded_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `agent_prompts_target_created_idx` ON `agent_prompts` (`target_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `agent_prompts_creator_created_idx` ON `agent_prompts` (`created_by_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `agent_prompts_notification_idx` ON `agent_prompts` (`notification_id`);--> statement-breakpoint
CREATE INDEX `agent_prompts_page_idx` ON `agent_prompts` (`page_id`);