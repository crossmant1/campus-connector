const express = require('express');
const pool = require('../config/database');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

router.get('/', authenticateToken, async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const params = [];
    let sql = `
      SELECT id, code, name, credits, description, prerequisites,
             department, university, catalog_year AS "catalogYear"
      FROM courses
    `;

    if (q) {
      params.push(`%${q.replace(/[%_]/g, '')}%`);
      sql += ' WHERE code ILIKE $1 OR name ILIKE $1 OR department ILIKE $1';
    }

    sql += ' ORDER BY code';
    const result = await pool.query(sql, params);
    res.json({ courses: result.rows });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
