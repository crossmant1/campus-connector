jest.mock('../src/config/database', () => ({
  connect: jest.fn(),
}));

const pool = require('../src/config/database');
const matchingService = require('../src/services/matchingService');

function createClient(rows) {
  const client = {
    query: jest.fn().mockResolvedValue({ rows }),
    release: jest.fn(),
  };
  pool.connect.mockResolvedValueOnce(client);
  return client;
}

function candidate(id, overrides = {}) {
  return {
    id,
    name: id,
    first_course_count: '2',
    second_course_count: '2',
    shared_courses: '0',
    first_interest_count: '1',
    second_interest_count: '1',
    shared_interests: '0',
    first_availability: [],
    second_availability: [],
    ...overrides,
  };
}

describe('Matching service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('calculateMatchScore', () => {
    test('weights shared courses, interests, and overlapping weekly schedules', async () => {
      const row = {
        shared_courses: '1',
        first_course_count: '2',
        second_course_count: '2',
        shared_interests: '1',
        first_interest_count: '2',
        second_interest_count: '1',
        first_availability: [{ dayOfWeek: 1, startTime: '09:00', endTime: '11:00' }],
        second_availability: [{ dayOfWeek: 1, startTime: '10:00', endTime: '12:00' }],
      };
      const client = createClient([row]);

      await expect(matchingService.calculateMatchScore('student-1', 'student-2'))
        .resolves.toBe(38.33);

      expect(client.query).toHaveBeenCalledWith(expect.stringContaining('user_interests'), [
        'student-1', 'student-2',
      ]);
      expect(client.query.mock.calls[0][0]).toContain('weekly_availability');
      expect(client.query.mock.calls[0][0]).not.toContain('user_skills');
      expect(client.release).toHaveBeenCalled();
    });

    test('returns zero when profiles have no shared matching criteria', async () => {
      createClient([{
        shared_courses: '0',
        first_course_count: '2',
        second_course_count: '1',
        shared_interests: '0',
        first_interest_count: '1',
        second_interest_count: '2',
        first_availability: [{ dayOfWeek: 1, startTime: '09:00', endTime: '10:00' }],
        second_availability: [{ dayOfWeek: 2, startTime: '09:00', endTime: '10:00' }],
      }]);

      await expect(matchingService.calculateMatchScore('student-1', 'student-2'))
        .resolves.toBe(0);
    });
  });

  describe('getSuggestedConnections', () => {
    test('ranks all candidates by score before applying the requested limit', async () => {
      const bestMatch = candidate('best-match', {
        shared_courses: '2',
        shared_interests: '1',
        first_availability: [{ dayOfWeek: 3, startTime: '13:00', endTime: '15:00' }],
        second_availability: [{ dayOfWeek: 3, startTime: '13:00', endTime: '15:00' }],
      });
      const interestMatch = candidate('interest-match', {
        shared_interests: '1',
      });
      const courseMatch = candidate('course-match', {
        shared_courses: '1',
      });
      const client = createClient([courseMatch, interestMatch, bestMatch]);

      const suggestions = await matchingService.getSuggestedConnections('student-1', 2);

      expect(suggestions.map(({ id, matchScore }) => ({ id, matchScore }))).toEqual([
        { id: 'best-match', matchScore: 100 },
        { id: 'interest-match', matchScore: 30 },
      ]);
      expect(client.query.mock.calls[0][0]).not.toContain('LIMIT 50');
      expect(client.release).toHaveBeenCalled();
    });
  });
});
