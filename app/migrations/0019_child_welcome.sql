-- When a child account saw the one-time safety note after its first sign-in.
ALTER TABLE family_members ADD COLUMN welcomed_at INTEGER;
