const pool = require('../config/database');

const MATCH_WEIGHTS = {
  // Courses are the strongest signal for finding classmates to study with.
  courses: 0.5,
  interests: 0.3,
  schedule: 0.2,
};

function count(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function jaccardSimilarity(shared, firstTotal, secondTotal) {
  const union = firstTotal + secondTotal - shared;
  return union > 0 ? shared / union : 0;
}

function timeToMinutes(time) {
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    return null;
  }

  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function mergeAvailability(blocks) {
  const byDay = new Map();

  for (const block of Array.isArray(blocks) ? blocks : []) {
    const start = timeToMinutes(block?.startTime);
    const end = timeToMinutes(block?.endTime);
    if (!Number.isInteger(block?.dayOfWeek) || block.dayOfWeek < 0 || block.dayOfWeek > 6 ||
        start === null || end === null || end <= start) {
      continue;
    }

    const intervals = byDay.get(block.dayOfWeek) || [];
    intervals.push([start, end]);
    byDay.set(block.dayOfWeek, intervals);
  }

  for (const [day, intervals] of byDay) {
    intervals.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const interval of intervals) {
      const previous = merged[merged.length - 1];
      if (previous && interval[0] <= previous[1]) {
        previous[1] = Math.max(previous[1], interval[1]);
      } else {
        merged.push([...interval]);
      }
    }
    byDay.set(day, merged);
  }

  return byDay;
}

function scheduleSimilarity(firstAvailability, secondAvailability) {
  const first = mergeAvailability(firstAvailability);
  const second = mergeAvailability(secondAvailability);
  let firstMinutes = 0;
  let secondMinutes = 0;
  let sharedMinutes = 0;

  for (const intervals of first.values()) {
    firstMinutes += intervals.reduce((total, [start, end]) => total + end - start, 0);
  }
  for (const intervals of second.values()) {
    secondMinutes += intervals.reduce((total, [start, end]) => total + end - start, 0);
  }

  for (const [day, firstIntervals] of first) {
    const secondIntervals = second.get(day) || [];
    let firstIndex = 0;
    let secondIndex = 0;
    while (firstIndex < firstIntervals.length && secondIndex < secondIntervals.length) {
      const [firstStart, firstEnd] = firstIntervals[firstIndex];
      const [secondStart, secondEnd] = secondIntervals[secondIndex];
      sharedMinutes += Math.max(0, Math.min(firstEnd, secondEnd) - Math.max(firstStart, secondStart));
      if (firstEnd <= secondEnd) firstIndex += 1;
      if (secondEnd <= firstEnd) secondIndex += 1;
    }
  }

  const unionMinutes = firstMinutes + secondMinutes - sharedMinutes;
  return unionMinutes > 0 ? sharedMinutes / unionMinutes : 0;
}

function scoreMatch(data) {
  const courseSimilarity = jaccardSimilarity(
    count(data.shared_courses), count(data.first_course_count), count(data.second_course_count)
  );
  const interestSimilarity = jaccardSimilarity(
    count(data.shared_interests), count(data.first_interest_count), count(data.second_interest_count)
  );
  const scheduleMatch = scheduleSimilarity(data.first_availability, data.second_availability);

  return Math.round((
    MATCH_WEIGHTS.courses * courseSimilarity +
    MATCH_WEIGHTS.interests * interestSimilarity +
    MATCH_WEIGHTS.schedule * scheduleMatch
  ) * 10000) / 100;
}

class MatchingService {
  async calculateMatchScore(userId1, userId2, db = null) {
    const client = db || await pool.connect();
    try {
      const result = await client.query(
        `SELECT
           (SELECT COUNT(*) FROM user_courses a
            INNER JOIN user_courses b ON b.course_id = a.course_id
            WHERE a.user_id = $1 AND b.user_id = $2) AS shared_courses,
           (SELECT COUNT(*) FROM user_courses WHERE user_id = $1) AS first_course_count,
           (SELECT COUNT(*) FROM user_courses WHERE user_id = $2) AS second_course_count,
           (SELECT COUNT(*) FROM user_interests a
            INNER JOIN user_interests b ON b.interest_id = a.interest_id
            WHERE a.user_id = $1 AND b.user_id = $2) AS shared_interests,
           (SELECT COUNT(*) FROM user_interests WHERE user_id = $1) AS first_interest_count,
           (SELECT COUNT(*) FROM user_interests WHERE user_id = $2) AS second_interest_count,
           COALESCE((SELECT weekly_availability FROM profiles WHERE user_id = $1), '[]'::jsonb) AS first_availability,
           COALESCE((SELECT weekly_availability FROM profiles WHERE user_id = $2), '[]'::jsonb) AS second_availability`,
        [userId1, userId2]
      );

      return scoreMatch(result.rows[0] || {});
    } finally {
      if (!db) {
        client.release();
      }
    }
  }

