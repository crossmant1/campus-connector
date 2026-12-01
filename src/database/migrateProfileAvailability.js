require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../config/database');
const logger = require('../utils/logger');

async function migrateProfileAvailability() {
  const migrationPath = path.join(__dirname, 'migrations', '001_profile_weekly_availability.sql');

  try {
    await pool.query(fs.readFileSync(migrationPath, 'utf8'));
    logger.info('Profile weekly availability migration completed successfully');
  } catch (error) {
    logger.error('Profile weekly availability migration failed:', error);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

migrateProfileAvailability();
