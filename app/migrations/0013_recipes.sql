-- Stage 2, part 2: recipes in a family group (added from a link for now; typed-in comes next).
CREATE TABLE recipes (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',          -- JSON array
  cuisine TEXT,
  prep_mins INTEGER,
  cook_mins INTEGER,
  total_mins INTEGER,
  serves INTEGER,
  yield_text TEXT,
  ingredients TEXT NOT NULL DEFAULT '[]',   -- JSON array of lines; "# Heading" lines are group headings
  steps TEXT NOT NULL DEFAULT '[]',         -- JSON array of lines; "# Heading" lines are section headings
  source_name TEXT NOT NULL,
  source_url TEXT,                          -- the page it came from (null for typed-in family recipes)
  source_key TEXT,                          -- normalised source_url, for spotting duplicates
  author TEXT,
  photo_key TEXT,                           -- R2 key in the PHOTOS bucket, if we saved a photo
  photo_type TEXT,
  note TEXT,                                -- "Kids love this one"
  added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  added_by_name TEXT NOT NULL,              -- their family display name when they added it
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX recipes_group ON recipes(group_id, created_at);
CREATE UNIQUE INDEX recipes_group_source ON recipes(group_id, source_key) WHERE source_key IS NOT NULL;

-- Links the importer couldn't read, so we know which sites to teach it next. No family or person stored.
CREATE TABLE import_failures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  host TEXT NOT NULL,
  url TEXT NOT NULL,
  problem TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX import_failures_created ON import_failures(created_at);
