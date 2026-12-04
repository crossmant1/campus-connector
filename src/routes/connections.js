const express = require('express');
const pool = require('../config/database');
const { authenticateToken } = require('../middleware/auth');
const notificationService = require('../services/notificationService');
const matchingService = require('../services/matchingService');

const router = express.Router();

const ALREADY_SENT = 'You have already sent a connection request to this student.';
const ALREADY_RECEIVED = 'This student already sent you a connection request.';
const ALREADY_CONNECTED = 'You are already connected with this student.';

function activeConflictMessage(rows, userId) {
  const active = rows.find((row) => row.status === 'pending' || row.status === 'accepted');
  if (!active) {
    return null;
  }
  if (active.status === 'accepted') {
    return ALREADY_CONNECTED;
  }
  if (active.user_id === userId) {
    return ALREADY_SENT;
  }
  return ALREADY_RECEIVED;
}

async function rollback(client) {
  try {
    await client.query('ROLLBACK');
  } catch {
    // No transaction was open.
  }
}

// Send connection request
router.post('/:userId', authenticateToken, async (req, res, next) => {
  const userId = req.user.id;
  const { userId: targetUserId } = req.params;

  if (userId === targetUserId) {
    return res.status(400).json({ error: 'Cannot connect with yourself' });
  }

  let client;
  try {
    client = await pool.connect();

    const senderProfile = await client.query(
      'SELECT name FROM profiles WHERE user_id = $1',
      [userId]
    );
    if (senderProfile.rows.length === 0) {
      return res.status(400).json({
        error: 'Complete your profile before sending a connection request.',
      });
    }

    await client.query('BEGIN');

    const existing = await client.query(
      `SELECT id, user_id, connected_user_id, status
       FROM connections
       WHERE (user_id = $1 AND connected_user_id = $2)
          OR (user_id = $2 AND connected_user_id = $1)
       ORDER BY created_at, id
       FOR UPDATE`,
      [userId, targetUserId]
    );

    const conflict = activeConflictMessage(existing.rows, userId);
    if (conflict) {
      await rollback(client);
      return res.status(409).json({ error: conflict });
    }

    const matchScore = await matchingService.calculateMatchScore(userId, targetUserId, client);
    const rejected = existing.rows.filter((row) => row.status === 'rejected');
    let connection;

    if (rejected.length > 0) {
      const [keep, ...extras] = rejected;
      if (extras.length > 0) {
        await client.query(
          'DELETE FROM connections WHERE id = ANY($1::uuid[])',
          [extras.map((row) => row.id)]
        );
      }

      const updated = await client.query(
        `UPDATE connections
         SET user_id = $1,
             connected_user_id = $2,
             match_score = $3,
             status = 'pending',
             created_at = CURRENT_TIMESTAMP
         WHERE id = $4
         RETURNING *`,
        [userId, targetUserId, matchScore, keep.id]
      );
      connection = updated.rows[0];
    } else {
      const inserted = await client.query(
        `INSERT INTO connections (user_id, connected_user_id, match_score, status)
         VALUES ($1, $2, $3, 'pending')
         RETURNING *`,
        [userId, targetUserId, matchScore]
      );
      connection = inserted.rows[0];
    }

    const notification = await notificationService.notifyConnectionRequest(
      targetUserId,
      userId,
      senderProfile.rows[0].name,
      { client, deferEmit: true }
    );

    await client.query('COMMIT');
    notificationService.emitNotification(targetUserId, notification);

    res.json({ message: 'Connection request sent', connection });
  } catch (error) {
    if (client) {
      await rollback(client);
    }
    if (error.code === '23505' && client) {
      try {
        const existing = await client.query(
          `SELECT id, user_id, connected_user_id, status
           FROM connections
           WHERE (user_id = $1 AND connected_user_id = $2)
              OR (user_id = $2 AND connected_user_id = $1)`,
          [userId, targetUserId]
        );
        return res.status(409).json({
          error: activeConflictMessage(existing.rows, userId) || ALREADY_SENT,
        });
      } catch {
        return res.status(409).json({ error: ALREADY_SENT });
      }
    }
    next(error);
  } finally {
    if (client) {
      client.release();
    }
  }
});

// Accept connection request
router.put('/:connectionId/accept', authenticateToken, async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { connectionId } = req.params;

    const result = await pool.query(
      `UPDATE connections 
       SET status = 'accepted'
       WHERE id = $1 AND connected_user_id = $2 AND status = 'pending'
       RETURNING *`,
      [connectionId, userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Connection request not found' });
    }

    const accepterProfile = await pool.query(
      'SELECT name FROM profiles WHERE user_id = $1',
      [userId]
    );

    await notificationService.notifyConnectionAccepted(
      result.rows[0].user_id,
      userId,
      accepterProfile.rows[0].name
    );

    res.json({ message: 'Connection accepted', connection: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

// Reject connection request
router.put('/:connectionId/reject', authenticateToken, async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { connectionId } = req.params;

    await pool.query(
      `UPDATE connections 
       SET status = 'rejected'
       WHERE id = $1 AND connected_user_id = $2 AND status = 'pending'`,
      [connectionId, userId]
    );

    res.json({ message: 'Connection rejected' });
  } catch (error) {
    next(error);
  }
});

// Get user connections
router.get('/', authenticateToken, async (req, res, next) => {
  try {
    const userId = req.user.id;

    const result = await pool.query(
      `SELECT c.*, p.name, p.profile_picture, p.university, p.department
       FROM connections c
       INNER JOIN profiles p ON (
         CASE 
           WHEN c.user_id = $1 THEN c.connected_user_id = p.user_id
           ELSE c.user_id = p.user_id
         END
       )
       WHERE (c.user_id = $1 OR c.connected_user_id = $1) AND c.status = 'accepted'
       ORDER BY c.created_at DESC`,
      [userId]
    );

    res.json({ connections: result.rows });
  } catch (error) {
    next(error);
  }
});

// Get pending connection requests
router.get('/pending', authenticateToken, async (req, res, next) => {
  try {
    const userId = req.user.id;

    const result = await pool.query(
      `SELECT c.*, p.name, p.profile_picture, p.university, p.department
       FROM connections c
       INNER JOIN profiles p ON c.user_id = p.user_id
       WHERE c.connected_user_id = $1 AND c.status = 'pending'
       ORDER BY c.created_at DESC`,
      [userId]
    );

    res.json({ requests: result.rows });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
