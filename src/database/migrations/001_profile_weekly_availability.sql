ALTER TABLE profiles
    ADD COLUMN IF NOT EXISTS weekly_availability JSONB NOT NULL DEFAULT '[]'::jsonb;
