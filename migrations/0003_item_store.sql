CREATE TABLE `item` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL,
	`category_id` text NOT NULL,
	`usual_store_id` text,
	`min_quantity` integer,
	`barcode` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`category_id`) REFERENCES `category`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`household_id`,`usual_store_id`) REFERENCES `store`(`household_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "item_min_quantity" CHECK("item"."min_quantity" IS NULL OR "item"."min_quantity" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `item_household_barcode` ON `item` (`household_id`,`barcode`) WHERE "item"."barcode" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `item_household_category` ON `item` (`household_id`,`category_id`);--> statement-breakpoint
CREATE INDEX `item_household_store` ON `item` (`household_id`,`usual_store_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `item_householdId_id_unique` ON `item` (`household_id`,`id`);--> statement-breakpoint
CREATE TABLE `store` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `household`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `store_householdId_id_unique` ON `store` (`household_id`,`id`);