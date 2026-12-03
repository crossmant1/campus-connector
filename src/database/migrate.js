require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const logger = require('../utils/logger');

async function runMigrations() {
  try {
    logger.info('Starting database migrations...');

    const schemaPath = path.join(__dirname, 'schema.sql');
    const schema = fs.readFileSync(schemaPath, 'utf8');

    const existing = await pool.query(`SELECT to_regclass('public.courses') AS courses`);
    if (!existing.rows[0].courses) {
      await pool.query(schema);
    }

    await pool.query(`
      ALTER TABLE courses
        ADD COLUMN IF NOT EXISTS credits VARCHAR(20),
        ADD COLUMN IF NOT EXISTS description TEXT,
        ADD COLUMN IF NOT EXISTS prerequisites TEXT,
        ADD COLUMN IF NOT EXISTS catalog_year VARCHAR(20)
    `);

    await pool.query(`
      DELETE FROM connections AS loser
      WHERE loser.id IN (
        SELECT c.id
        FROM connections c
        JOIN connections other
          ON c.user_id = other.connected_user_id
         AND c.connected_user_id = other.user_id
         AND c.id <> other.id
        WHERE c.status IN ('pending', 'accepted')
          AND other.status IN ('pending', 'accepted')
          AND (
            (other.status = 'accepted' AND c.status = 'pending')
            OR (
              c.status = other.status
              AND (other.created_at, other.id) < (c.created_at, c.id)
            )
          )
      )
    `);

    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS connections_active_pair_idx
      ON connections (
        LEAST(user_id, connected_user_id),
        GREATEST(user_id, connected_user_id)
      )
      WHERE status IN ('pending', 'accepted')
    `);

    logger.info('Database migrations completed successfully');
    process.exit(0);
  } catch (error) {
    logger.error('Migration failed:', error);
    process.exit(1);
  }
}

runMigrations();
