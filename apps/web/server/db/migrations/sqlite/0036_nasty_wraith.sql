CREATE TABLE `ticket_sla` (
	`ticket_id` integer PRIMARY KEY NOT NULL,
	`urgency` text NOT NULL,
	`status` text NOT NULL,
	`first_reply` text,
	`resolution` text,
	`calendar` text NOT NULL,
	`next_notice_at` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ticket_sla_next_idx` ON `ticket_sla` (`next_notice_at`);