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

    logger.info('Database migrations completed successfully');
    process.exit(0);
  } catch (error) {
    logger.error('Migration failed:', error);
    process.exit(1);
  }
}

runMigrations();
