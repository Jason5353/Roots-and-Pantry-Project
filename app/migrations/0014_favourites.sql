-- Favourites: each person's own hearts on recipes in their family groups.
CREATE TABLE favourites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, recipe_id)
);
CREATE INDEX favourites_recipe ON favourites(recipe_id);
