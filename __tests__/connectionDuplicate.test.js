jest.mock('../src/config/database', () => ({
  query: jest.fn(),
}));

jest.mock('../src/middleware/auth', () => ({
  authenticateToken: (req, res, next) => {
    req.user = { id: 'user-123' };
    next();
  },
}));

jest.mock('../src/services/notificationService', () => ({
  notifyConnectionRequest: jest.fn(),
  notifyConnectionAccepted: jest.fn(),
}));

jest.mock('../src/services/matchingService', () => ({
  calculateMatchScore: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const pool = require('../src/config/database');
const notificationService = require('../src/services/notificationService');
const matchingService = require('../src/services/matchingService');
const connectionsRouter = require('../src/routes/connections');

const app = express();
app.use(express.json());
app.use('/', connectionsRouter);
app.use((err, req, res, next) => {
  res.status(500).json({ error: err.message });
});

describe('POST /:userId duplicate connection handling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    matchingService.calculateMatchScore.mockResolvedValue(85);
  });

  test('returns 409 when a connection exists in either direction', async () => {
    pool.query.mockResolvedValueOnce({ rows: [] });

    const response = await request(app).post('/user-456');

    expect(response.status).toBe(409);
    expect(response.body.error).toBe(
      'You have already sent a connection request to this student.'
    );

    const [query, values] = pool.query.mock.calls[0];
    expect(query).toMatch(/WHERE\s+\(user_id = \$1 AND connected_user_id = \$2\)/);
    expect(query).toMatch(/OR\s+\(user_id = \$2 AND connected_user_id = \$1\)/);
    expect(values).toEqual(['user-123', 'user-456', 85]);
    expect(notificationService.notifyConnectionRequest).not.toHaveBeenCalled();
  });

  test('sends a request when no connection exists', async () => {
    const connection = {
      id: 'connection-1',
      user_id: 'user-123',
      connected_user_id: 'user-456',
      status: 'pending',
    };

    pool.query
      .mockResolvedValueOnce({ rows: [connection] })
      .mockResolvedValueOnce({ rows: [{ name: 'Test Student' }] });

    const response = await request(app).post('/user-456');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Connection request sent');
    expect(response.body.connection).toEqual(connection);
    expect(notificationService.notifyConnectionRequest).toHaveBeenCalledWith(
      'user-456',
      'user-123',
      'Test Student'
    );
  });
});
