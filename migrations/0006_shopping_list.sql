CREATE TABLE `shopping_list_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`item_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`added_by` text NOT NULL,
	`added_at` text NOT NULL,
	`state` text NOT NULL,
	`bought_at` text,
	`event_id` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`added_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`item_id`) REFERENCES `item`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`event_id`) REFERENCES `stock_event`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "shopping_quantity" CHECK("shopping_list_entry"."quantity" BETWEEN 1 AND 999),
	CONSTRAINT "shopping_state" CHECK(("shopping_list_entry"."state" = 'open' AND "shopping_list_entry"."bought_at" IS NULL AND "shopping_list_entry"."event_id" IS NULL) OR ("shopping_list_entry"."state" = 'bought' AND "shopping_list_entry"."bought_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shopping_open_item` ON `shopping_list_entry` (`household_id`,`item_id`) WHERE "shopping_list_entry"."state" = 'open';--> statement-breakpoint
CREATE INDEX `shopping_household_bought` ON `shopping_list_entry` (`household_id`,`bought_at`) WHERE "shopping_list_entry"."state" = 'bought';--> statement-breakpoint
CREATE UNIQUE INDEX `shopping_list_entry_householdId_id_unique` ON `shopping_list_entry` (`household_id`,`id`);