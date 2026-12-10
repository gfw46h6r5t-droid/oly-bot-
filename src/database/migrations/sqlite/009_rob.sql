-- Vol (/rob) : délai du voleur et protection temporaire de la victime.
ALTER TABLE users ADD COLUMN last_rob_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN robbed_at INTEGER NOT NULL DEFAULT 0;
