-- Making a family book their own: personal photos, the book's colour, its own categories and home page photos.
ALTER TABLE family_members ADD COLUMN photo_key TEXT;
ALTER TABLE family_groups ADD COLUMN colour TEXT;
ALTER TABLE family_groups ADD COLUMN categories TEXT; -- JSON list; empty means the standard list
CREATE TABLE family_photos (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
  photo_key TEXT NOT NULL,
  photo_type TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX family_photos_group ON family_photos (group_id, created_at);
