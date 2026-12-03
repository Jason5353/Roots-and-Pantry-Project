-- Child accounts. Children have a users row with role 'child' and a made-up address that can never
-- receive email (…@child.invalid), so they can't use email sign-in. They sign in on a family device
-- with the family's child sign-in link, their picture and a 4-digit PIN. No date of birth is kept:
-- just an age band, which moves up on a date a parent chooses.
ALTER TABLE family_members ADD COLUMN age_band TEXT NOT NULL DEFAULT 'adult';  -- adult | 16-17 | 13-15 | under13
ALTER TABLE family_members ADD COLUMN band_moves_on TEXT;                      -- YYYY-MM-DD, optional
ALTER TABLE family_members ADD COLUMN parent_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE family_members ADD COLUMN picture TEXT;                             -- key from PICTURES
ALTER TABLE family_members ADD COLUMN pin_hash TEXT;
ALTER TABLE family_members ADD COLUMN pin_fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE family_members ADD COLUMN pin_locked_until INTEGER;
ALTER TABLE family_groups ADD COLUMN kids_key TEXT;                             -- the child sign-in link (random)
CREATE UNIQUE INDEX family_groups_kids_key ON family_groups(kids_key);
