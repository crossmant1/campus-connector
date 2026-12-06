const socketIO = require('socket.io');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const notificationService = require('../services/notificationService');
const { getConversationAccess, accessError } = require('../services/conversationAccess');

let io;

const SEND_LIMIT = 30;
const SEND_WINDOW_MS = 60 * 1000;
const recentSends = new Map();

function withinSendLimit(userId) {
  const now = Date.now();
  const recent = (recentSends.get(userId) || []).filter((timestamp) => now - timestamp < SEND_WINDOW_MS);
  if (recent.length >= SEND_LIMIT) {
    recentSends.set(userId, recent);
    return false;
  }
  recent.push(now);
  recentSends.set(userId, recent);
  return true;
}

function emitConversationError(socket, message) {
  socket.emit('error', { code: 'conversation_error', message });
}

async function assertConversationAccess(userId, conversationId) {
  if (!conversationId) {
    return { ok: false, message: 'Conversation is required' };
  }

  const access = await getConversationAccess(userId, conversationId);
  if (!access.allowed) {
    return { ok: false, message: accessError(access) };
  }

  return { ok: true };
}

const initializeSocket = (server) => {
  io = socketIO(server, {
    cors: {
      origin: process.env.FRONTEND_URL,
      methods: ['GET', 'POST'],
    },
  });

  // Authentication middleware
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      if (!token) {
        return next(new Error('Authentication error'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      socket.userId = decoded.id;
      next();
    } catch (error) {
      next(new Error('Authentication error'));
    }
  });

  io.on('connection', (socket) => {
    console.log(`User connected: ${socket.userId}`);

    // Join user's personal room for notifications
    socket.join(`user:${socket.userId}`);

    // Handle typing indicator
    socket.on('typing', async ({ conversationId } = {}) => {
      try {
        const access = await assertConversationAccess(socket.userId, conversationId);
        if (!access.ok) {
          emitConversationError(socket, access.message);
          return;
        }
        socket.to(`conversation:${conversationId}`).emit('user_typing', {
          userId: socket.userId,
          conversationId,
        });
      } catch (error) {
        emitConversationError(socket, 'Could not update typing status');
      }
    });

    socket.on('stop_typing', async ({ conversationId } = {}) => {
      try {
        const access = await assertConversationAccess(socket.userId, conversationId);
        if (!access.ok) {
          emitConversationError(socket, access.message);
          return;
        }
        socket.to(`conversation:${conversationId}`).emit('user_stop_typing', {
          userId: socket.userId,
          conversationId,
        });
      } catch (error) {
        emitConversationError(socket, 'Could not update typing status');
      }
    });

    // Handle sending messages. The ack replaces the sender's pending bubble
    // even when they have not joined the conversation room yet.
    socket.on('send_message', async (payload = {}, ack) => {
      const reply = (body) => {
        if (typeof ack === 'function') {
          ack(body);
        }
      };
      const fail = (message) => {
        const body = { code: 'send_failed', message };
        socket.emit('error', body);
        reply(body);
      };

      try {
        const { conversationId, content, fileUrl } = payload;
        const text = typeof content === 'string' ? content.trim() : '';
        if (!text) {
          fail('Message cannot be empty');
          return;
        }

        const access = await assertConversationAccess(socket.userId, conversationId);
        if (!access.ok) {
          fail(access.message);
          return;
        }

        if (!withinSendLimit(socket.userId)) {
          fail('Too many messages sent');
          return;
        }

        const result = await pool.query(
          `INSERT INTO messages (conversation_id, sender_id, content, file_url)
           VALUES ($1, $2, $3, $4)
           RETURNING *`,
          [conversationId, socket.userId, text, typeof fileUrl === 'string' ? fileUrl : null]
        );

        const message = result.rows[0];

        // Get sender info
        const senderResult = await pool.query(
          'SELECT name, profile_picture FROM profiles WHERE user_id = $1',
          [socket.userId]
        );

        const messageWithSender = {
          ...message,
          sender: senderResult.rows[0],
        };

        reply({ message: messageWithSender });

        // Emit to all participants in the conversation
        io.to(`conversation:${conversationId}`).emit('new_message', messageWithSender);

        // Get participants and send notifications
        const participants = await pool.query(
          'SELECT user_id FROM conversation_participants WHERE conversation_id = $1 AND user_id != $2',
          [conversationId, socket.userId]
        );

        for (const participant of participants.rows) {
          await notificationService.notifyNewMessage(
            participant.user_id,
            socket.userId,
            senderResult.rows[0].name,
            conversationId
          );
        }
      } catch (error) {
        fail('Failed to send message');
      }
    });

    // Handle joining conversation rooms
    socket.on('join_conversation', async ({ conversationId } = {}) => {
      try {
        const access = await assertConversationAccess(socket.userId, conversationId);
        if (!access.ok) {
          emitConversationError(socket, access.message);
          return;
        }

        socket.join(`conversation:${conversationId}`);

        // Mark messages as read
        await pool.query(
          `UPDATE conversation_participants 
           SET last_read_at = CURRENT_TIMESTAMP 
           WHERE conversation_id = $1 AND user_id = $2`,
          [conversationId, socket.userId]
        );
      } catch (error) {
        emitConversationError(socket, 'Could not join conversation');
      }
    });

    socket.on('leave_conversation', async ({ conversationId } = {}) => {
      try {
        const access = await assertConversationAccess(socket.userId, conversationId);
        if (!access.ok) {
          emitConversationError(socket, access.message);
          return;
        }
        socket.leave(`conversation:${conversationId}`);
      } catch (error) {
        emitConversationError(socket, 'Could not leave conversation');
      }
    });

    socket.on('disconnect', () => {
      console.log(`User disconnected: ${socket.userId}`);
    });
  });

  return io;
};

const getIO = () => {
  if (!io) {
    throw new Error('Socket.io not initialized');
  }
  return io;
};

module.exports = { initializeSocket, getIO, io };
