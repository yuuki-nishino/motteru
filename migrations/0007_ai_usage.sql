CREATE TABLE `ai_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`kind` text NOT NULL,
	`model` text NOT NULL,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`cost_micro_yen` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ai_usage_kind" CHECK("ai_usage"."kind" IN ('text', 'receipt', 'transcribe', 'expiry')),
	CONSTRAINT "ai_usage_counts" CHECK("ai_usage"."input_tokens" >= 0 AND "ai_usage"."output_tokens" >= 0 AND "ai_usage"."cost_micro_yen" >= 0)
);
--> statement-breakpoint
CREATE INDEX `ai_usage_household_created` ON `ai_usage` (`household_id`,`created_at`);