CREATE TABLE `lot` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`item_id` text NOT NULL,
	`initial_quantity` integer NOT NULL,
	`remaining` integer NOT NULL,
	`expires_on` text,
	`purchased_on` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`item_id`) REFERENCES `item`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "lot_initial_quantity" CHECK("lot"."initial_quantity" >= 1),
	CONSTRAINT "lot_remaining" CHECK("lot"."remaining" >= 0)
);
--> statement-breakpoint
CREATE INDEX `lot_household_item_open` ON `lot` (`household_id`,`item_id`,`expires_on`,`remaining`) WHERE "lot"."remaining" > 0;--> statement-breakpoint
CREATE UNIQUE INDEX `lot_householdId_id_unique` ON `lot` (`household_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `lot_householdId_id_itemId_unique` ON `lot` (`household_id`,`id`,`item_id`);--> statement-breakpoint
CREATE TABLE `stock_event` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`actor_user_id` text NOT NULL,
	`request_id` text NOT NULL,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stock_event_source" CHECK("stock_event"."source" IN ('manual', 'shopping', 'text', 'voice', 'receipt'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stock_event_householdId_id_unique` ON `stock_event` (`household_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `stock_event_householdId_requestId_unique` ON `stock_event` (`household_id`,`request_id`);--> statement-breakpoint
CREATE TABLE `stock_event_line` (
	`event_id` text NOT NULL,
	`household_id` text NOT NULL,
	`item_id` text NOT NULL,
	`lot_id` text NOT NULL,
	`delta` integer NOT NULL,
	`reason` text NOT NULL,
	PRIMARY KEY(`event_id`, `lot_id`),
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`event_id`) REFERENCES `stock_event`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`lot_id`,`item_id`) REFERENCES `lot`(`household_id`,`id`,`item_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "stock_event_line_reason" CHECK(("stock_event_line"."reason" = 'restock' AND "stock_event_line"."delta" > 0) OR ("stock_event_line"."reason" = 'consume' AND "stock_event_line"."delta" < 0) OR ("stock_event_line"."reason" = 'adjust' AND "stock_event_line"."delta" <> 0))
);
