-- Sign-in accounts from other providers (Zalo) linked to a user.
-- Only the provider's user id and display name are kept, never its tokens.
CREATE TABLE IF NOT EXISTS user_identities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL,
  provider_user_id TEXT NOT NULL,
  display_name TEXT,
  linked_at TEXT NOT NULL,
  last_login_at TEXT,
  UNIQUE (provider, provider_user_id),
  UNIQUE (user_id, provider)
);
