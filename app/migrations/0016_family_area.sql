-- Local deals for families: where the family is (postcode district only, never a full postcode),
-- how far they'll travel, and the group-wide "No alcohol" setting.
ALTER TABLE family_groups ADD COLUMN area_district TEXT;
ALTER TABLE family_groups ADD COLUMN area_miles INTEGER NOT NULL DEFAULT 15;
ALTER TABLE family_groups ADD COLUMN no_alcohol INTEGER NOT NULL DEFAULT 0;
