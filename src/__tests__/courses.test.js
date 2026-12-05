const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../server');
const pool = require('../config/database');
const { client, connectRedis } = require('../config/redis');

const FIXTURE = {
  code: 'CSCI 999',
  name: 'Catalog Fixture',
  department: 'Computer Science',
  university: 'University of Dayton',
  credits: '3',
  description: 'Fixture course for catalog tests.',
  prerequisites: 'CSCI 151',
  catalogYear: '2026-2027',
};

function accessToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: '15m' }
  );
}

async function createStudent() {
  const email = `courses-${Date.now()}-${Math.random().toString(16).slice(2)}@university.edu`;
  const userResult = await pool.query(
    `INSERT INTO users (email, role, is_verified)
     VALUES ($1, 'student', TRUE)
     RETURNING id, email, role`,
    [email]
  );
  const user = userResult.rows[0];

  await pool.query(
    `INSERT INTO profiles (user_id, name, department)
     VALUES ($1, 'Course Test Student', 'Computer Science')`,
    [user.id]
  );

  return user;
}

let fixtureId;

beforeAll(async () => {
  await connectRedis();
  await pool.query(
    'DELETE FROM courses WHERE code = $1 AND university = $2',
    [FIXTURE.code, FIXTURE.university]
  );
  const inserted = await pool.query(
    `INSERT INTO courses (
       code, name, department, university, credits, description, prerequisites, catalog_year
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      FIXTURE.code,
      FIXTURE.name,
      FIXTURE.department,
      FIXTURE.university,
      FIXTURE.credits,
      FIXTURE.description,
      FIXTURE.prerequisites,
      FIXTURE.catalogYear,
    ]
  );
  fixtureId = inserted.rows[0].id;
});

afterAll(async () => {
  if (fixtureId) {
    await pool.query('DELETE FROM courses WHERE id = $1', [fixtureId]);
  }
  await client.quit();
  await pool.end();
});

describe('course catalog', () => {
  test('GET /api/courses returns the fixture course', async () => {
    const user = await createStudent();
    const token = accessToken(user);

    const response = await request(app)
      .get('/api/courses')
      .query({ q: FIXTURE.code })
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.courses).toEqual([
      expect.objectContaining({
        id: fixtureId,
        code: FIXTURE.code,
        name: FIXTURE.name,
        credits: FIXTURE.credits,
        prerequisites: FIXTURE.prerequisites,
        catalogYear: FIXTURE.catalogYear,
      }),
    ]);
  });

  test('GET /api/courses matches the department', async () => {
    const user = await createStudent();
    const token = accessToken(user);

    const response = await request(app)
      .get('/api/courses')
      .query({ q: FIXTURE.department })
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.courses).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: fixtureId, department: FIXTURE.department }),
    ]));
  });

  test('POST /api/profile/courses adds a catalog course once', async () => {
    const user = await createStudent();
    const token = accessToken(user);

    const added = await request(app)
      .post('/api/profile/courses')
      .set('Authorization', `Bearer ${token}`)
      .send({ courseId: fixtureId, semester: 'Fall', year: 2026 });

    expect(added.status).toBe(200);
    expect(added.body.message).toBe('Course added successfully');

    const duplicate = await request(app)
      .post('/api/profile/courses')
      .set('Authorization', `Bearer ${token}`)
      .send({ courseId: fixtureId, semester: 'Spring', year: 2027 });

    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('This course is already on your profile.');
  });

  test('POST /api/profile/courses rejects an unknown course', async () => {
    const user = await createStudent();
    const token = accessToken(user);

    const response = await request(app)
      .post('/api/profile/courses')
      .set('Authorization', `Bearer ${token}`)
      .send({ courseId: '00000000-0000-4000-8000-000000000099' });

    expect(response.status).toBe(404);
    expect(response.body.error).toBe('Course not found');
  });

  test('POST /api/profile/courses rejects a semester longer than 50 characters', async () => {
    const user = await createStudent();
    const token = accessToken(user);

    const response = await request(app)
      .post('/api/profile/courses')
      .set('Authorization', `Bearer ${token}`)
      .send({ courseId: fixtureId, semester: 'F'.repeat(51) });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Validation failed');
  });
});