  async getSuggestedConnections(userId, limit = 10) {
    const client = await pool.connect();
    try {
      const result = await client.query(
        `WITH viewer_profile AS (
           SELECT
             p.weekly_availability,
             (SELECT COUNT(*) FROM user_courses WHERE user_id = $1) AS course_count,
             (SELECT COUNT(*) FROM user_interests WHERE user_id = $1) AS interest_count
           FROM profiles p
           WHERE p.user_id = $1
         )
         SELECT DISTINCT u.id, p.name, p.profile_picture, p.university, p.department,
                viewer_profile.course_count AS first_course_count,
                viewer_profile.interest_count AS first_interest_count,
                viewer_profile.weekly_availability AS first_availability,
                p.weekly_availability AS second_availability,
                (SELECT COUNT(*) FROM user_courses mine
                 INNER JOIN user_courses theirs ON theirs.course_id = mine.course_id
                 WHERE mine.user_id = $1 AND theirs.user_id = u.id) AS shared_courses,
                (SELECT COUNT(*) FROM user_courses WHERE user_id = u.id) AS second_course_count,
                (SELECT COUNT(*) FROM user_interests mine
                 INNER JOIN user_interests theirs ON theirs.interest_id = mine.interest_id
                 WHERE mine.user_id = $1 AND theirs.user_id = u.id) AS shared_interests,
                (SELECT COUNT(*) FROM user_interests WHERE user_id = u.id) AS second_interest_count
         FROM users u
         INNER JOIN profiles p ON u.id = p.user_id
         CROSS JOIN viewer_profile
         WHERE u.id != $1
         AND u.id NOT IN (
           SELECT connected_user_id FROM connections 
           WHERE user_id = $1 AND status IN ('accepted', 'pending')
         )
         AND u.id NOT IN (
           SELECT user_id FROM connections 
           WHERE connected_user_id = $1 AND status IN ('accepted', 'pending')
         )`,
        [userId]
      );

      return result.rows
        .map((user) => ({ ...user, matchScore: scoreMatch(user) }))
        .sort((a, b) => b.matchScore - a.matchScore || String(a.id).localeCompare(String(b.id)))
        .slice(0, limit);
    } finally {
      client.release();
    }
  }

  async findStudyPartners(userId, courseId) {
    const client = await pool.connect();
    try {
      const result = await client.query(
        `SELECT DISTINCT u.id, p.name, p.profile_picture, p.department
         FROM users u
         INNER JOIN profiles p ON u.id = p.user_id
         INNER JOIN user_courses uc ON u.id = uc.user_id
         WHERE uc.course_id = $1 AND u.id != $2
         AND u.id NOT IN (
           SELECT connected_user_id FROM connections 
           WHERE user_id = $2 AND status = 'accepted'
         )
         LIMIT 20`,
        [courseId, userId]
      );

      return result.rows;
    } finally {
      client.release();
    }
  }

  async findCollaboratorsBySkill(userId, skillName, limit = 10) {
    const client = await pool.connect();
    try {
      const result = await client.query(
        `SELECT DISTINCT u.id, p.name, p.profile_picture, p.department, 
                us.proficiency_level, s.name as skill_name
         FROM users u
         INNER JOIN profiles p ON u.id = p.user_id
         INNER JOIN user_skills us ON u.id = us.user_id
         INNER JOIN skills s ON us.skill_id = s.id
         WHERE s.name ILIKE $1 AND u.id != $2
         ORDER BY 
           CASE us.proficiency_level
             WHEN 'expert' THEN 4
             WHEN 'advanced' THEN 3
             WHEN 'intermediate' THEN 2
             ELSE 1
           END DESC
         LIMIT $3`,
        [`%${skillName}%`, userId, limit]
      );

      return result.rows;
    } finally {
      client.release();
    }
  }
}

module.exports = new MatchingService();
