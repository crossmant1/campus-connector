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

const express = require('express');
const request = require('supertest');
const pool = require('../src/config/database');
const conversationAccess = require('../src/services/conversationAccess');
const messagesRouter = require('../src/routes/messages');

const app = express();
app.use(express.json());
app.use('/', messagesRouter);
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

describe('Message routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /conversations/direct', () => {
    test('returns 403 when the pair is not accepted', async () => {
      pool.query.mockResolvedValue({ rows: [] });

      const response = await request(app)
        .post('/conversations/direct')
        .send({ recipientId: 'user-456' });

      expect(response.status).toBe(403);
      expect(response.body.error).toBe('You can only message accepted connections');
      expect(pool.connect).not.toHaveBeenCalled();
    });

    test('returns the existing conversation when the pair is accepted', async () => {
      pool.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
      const client = mockClient();
      client.query.mockImplementation((sql) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
          return Promise.resolve({});
        }
        if (String(sql).includes("c.type = 'direct'")) {
          return Promise.resolve({ rows: [{ id: 'conv-1' }] });
        }
        return Promise.resolve({ rows: [] });
      });

      const response = await request(app)
        .post('/conversations/direct')
        .send({ recipientId: 'aaa-user' });

      expect(response.status).toBe(200);
      expect(response.body.conversationId).toBe('conv-1');
      expect(client.query).toHaveBeenCalledWith(
        'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
        ['aaa-user', 'user-123']
      );
      expect(client.query).not.toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO conversations'),
        expect.anything()
      );
    });

    test('creates a conversation and both participants when none exists', async () => {
      pool.query.mockResolvedValue({ rows: [{ '?column?': 1 }] });
      const client = mockClient();
      client.query.mockImplementation((sql) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
          return Promise.resolve({});
        }
        if (String(sql).includes('INSERT INTO conversations')) {
          return Promise.resolve({ rows: [{ id: 'conv-new' }] });
        }
        return Promise.resolve({ rows: [] });
      });

      const response = await request(app)
        .post('/conversations/direct')
        .send({ recipientId: 'user-456' });

      expect(response.status).toBe(200);
      expect(response.body.conversationId).toBe('conv-new');
      expect(client.query).toHaveBeenCalledWith(
        'SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))',
        ['user-123', 'user-456']
      );
      expect(client.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO conversation_participants'),
        ['conv-new', 'user-123', 'user-456']
      );
    });
  });

  describe('GET /conversations/:conversationId/messages', () => {
    test('returns 403 for a non-participant', async () => {
      pool.query.mockImplementation((sql) => {
        if (String(sql).includes('is_participant')) {
          return Promise.resolve({ rows: [{ type: 'direct', is_participant: false }] });
        }
        return Promise.resolve({ rows: [] });
      });

      const response = await request(app).get('/conversations/conv-1/messages');

      expect(response.status).toBe(403);
      expect(response.body.error).toBe('Not a participant of this conversation');
    });

    test('returns 403 when a direct connection is no longer accepted', async () => {
      pool.query.mockImplementation((sql) => {
        if (String(sql).includes('is_participant')) {
          return Promise.resolve({ rows: [{ type: 'direct', is_participant: true }] });
        }
        if (String(sql).includes('user_id <>')) {
          return Promise.resolve({ rows: [{ user_id: 'user-456' }] });
        }
        return Promise.resolve({ rows: [] });
      });

      const response = await request(app).get('/conversations/conv-1/messages');

      expect(response.status).toBe(403);
      expect(response.body.error).toBe('You can only message accepted connections');
    });
  });
});

describe('conversation access', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('denies a stranger on a direct thread', async () => {
    pool.query.mockResolvedValue({ rows: [{ type: 'direct', is_participant: false }] });

    const access = await conversationAccess.getConversationAccess('user-123', 'conv-1');

    expect(access.allowed).toBe(false);
    expect(access.reason).toBe('not_participant');
  });

  test('allows a participant on a group thread', async () => {
    pool.query.mockResolvedValue({ rows: [{ type: 'group', is_participant: true }] });

    const access = await conversationAccess.getConversationAccess('user-123', 'conv-1');

    expect(access).toEqual({ allowed: true, type: 'group' });
  });
});
