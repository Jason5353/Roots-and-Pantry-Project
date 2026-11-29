-- Accounts nobody has used for 2 years: when we sent the 30-day warning (cleared on sign-in).
ALTER TABLE users ADD COLUMN inactive_warned_at INTEGER;
