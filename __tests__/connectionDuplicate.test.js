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

function mockClient() {
  const client = {
    query: jest.fn(),
    release: jest.fn(),
  };
  pool.connect.mockResolvedValue(client);
  return client;
}

function mockPairLookup(client, existing, connection) {
  client.query.mockImplementation((sql) => {
    if (String(sql).includes('FROM profiles')) {
      return Promise.resolve({ rows: [{ name: 'Test Student' }] });
    }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return Promise.resolve({});
    }
    if (String(sql).includes('FOR UPDATE')) {
      return Promise.resolve({ rows: existing });
    }
    if (String(sql).includes('DELETE FROM connections')) {
      return Promise.resolve({ rows: [] });
    }
    if (String(sql).includes('UPDATE connections') || String(sql).includes('INSERT INTO connections')) {
      return Promise.resolve({ rows: [connection] });
    }
    return Promise.resolve({ rows: [] });
  });
}

describe('POST /:userId duplicate connection handling', () => {
  const revived = {
    id: 'connection-1',
    user_id: 'user-123',
    connected_user_id: 'user-456',
    status: 'pending',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    matchingService.calculateMatchScore.mockResolvedValue(85);
    notificationService.notifyConnectionRequest.mockResolvedValue({ id: 'note-1' });
  });

  test('locks and checks the pair in either direction', async () => {
    const client = mockClient();
    mockPairLookup(client, [{
      id: 'connection-1',
      user_id: 'user-123',
      connected_user_id: 'user-456',
      status: 'pending',
    }]);

    const response = await request(app).post('/user-456');

    expect(response.status).toBe(409);
    expect(response.body.error).toBe(
      'You have already sent a connection request to this student.'
    );

    const lookup = client.query.mock.calls.find(([sql]) => String(sql).includes('FOR UPDATE'));
    expect(lookup[0]).toMatch(/WHERE\s+\(user_id = \$1 AND connected_user_id = \$2\)/);
    expect(lookup[0]).toMatch(/OR\s+\(user_id = \$2 AND connected_user_id = \$1\)/);
    expect(lookup[0]).toMatch(/ORDER BY created_at, id/);
    expect(lookup[1]).toEqual(['user-123', 'user-456']);
    expect(notificationService.notifyConnectionRequest).not.toHaveBeenCalled();
  });

  test('returns 409 when the other student already sent a request', async () => {
    const client = mockClient();
    mockPairLookup(client, [{
      id: 'connection-1',
      user_id: 'user-456',
      connected_user_id: 'user-123',
      status: 'pending',
    }]);

    const response = await request(app).post('/user-456');

    expect(response.status).toBe(409);
    expect(response.body.error).toBe(
      'This student already sent you a connection request.'
    );
    expect(notificationService.notifyConnectionRequest).not.toHaveBeenCalled();
  });

  test('returns 409 when the students are already connected', async () => {
    const client = mockClient();
    mockPairLookup(client, [{
      id: 'connection-1',
      user_id: 'user-456',
      connected_user_id: 'user-123',
      status: 'accepted',
    }]);

    const response = await request(app).post('/user-456');

    expect(response.status).toBe(409);
    expect(response.body.error).toBe(
      'You are already connected with this student.'
    );
  });

  test('reopens a rejected pair as a pending request from the new sender', async () => {
    const client = mockClient();
    mockPairLookup(client, [
      {
        id: 'old-1',
        user_id: 'user-456',
        connected_user_id: 'user-123',
        status: 'rejected',
      },
      {
        id: 'old-2',
        user_id: 'user-123',
        connected_user_id: 'user-456',
        status: 'rejected',
      },
    ], revived);

    const response = await request(app).post('/user-456');

    expect(response.status).toBe(200);
    expect(response.body.connection).toEqual(revived);

    const deleted = client.query.mock.calls.find(([sql]) => String(sql).includes('DELETE FROM connections'));
    expect(deleted[1]).toEqual([['old-2']]);

    const updated = client.query.mock.calls.find(([sql]) => String(sql).includes('UPDATE connections'));
    expect(updated[0]).toMatch(/created_at = CURRENT_TIMESTAMP/);
    expect(updated[1]).toEqual(['user-123', 'user-456', 85, 'old-1']);
    expect(notificationService.notifyConnectionRequest).toHaveBeenCalledWith(
      'user-456',
      'user-123',
      'Test Student',
      expect.objectContaining({ deferEmit: true })
    );
    expect(notificationService.emitNotification).toHaveBeenCalledWith('user-456', { id: 'note-1' });
  });

  test('sends a request when no connection exists', async () => {
    const client = mockClient();
    mockPairLookup(client, [], revived);

    const response = await request(app).post('/user-456');

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Connection request sent');
    expect(response.body.connection).toEqual(revived);
    expect(matchingService.calculateMatchScore).toHaveBeenCalledWith(
      'user-123',
      'user-456',
      client
    );
    expect(notificationService.notifyConnectionRequest).toHaveBeenCalledWith(
      'user-456',
      'user-123',
      'Test Student',
      expect.objectContaining({ client, deferEmit: true })
    );
  });

  test('maps a unique violation to the conflicting connection', async () => {
    const client = mockClient();
    const conflict = {
      id: 'connection-1',
      user_id: 'user-456',
      connected_user_id: 'user-123',
      status: 'pending',
    };

    client.query.mockImplementation((sql) => {
      if (String(sql).includes('FROM profiles')) {
        return Promise.resolve({ rows: [{ name: 'Test Student' }] });
      }
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return Promise.resolve({});
      }
      if (String(sql).includes('FOR UPDATE')) {
        return Promise.resolve({ rows: [] });
      }
      if (String(sql).includes('INSERT INTO connections')) {
        const error = new Error('duplicate key');
        error.code = '23505';
        return Promise.reject(error);
      }
      if (String(sql).includes('FROM connections')) {
        return Promise.resolve({ rows: [conflict] });
      }
      return Promise.resolve({ rows: [] });
    });

    const response = await request(app).post('/user-456');

    expect(response.status).toBe(409);
    expect(response.body.error).toBe(
      'This student already sent you a connection request.'
    );
    expect(notificationService.notifyConnectionRequest).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalled();
  });

  test('uses the portfolio message when the unique-violation lookup fails', async () => {
    const client = mockClient();

    client.query.mockImplementation((sql) => {
      if (String(sql).includes('FROM profiles')) {
        return Promise.resolve({ rows: [{ name: 'Test Student' }] });
      }
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return Promise.resolve({});
      }
      if (String(sql).includes('FOR UPDATE')) {
        return Promise.resolve({ rows: [] });
      }
      if (String(sql).includes('INSERT INTO connections')) {
        const error = new Error('duplicate key');
        error.code = '23505';
        return Promise.reject(error);
      }
      if (String(sql).includes('FROM connections')) {
        return Promise.reject(new Error('lookup failed'));
      }
      return Promise.resolve({ rows: [] });
    });

    const response = await request(app).post('/user-456');

    expect(response.status).toBe(409);
    expect(response.body.error).toBe(
      'You have already sent a connection request to this student.'
    );
    expect(client.release).toHaveBeenCalled();
  });
});
