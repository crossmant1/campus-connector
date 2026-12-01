jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  connect: jest.fn(),
}));

const pool = require('../src/config/database');
const profileController = require('../src/controllers/profileController');

const userId = '00000000-0000-4000-8000-000000000001';
const courseId = '00000000-0000-4000-8000-000000000010';
const profile = { user_id: userId, name: 'Test Student' };
const selectedCourse = { id: courseId, code: 'CS101', name: 'Intro', department: 'CS', university: 'UD' };
const availability = [{ dayOfWeek: 1, startTime: '09:00', endTime: '10:00' }];

function createResponse() {
  const res = {
    status: jest.fn(),
    json: jest.fn(),
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

function createClient(queryImplementation = jest.fn()) {
  const client = {
    query: queryImplementation,
    release: jest.fn(),
  };
  pool.connect.mockResolvedValue(client);
  return client;
}

describe('Profile controller', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('updateProfile', () => {
    test.each([
      [{ weeklyAvailability: availability }, 'At least one course is required'],
      [{ courseIds: [courseId] }, 'At least one valid weekly availability block is required'],
      [{ courseIds: [courseId], weeklyAvailability: [] }, 'At least one valid weekly availability block is required'],
      [{ courseIds: [courseId], weeklyAvailability: [{ dayOfWeek: 1, startTime: '11:00', endTime: '10:00' }] }, 'At least one valid weekly availability block is required'],
    ])('rejects incomplete or invalid input', async (body, expectedError) => {
      const res = createResponse();
      await profileController.updateProfile({ user: { id: userId }, body }, res, jest.fn());

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: expectedError });
      expect(pool.connect).not.toHaveBeenCalled();
    });

    test('saves availability and replaces course selections in one transaction', async () => {
      const keptCourse = { ...selectedCourse, semester: 'Fall', year: 2026 };
      const client = createClient(jest.fn()
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: courseId }] }) // course validation
        .mockResolvedValueOnce({ rows: [profile] }) // profile update
        .mockResolvedValueOnce({ rows: [] }) // remove old course selections
        .mockResolvedValueOnce({ rows: [] }) // attach selected course
        .mockResolvedValueOnce({ rows: [keptCourse] }) // saved enrollments
        .mockResolvedValueOnce({ rows: [] })); // COMMIT
      const res = createResponse();

      await profileController.updateProfile({
        user: { id: userId },
        body: { name: 'Test Student', courseIds: [courseId], weeklyAvailability: availability },
      }, res, jest.fn());

      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({
        profile: { ...profile, courses: [expect.objectContaining({ semester: 'Fall', year: 2026 })] },
      });
      expect(client.query).toHaveBeenCalledWith(
        expect.stringContaining('uc.semester, uc.year'),
        [userId, [courseId]]
      );
      expect(client.query).toHaveBeenNthCalledWith(2,
        expect.stringContaining('FROM courses WHERE id = ANY($1::uuid[])'), [[courseId]]);
      expect(client.query).toHaveBeenNthCalledWith(3,
        expect.stringContaining('weekly_availability = $8::jsonb'),
        ['Test Student', undefined, undefined, undefined, undefined, undefined, undefined,
          JSON.stringify(availability), userId]);
      expect(client.query).toHaveBeenCalledWith(
        expect.stringContaining('NOT (course_id = ANY($2::uuid[]))'),
        [userId, [courseId]]
      );
      expect(client.query).toHaveBeenCalledWith(
        expect.stringContaining('ON CONFLICT (user_id, course_id) DO NOTHING'),
        [userId, courseId]
      );
      expect(client.query).not.toHaveBeenCalledWith('DELETE FROM user_courses WHERE user_id = $1', [userId]);
      expect(client.query).toHaveBeenCalledWith('COMMIT');
      expect(client.release).toHaveBeenCalled();
    });

    test('rejects course IDs absent from the catalog without changing the profile', async () => {
      const client = createClient(jest.fn()
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // course validation
        .mockResolvedValueOnce({ rows: [] })); // ROLLBACK
      const res = createResponse();

      await profileController.updateProfile({
        user: { id: userId },
        body: { courseIds: [courseId], weeklyAvailability: availability },
      }, res, jest.fn());

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'One or more selected courses do not exist' });
      expect(client.query).toHaveBeenCalledWith('ROLLBACK');
      expect(client.query).not.toHaveBeenCalledWith(expect.stringContaining('UPDATE profiles'), expect.anything());
      expect(client.release).toHaveBeenCalled();
    });
  });

  test('getProfile reads semester and year from the enrollment', async () => {
    const loaded = {
      ...profile,
      courses: [{ ...selectedCourse, semester: 'Fall', year: 2026 }],
    };
    pool.query.mockResolvedValueOnce({ rows: [loaded] });
    const res = createResponse();

    await profileController.getProfile({ params: { userId } }, res, jest.fn());

    expect(res.json).toHaveBeenCalledWith({ profile: loaded });
    const sql = pool.query.mock.calls[0][0];
    expect(sql).toContain("'semester', uc.semester");
    expect(sql).toContain("'year', uc.year");
    expect(pool.query).toHaveBeenCalledWith(expect.any(String), [userId]);
  });

  test('lists catalog courses by optional search term', async () => {
    const courses = [{ id: courseId, code: 'CS101', name: 'Intro to Programming' }];
    pool.query.mockResolvedValueOnce({ rows: courses });
    const res = createResponse();

    await profileController.getCourses({ query: { search: ' CS101 ' } }, res, jest.fn());

    expect(res.json).toHaveBeenCalledWith({ courses });
    expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('FROM courses'), ['%CS101%']);
  });

  test('attaches an existing course by catalog ID and does not create course records', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: courseId }] })
      .mockResolvedValueOnce({ rows: [{ user_id: userId }] });
    const res = createResponse();

    await profileController.addCourse({
      user: { id: userId },
      body: { courseId, semester: 'Fall', year: 2026 },
    }, res, jest.fn());

    expect(res.json).toHaveBeenCalledWith({ message: 'Course added successfully' });
    expect(pool.query.mock.calls[0][0]).toContain('SELECT id FROM courses WHERE id = $1');
    expect(pool.query.mock.calls[1][0]).toContain('INSERT INTO user_courses');
    expect(pool.query.mock.calls[1][0]).toContain('semester, year');
    expect(pool.query.mock.calls[1][1]).toEqual([userId, courseId, 'Fall', 2026]);
    expect(pool.query.mock.calls[1][0]).not.toContain('INSERT INTO courses');
  });

  test('rejects a course the student already has', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: courseId }] })
      .mockResolvedValueOnce({ rows: [] });
    const res = createResponse();

    await profileController.addCourse({ user: { id: userId }, body: { courseId } }, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'This course is already on your profile.' });
  });
});
