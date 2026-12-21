CREATE TABLE `lab_voice_result` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`sentence_id` text NOT NULL,
	`method` text NOT NULL,
	`mode` text NOT NULL,
	`attempt` integer NOT NULL,
	`transcript` text NOT NULL,
	`latency_ms` integer NOT NULL,
	`audio_seconds` real,
	`error` text,
	`user_agent` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "lab_voice_result_method" CHECK("lab_voice_result"."method" IN ('browser', 'ai')),
	CONSTRAINT "lab_voice_result_mode" CHECK("lab_voice_result"."mode" IN ('concurrent', 'sequential')),
	CONSTRAINT "lab_voice_result_numbers" CHECK("lab_voice_result"."attempt" >= 1 AND "lab_voice_result"."latency_ms" >= 0)
);
--> statement-breakpoint
CREATE INDEX `lab_voice_result_household_sentence` ON `lab_voice_result` (`household_id`,`sentence_id`);