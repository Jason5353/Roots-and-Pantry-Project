-- Shopping list: one shared list per family group.
CREATE TABLE list_items (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,  -- which recipe it came from (null = typed in)
  recipe_title TEXT,                                         -- kept if the recipe is later deleted
  added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  added_by_name TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  done_by_name TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX list_items_group ON list_items(group_id, created_at);
