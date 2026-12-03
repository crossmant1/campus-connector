
jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  connect: jest.fn(),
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
  emitNotification: jest.fn(),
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

function mockClient(query) {
  const client = {
    query: query || jest.fn(),
    release: jest.fn(),
  };
  pool.connect.mockResolvedValue(client);
  return client;
}

function mockSendQueries(client, { profile, existing, connection }) {
  client.query.mockImplementation((sql) => {
    if (String(sql).includes('FROM profiles')) {
      return Promise.resolve({ rows: profile });
    }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return Promise.resolve({});
    }
    if (String(sql).includes('FOR UPDATE')) {
      return Promise.resolve({ rows: existing });
    }
    if (String(sql).includes('INSERT INTO connections')) {
      return Promise.resolve({ rows: [connection] });
    }
    return Promise.resolve({ rows: [] });
  });
}

describe('Connection Routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /:userId', () => {
    test('prevents users from connecting with themselves', async () => {
      const response = await request(app).post('/user-123');

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Cannot connect with yourself');
      expect(pool.connect).not.toHaveBeenCalled();
    });

    test('requires a sender profile before writing a connection', async () => {
      const client = mockClient();
      mockSendQueries(client, { profile: [], existing: [] });

      const response = await request(app).post('/user-456');

      expect(response.status).toBe(400);
      expect(response.body.error).toBe(
        'Complete your profile before sending a connection request.'
      );
      expect(notificationService.notifyConnectionRequest).not.toHaveBeenCalled();
      expect(client.release).toHaveBeenCalled();
    });

    test('sends a connection request', async () => {
      const connection = {
        id: 'connection-1',
        user_id: 'user-123',
        connected_user_id: 'user-456',
        status: 'pending',
      };
      const client = mockClient();
      mockSendQueries(client, {
        profile: [{ name: 'Test Student' }],
        existing: [],
        connection,
      });
      matchingService.calculateMatchScore.mockResolvedValueOnce(85);
      notificationService.notifyConnectionRequest.mockResolvedValueOnce({ id: 'note-1' });

      const response = await request(app).post('/user-456');

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Connection request sent');
      expect(response.body.connection).toEqual(connection);
      expect(notificationService.notifyConnectionRequest).toHaveBeenCalledWith(
        'user-456',
        'user-123',
        'Test Student',
        expect.objectContaining({ client, deferEmit: true })
      );
      expect(notificationService.emitNotification).toHaveBeenCalledWith(
        'user-456',
        { id: 'note-1' }
      );
      expect(matchingService.calculateMatchScore).toHaveBeenCalledWith(
        'user-123',
        'user-456',
        client
      );
      expect(client.release).toHaveBeenCalled();
    });

    test('rejects duplicate connection requests', async () => {
      const client = mockClient();
      mockSendQueries(client, {
        profile: [{ name: 'Test Student' }],
        existing: [{
          id: 'connection-1',
          user_id: 'user-123',
          connected_user_id: 'user-456',
          status: 'pending',
        }],
      });

      const response = await request(app).post('/user-456');

      expect(response.status).toBe(409);
      expect(response.body.error).toBe(
        'You have already sent a connection request to this student.'
      );
      expect(matchingService.calculateMatchScore).not.toHaveBeenCalled();
      expect(notificationService.notifyConnectionRequest).not.toHaveBeenCalled();
    });

    test('handles database errors', async () => {
      const client = mockClient();
      mockSendQueries(client, {
        profile: [{ name: 'Test Student' }],
        existing: [],
      });
      matchingService.calculateMatchScore.mockRejectedValueOnce(
        new Error('Database error')
      );

      const response = await request(app).post('/user-456');

      expect(response.status).toBe(500);
      expect(client.release).toHaveBeenCalled();
    });
  });

  describe('PUT /:connectionId/accept', () => {
    test('accepts a connection request', async () => {
      const connection = {
        id: 'connection-1',
        user_id: 'user-456',
        status: 'accepted',
      };

      pool.query
        .mockResolvedValueOnce({ rows: [connection] })
        .mockResolvedValueOnce({
          rows: [{ name: 'Test Student' }],
        });

      notificationService.notifyConnectionAccepted.mockResolvedValueOnce();

      const response = await request(app).put('/connection-1/accept');

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Connection accepted');
      expect(response.body.connection).toEqual(connection);

      expect(notificationService.notifyConnectionAccepted).toHaveBeenCalledWith(
        'user-456',
        'user-123',
        'Test Student'
      );
    });

    test('returns 404 if the request cannot be found', async () => {
      pool.query.mockResolvedValueOnce({ rows: [] });

      const response = await request(app).put('/connection-1/accept');

      expect(response.status).toBe(404);
      expect(response.body.error).toBe('Connection request not found');
    });

    test('handles database errors', async () => {
      pool.query.mockRejectedValueOnce(new Error('Database error'));

      const response = await request(app).put('/connection-1/accept');

      expect(response.status).toBe(500);
    });
  });

  describe('PUT /:connectionId/reject', () => {
    test('rejects a connection request', async () => {
      pool.query.mockResolvedValueOnce({ rows: [] });

      const response = await request(app).put('/connection-1/reject');

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Connection rejected');
    });

    test('handles database errors', async () => {
      pool.query.mockRejectedValueOnce(new Error('Database error'));

      const response = await request(app).put('/connection-1/reject');

      expect(response.status).toBe(500);
    });
  });

  describe('GET /', () => {
    test('returns accepted connections', async () => {
      const connections = [{ id: 'connection-1' }];

      pool.query.mockResolvedValueOnce({ rows: connections });

      const response = await request(app).get('/');

      expect(response.status).toBe(200);
      expect(response.body.connections).toEqual(connections);
    });

    test('handles database errors', async () => {
      pool.query.mockRejectedValueOnce(new Error('Database error'));

      const response = await request(app).get('/');

      expect(response.status).toBe(500);
    });
  });

  describe('GET /pending', () => {
    test('returns pending connection requests', async () => {
      const requests = [{ id: 'connection-2' }];

      pool.query.mockResolvedValueOnce({ rows: requests });

      const response = await request(app).get('/pending');

      expect(response.status).toBe(200);
      expect(response.body.requests).toEqual(requests);
    });

    test('handles database errors', async () => {
      pool.query.mockRejectedValueOnce(new Error('Database error'));

      const response = await request(app).get('/pending');

      expect(response.status).toBe(500);
    });
  });
});
