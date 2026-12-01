const pool = require('../config/database');

function hasValidWeeklyAvailability(blocks) {
  return Array.isArray(blocks) && blocks.length > 0 && blocks.every((block) => (
    block &&
    Number.isInteger(block.dayOfWeek) && block.dayOfWeek >= 0 && block.dayOfWeek <= 6 &&
    typeof block.startTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(block.startTime) &&
    typeof block.endTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(block.endTime) &&
    block.startTime < block.endTime
  ));
}

class ProfileController {
  async getCourses(req, res, next) {
    try {
      const rawSearch = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const search = rawSearch.replace(/[%_]/g, '');
      const result = await pool.query(
        `SELECT id, code, name, credits, description, prerequisites,
                department, university, catalog_year AS "catalogYear"
         FROM courses
         WHERE $1::text IS NULL
            OR code ILIKE $1
            OR name ILIKE $1
            OR department ILIKE $1
         ORDER BY code, name
         LIMIT 100`,
        [search ? `%${search}%` : null]
      );

      res.json({ courses: result.rows });
    } catch (error) {
      next(error);
    }
  }

  async getProfile(req, res, next) {
    try {
      const { userId } = req.params;
      
      const result = await pool.query(
        `SELECT u.id, u.email, u.role, p.*, 
                COALESCE(json_agg(DISTINCT jsonb_build_object(
                  'id', s.id, 'name', s.name, 'proficiency', us.proficiency_level
                )) FILTER (WHERE s.id IS NOT NULL), '[]') as skills,
                COALESCE(json_agg(DISTINCT jsonb_build_object(
                  'id', c.id, 'code', c.code, 'name', c.name,
                  'credits', c.credits, 'description', c.description,
                  'prerequisites', c.prerequisites, 'department', c.department,
                  'university', c.university, 'catalogYear', c.catalog_year,
                  'semester', uc.semester, 'year', uc.year
                )) FILTER (WHERE c.id IS NOT NULL), '[]') as courses,
                COALESCE(json_agg(DISTINCT jsonb_build_object(
                  'id', i.id, 'name', i.name
                )) FILTER (WHERE i.id IS NOT NULL), '[]') as interests
         FROM users u
         LEFT JOIN profiles p ON u.id = p.user_id
         LEFT JOIN user_skills us ON u.id = us.user_id
         LEFT JOIN skills s ON us.skill_id = s.id
         LEFT JOIN user_courses uc ON u.id = uc.user_id
         LEFT JOIN courses c ON uc.course_id = c.id
         LEFT JOIN user_interests ui ON u.id = ui.user_id
         LEFT JOIN interests i ON ui.interest_id = i.id
         WHERE u.id = $1
         GROUP BY u.id, p.id`,
        [userId]
      );
      
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Profile not found' });
      }
      
      res.json({ profile: result.rows[0] });
    } catch (error) {
      next(error);
    }
  }

  async updateProfile(req, res, next) {
    try {
      const userId = req.user.id;
      const {
        name, bio, university, department, linkedin_url, github_url,
        graduation_year, courseIds, weeklyAvailability,
      } = req.body;

      if (!Array.isArray(courseIds) || courseIds.length === 0) {
        return res.status(400).json({ error: 'At least one course is required' });
      }
      if (!hasValidWeeklyAvailability(weeklyAvailability)) {
        return res.status(400).json({ error: 'At least one valid weekly availability block is required' });
      }

      const client = await pool.connect();

      try {
        await client.query('BEGIN');

        const coursesResult = await client.query(
          'SELECT id FROM courses WHERE id = ANY($1::uuid[])',
          [courseIds]
        );
        if (coursesResult.rows.length !== new Set(courseIds).size) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'One or more selected courses do not exist' });
        }

        const result = await client.query(
          `UPDATE profiles
           SET name = COALESCE($1, name),
               bio = COALESCE($2, bio),
               university = COALESCE($3, university),
               department = COALESCE($4, department),
               linkedin_url = COALESCE($5, linkedin_url),
               github_url = COALESCE($6, github_url),
               graduation_year = COALESCE($7, graduation_year),
               weekly_availability = $8::jsonb
           WHERE user_id = $9
           RETURNING *`,
          [name, bio, university, department, linkedin_url, github_url,
            graduation_year, JSON.stringify(weeklyAvailability), userId]
        );

        if (result.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Profile not found' });
        }

        await client.query(
          `DELETE FROM user_courses
           WHERE user_id = $1 AND NOT (course_id = ANY($2::uuid[]))`,
          [userId, courseIds]
        );
        for (const courseId of courseIds) {
          await client.query(
            `INSERT INTO user_courses (user_id, course_id)
             VALUES ($1, $2)
             ON CONFLICT (user_id, course_id) DO NOTHING`,
            [userId, courseId]
          );
        }

        const savedCourses = await client.query(
          `SELECT c.id, c.code, c.name, c.credits, c.description, c.prerequisites,
                  c.department, c.university, c.catalog_year AS "catalogYear",
                  uc.semester, uc.year
           FROM user_courses uc
           JOIN courses c ON c.id = uc.course_id
           WHERE uc.user_id = $1 AND uc.course_id = ANY($2::uuid[])
           ORDER BY c.code, c.name`,
          [userId, courseIds]
        );

        await client.query('COMMIT');
        res.json({ profile: { ...result.rows[0], courses: savedCourses.rows } });
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      next(error);
    }
  }

  async addSkill(req, res, next) {
    try {
      const userId = req.user.id;
      const { skillName, proficiencyLevel } = req.body;
      
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        
        // Get or create skill
        let skillResult = await client.query(
          'SELECT id FROM skills WHERE name = $1',
          [skillName]
        );
        
        let skillId;
        if (skillResult.rows.length === 0) {
          const newSkill = await client.query(
            'INSERT INTO skills (name) VALUES ($1) RETURNING id',
            [skillName]
          );
          skillId = newSkill.rows[0].id;
        } else {
          skillId = skillResult.rows[0].id;
        }
        
        // Add skill to user
        await client.query(
          `INSERT INTO user_skills (user_id, skill_id, proficiency_level)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, skill_id) 
           DO UPDATE SET proficiency_level = $3`,
          [userId, skillId, proficiencyLevel]
        );
        
        await client.query('COMMIT');
        res.json({ message: 'Skill added successfully' });
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      next(error);
    }
  }

  async removeSkill(req, res, next) {
    try {
      const userId = req.user.id;
      const { skillId } = req.params;
      
      await pool.query(
        'DELETE FROM user_skills WHERE user_id = $1 AND skill_id = $2',
        [userId, skillId]
      );
      
      res.json({ message: 'Skill removed successfully' });
    } catch (error) {
      next(error);
    }
  }

  async addCourse(req, res, next) {
    try {
      const userId = req.user.id;
      const { courseId, semester, year } = req.body;

      const courseResult = await pool.query(
        'SELECT id FROM courses WHERE id = $1',
        [courseId]
      );

      if (courseResult.rows.length === 0) {
        return res.status(404).json({ error: 'Course not found' });
      }

      const inserted = await pool.query(
        `INSERT INTO user_courses (user_id, course_id, semester, year)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, course_id) DO NOTHING
         RETURNING user_id`,
        [userId, courseId, semester || null, year || null]
      );

      if (inserted.rows.length === 0) {
        return res.status(409).json({ error: 'This course is already on your profile.' });
      }

      res.json({ message: 'Course added successfully' });
    } catch (error) {
      next(error);
    }
  }

  async addInterest(req, res, next) {
    try {
      const userId = req.user.id;
      const { interestName } = req.body;
      
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        
        let interestResult = await client.query(
          'SELECT id FROM interests WHERE name = $1',
          [interestName]
        );
        
        let interestId;
        if (interestResult.rows.length === 0) {
          const newInterest = await client.query(
            'INSERT INTO interests (name) VALUES ($1) RETURNING id',
            [interestName]
          );
          interestId = newInterest.rows[0].id;
        } else {
          interestId = interestResult.rows[0].id;
        }
        
        await client.query(
          `INSERT INTO user_interests (user_id, interest_id)
           VALUES ($1, $2)
           ON CONFLICT (user_id, interest_id) DO NOTHING`,
          [userId, interestId]
        );
        
        await client.query('COMMIT');
        res.json({ message: 'Interest added successfully' });
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new ProfileController();
