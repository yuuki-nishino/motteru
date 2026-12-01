CREATE TABLE `invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`state` text NOT NULL,
	`accepted_by` text,
	`accepted_at` text,
	`revoked_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`accepted_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "invitation_state" CHECK(("invitation"."state" = 'pending' AND "invitation"."accepted_by" IS NULL AND "invitation"."accepted_at" IS NULL AND "invitation"."revoked_at" IS NULL)
				OR ("invitation"."state" = 'accepted' AND "invitation"."accepted_by" IS NOT NULL AND "invitation"."accepted_at" IS NOT NULL AND "invitation"."revoked_at" IS NULL)
				OR ("invitation"."state" = 'revoked' AND "invitation"."revoked_at" IS NOT NULL AND "invitation"."accepted_by" IS NULL AND "invitation"."accepted_at" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invitation_tokenHash_unique` ON `invitation` (`token_hash`);