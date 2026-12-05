const pool = require('../config/database');

const NOT_CONNECTED = 'You can only message accepted connections';

async function hasAcceptedConnection(userId, otherUserId, db = pool) {
  if (!userId || !otherUserId || userId === otherUserId) {
    return false;
  }

  const result = await db.query(
    `SELECT 1
     FROM connections
     WHERE status = 'accepted'
       AND (
         (user_id = $1 AND connected_user_id = $2)
         OR (user_id = $2 AND connected_user_id = $1)
       )
     LIMIT 1`,
    [userId, otherUserId]
  );

  return result.rows.length > 0;
}

async function getConversationAccess(userId, conversationId, db = pool) {
  const result = await db.query(
    `SELECT c.type,
            EXISTS (
              SELECT 1
              FROM conversation_participants cp
              WHERE cp.conversation_id = c.id
                AND cp.user_id = $2
            ) AS is_participant
     FROM conversations c
     WHERE c.id = $1`,
    [conversationId, userId]
  );

  if (result.rows.length === 0) {
    return { allowed: false, reason: 'not_found' };
  }

  const conversation = result.rows[0];
  if (!conversation.is_participant) {
    return { allowed: false, reason: 'not_participant', type: conversation.type };
  }

  if (conversation.type === 'direct') {
    const other = await db.query(
      `SELECT user_id
       FROM conversation_participants
       WHERE conversation_id = $1
         AND user_id <> $2
       LIMIT 1`,
      [conversationId, userId]
    );

    if (other.rows.length === 0) {
      return { allowed: false, reason: 'not_connected', type: 'direct' };
    }

    const connected = await hasAcceptedConnection(userId, other.rows[0].user_id, db);
    if (!connected) {
      return { allowed: false, reason: 'not_connected', type: 'direct' };
    }
  }

  return { allowed: true, type: conversation.type };
}

function accessError(access) {
  if (access.reason === 'not_connected') {
    return NOT_CONNECTED;
  }
  return 'Not a participant of this conversation';
}

module.exports = {
  NOT_CONNECTED,
  hasAcceptedConnection,
  getConversationAccess,
  accessError,
};
