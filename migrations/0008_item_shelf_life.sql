ALTER TABLE `item` ADD `shelf_life_days` integer CONSTRAINT "item_shelf_life_days" CHECK("shelf_life_days" IS NULL OR "shelf_life_days" = -1 OR "shelf_life_days" BETWEEN 0 AND 3650);
