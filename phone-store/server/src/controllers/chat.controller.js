const ChatSession = require('../models/ChatSession');
const ChatMessage = require('../models/ChatMessage');
const { User } = require('../models/index');
const logger = require('../utils/logger');

const BOT_URL = process.env.BOT_URL || 'http://localhost:8000/chat';
const BOT_TIMEOUT_MS = 90000;

let _io = null;




async function pickAssignee() {
  const staffList = await User.find({ role: 'staff', isActive: true }).select('_id').lean();
  if (!staffList.length) return null;

  const loadCounts = await ChatSession.aggregate([
    { $match: { assignedTo: { $in: staffList.map((s) => s._id) }, status: { $in: ['bot', 'open'] } } },
    { $group: { _id: '$assignedTo', count: { $sum: 1 } } },
  ]);
  const loadMap = new Map(loadCounts.map((r) => [String(r._id), r.count]));
  staffList.sort((a, b) => (loadMap.get(String(a._id)) || 0) - (loadMap.get(String(b._id)) || 0));
  return staffList[0]._id;
}


async function getOrCreateSession(userId) {
  let session = await ChatSession.findOne({ userId });
  let isNew = false;
  if (!session) {
    const assignedTo = await pickAssignee();
    session = await ChatSession.create({ userId, assignedTo, status: assignedTo ? 'open' : 'bot' });
    isNew = true;
  } else if (session.status === 'closed') {
    session.status = session.assignedTo ? 'open' : 'bot';
    session.closedAt = null;
    await session.save();
    isNew = true; 
  }
  return { session, isNew };
}


async function findActiveSession(userId) {
  return ChatSession.findOne({ userId, status: { $in: ['bot', 'open'] } }).select('assignedTo').lean();
}

async function callPythonBot(text, userToken, sessionId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BOT_TIMEOUT_MS);
  try {
    const res = await fetch(BOT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.BOT_INTERNAL_KEY ? { 'X-Internal-Key': process.env.BOT_INTERNAL_KEY } : {}),
      },
      body: JSON.stringify({ text, user_token: userToken || null, session_id: String(sessionId) }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`Bot responded ${res.status}`);
    return await res.json();
  } catch (err) {
    clearTimeout(timer);
    logger.warn(`[Chat] Bot unreachable: ${err.message}`);
    return {
      text: 'Xin lỗi, hệ thống đang bảo trì. Vui lòng thử lại sau hoặc gọi 1800 6789.',
      actions: [],
      intent: 'fallback',
    };
  }
}



function setChatIO(io, app) {
  _io = io;

  io.on('connection', (socket) => {

    socket.on('chat:send', async ({ text, userToken } = {}) => {
      try {
        if (!text?.trim()) return;
        if (!socket._chatUserId) {
          logger.warn(`[Chat] chat:send received but _chatUserId not set (socket ${socket.id}). Client may not have emitted join yet.`);
          return;
        }
        const userId = socket._chatUserId;
        const isSpecificAdminOnlineFn = app.get('isSpecificAdminOnline');
        const isAnyAdminRoleOnlineFn = app.get('isAnyAdminRoleOnline');

        const { session, isNew } = await getOrCreateSession(userId);

        logger.info(`[Chat] userId=${userId} text="${text.trim()}" sessionId=${session._id} assignedTo=${session.assignedTo} isNew=${isNew}`);


        const userMsg = await ChatMessage.create({
          sessionId: session._id,
          sender: 'user',
          senderId: userId,
          text: text.trim(),
        });

        await ChatSession.findByIdAndUpdate(session._id, {
          lastMessageAt: new Date(),
          ...(session.assignedTo ? { $inc: { unreadByAdmin: 1 } } : {}),
        });


        _io.to(String(userId)).emit('chat:message', { message: userMsg });


        const populatedSession = await ChatSession.findById(session._id)
          .populate('userId', 'name email avatar')
          .populate('assignedTo', 'name email');
        if (isNew) _io.to('admin_watch_room').emit('chat:new_session', { session: populatedSession });
        _io.to('admin_watch_room').emit('chat:message', { message: userMsg, session: populatedSession });


        if (session.assignedTo) {
          logger.info(`[Chat] → routing to assigned staff ${session.assignedTo}`);
          _io.to(String(session.assignedTo)).emit('chat:message', { message: userMsg, session: populatedSession });
          if (isNew) _io.to(String(session.assignedTo)).emit('chat:new_session', { session: populatedSession });
        }


        const staffOnline = session.assignedTo && isSpecificAdminOnlineFn ? isSpecificAdminOnlineFn(session.assignedTo) : false;
        const adminRoleOnline = isAnyAdminRoleOnlineFn ? isAnyAdminRoleOnlineFn() : false;

        if (!staffOnline && !adminRoleOnline) {
          logger.info(`[Chat] → no staff/admin online, calling Python bot`);
          _io.to(String(userId)).emit('chat:typing', { isTyping: true, sender: 'bot' });
          const botReply = await callPythonBot(text.trim(), userToken, session._id);
          _io.to(String(userId)).emit('chat:typing', { isTyping: false, sender: 'bot' });
          logger.info(`[Chat] bot replied intent=${botReply.intent} text="${botReply.text.slice(0, 60)}"`);

          const botMsg = await ChatMessage.create({
            sessionId: session._id,
            sender: 'bot',
            senderId: null,
            text: botReply.text,
            actions: botReply.actions || [],
            metadata: { intent: botReply.intent, confidence: botReply.confidence },
          });
          await ChatSession.findByIdAndUpdate(session._id, { lastMessageAt: new Date() });
          _io.to(String(userId)).emit('chat:message', { message: botMsg });
          logger.info(`[Chat] bot message emitted to room ${userId}`);
        }
      } catch (err) {
        logger.error(`[Chat] chat:send error: ${err.message}\n${err.stack}`);
      }
    });


    socket.on('chat:admin_send', async ({ sessionId, text } = {}) => {
      try {
        if (!text?.trim() || !sessionId || !socket._chatUserId) return;
        const senderUserId = socket._chatUserId;
        const isAdminRole = socket._chatRole === 'admin';

        const session = await ChatSession.findById(sessionId);
        if (!session) return;

        if (session.assignedTo && String(session.assignedTo) !== String(senderUserId) && !isAdminRole) {
          socket.emit('chat:error', { message: 'Session này đang được nhân viên khác xử lý' });
          return;
        }

        const msg = await ChatMessage.create({
          sessionId: session._id,
          sender: 'admin',
          senderId: senderUserId,
          text: text.trim(),
        });

        await ChatSession.findByIdAndUpdate(session._id, {
          lastMessageAt: new Date(),
          unreadByAdmin: 0,
        });


        _io.to(String(session.userId)).emit('chat:message', { message: msg });

        _io.to('admin_watch_room').emit('chat:message', { message: msg });

        if (session.assignedTo) {
          _io.to(String(session.assignedTo)).emit('chat:message', { message: msg });
        }
      } catch (err) {
        logger.error(`[Chat] chat:admin_send error: ${err.message}`);
      }
    });


    socket.on('chat:admin_join', async ({ sessionId } = {}) => {
      try {
        if (!sessionId || !socket._chatUserId) return;
        const isAdminRole = socket._chatRole === 'admin';
        const existing = await ChatSession.findById(sessionId);
        if (!existing) return;

        if (!isAdminRole && existing.assignedTo && String(existing.assignedTo) !== String(socket._chatUserId)) {
          socket.emit('chat:error', { message: 'Session này đang được nhân viên khác xử lý' });
          return;
        }
        await ChatSession.findByIdAndUpdate(sessionId, {
          assignedTo: socket._chatUserId,
          status: 'open',
          unreadByAdmin: 0,
        });
        const updated = await ChatSession.findById(sessionId)
          .populate('userId', 'name email avatar')
          .populate('assignedTo', 'name email');
        _io.to('admin_watch_room').emit('chat:session_update', { session: updated });
        _io.to(String(updated.assignedTo._id)).emit('chat:session_update', { session: updated });
        _io.to(String(updated.userId._id)).emit('chat:session_update', { session: updated });
      } catch (err) {
        logger.error(`[Chat] chat:admin_join error: ${err.message}`);
      }
    });


    socket.on('chat:admin_leave', async ({ sessionId } = {}) => {
      try {
        if (!sessionId) return;
        await ChatSession.findByIdAndUpdate(sessionId, { assignedTo: null });
      } catch (err) {
        logger.error(`[Chat] chat:admin_leave error: ${err.message}`);
      }
    });


    socket.on('chat:close', async () => {
      try {
        if (!socket._chatUserId) return;
        const session = await ChatSession.findOneAndUpdate(
          { userId: socket._chatUserId, status: { $in: ['bot', 'open'] } },
          { status: 'closed', closedAt: new Date() },
          { new: true }
        );
        if (session) {
          _io.to('admin_watch_room').emit('chat:session_update', { session });
          if (session.assignedTo) _io.to(String(session.assignedTo)).emit('chat:session_update', { session });
        }
      } catch (err) {
        logger.error(`[Chat] chat:close error: ${err.message}`);
      }
    });


    socket.on('chat:typing', async ({ isTyping, sessionId } = {}) => {
      try {
        if (!socket._chatUserId) return;
        _io.to('admin_watch_room').emit('chat:typing', { isTyping, sender: 'user', sessionId });
        const session = await findActiveSession(socket._chatUserId);
        if (session?.assignedTo) {
          _io.to(String(session.assignedTo)).emit('chat:typing', { isTyping, sender: 'user', sessionId });
        }
      } catch (_) {}
    });
  });
}



const getAdminStatus = (req, res) => {
  const isAdminOnline = req.app.get('isAdminOnline');
  res.json({ success: true, isOnline: isAdminOnline ? isAdminOnline() : false });
};

const getHistory = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, parseInt(req.query.limit) || 30);

    const session = await ChatSession.findOne({
      userId,
      status: { $in: ['bot', 'open'] },
    });

    if (!session) {
      return res.json({ success: true, messages: [], session: null });
    }


    const messages = await ChatMessage.find({ sessionId: session._id })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    messages.reverse();

    res.json({ success: true, messages, session });
  } catch (err) {
    next(err);
  }
};

const closeSession = async (req, res, next) => {
  try {
    const session = await ChatSession.findOneAndUpdate(
      { userId: req.user._id, status: { $in: ['bot', 'open'] } },
      { status: 'closed', closedAt: new Date() },
      { new: true }
    );
    if (_io && session) {
      _io.to('admin_watch_room').emit('chat:session_update', { session });
      if (session.assignedTo) _io.to(String(session.assignedTo)).emit('chat:session_update', { session });
    }
    res.json({ success: true, session });
  } catch (err) {
    next(err);
  }
};

const getSessions = async (req, res, next) => {
  try {
    const status = req.query.status || 'open';
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(50, parseInt(req.query.limit) || 20);

    const filter = status === 'all' ? {} : { status };

    if (req.user.role !== 'admin') filter.assignedTo = req.user._id;
    const total = await ChatSession.countDocuments(filter);
    const sessions = await ChatSession.find(filter)
      .sort({ lastMessageAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('userId', 'name email avatar')
      .populate('assignedTo', 'name email')
      .lean();


    const sessionIds = sessions.map((s) => s._id);
    const lastMessages = await ChatMessage.aggregate([
      { $match: { sessionId: { $in: sessionIds } } },
      { $sort: { createdAt: -1 } },
      { $group: { _id: '$sessionId', lastMessage: { $first: '$$ROOT' } } },
    ]);
    const lastMsgMap = Object.fromEntries(lastMessages.map((m) => [String(m._id), m.lastMessage]));

    const enriched = sessions.map((s) => ({ ...s, lastMessage: lastMsgMap[String(s._id)] || null }));

    res.json({ success: true, sessions: enriched, total, page, totalPages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
};

const getSessionMessages = async (req, res, next) => {
  try {
    const { id } = req.params;
    const session = await ChatSession.findById(id)
      .populate('userId', 'name email avatar')
      .populate('assignedTo', 'name email');
    if (!session) return res.status(404).json({ success: false, message: 'Session không tồn tại' });

    if (req.user.role !== 'admin' && String(session.assignedTo?._id) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền xem hội thoại này' });
    }

    const messages = await ChatMessage.find({ sessionId: id }).sort({ createdAt: 1 }).lean();
    res.json({ success: true, messages, session });
  } catch (err) {
    next(err);
  }
};

const assignSession = async (req, res, next) => {
  try {
    const existing = await ChatSession.findById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Session không tồn tại' });

    if (req.user.role !== 'admin' && existing.assignedTo && String(existing.assignedTo) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Session này đang được nhân viên khác xử lý' });
    }

    const session = await ChatSession.findByIdAndUpdate(
      req.params.id,
      { assignedTo: req.user._id, status: 'open', unreadByAdmin: 0 },
      { new: true }
    ).populate('userId', 'name email avatar').populate('assignedTo', 'name email');

    if (_io) {
      _io.to('admin_watch_room').emit('chat:session_update', { session });
      _io.to(String(req.user._id)).emit('chat:session_update', { session });
      _io.to(String(session.userId._id)).emit('chat:session_update', { session });
    }
    res.json({ success: true, session });
  } catch (err) {
    next(err);
  }
};

const adminCloseSession = async (req, res, next) => {
  try {
    const existing = await ChatSession.findById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Session không tồn tại' });
    if (req.user.role !== 'admin' && String(existing.assignedTo) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền đóng hội thoại này' });
    }

    const session = await ChatSession.findByIdAndUpdate(
      req.params.id,
      { status: 'closed', closedAt: new Date() },
      { new: true }
    );

    if (_io) {
      _io.to('admin_watch_room').emit('chat:session_update', { session });
      if (session.assignedTo) _io.to(String(session.assignedTo)).emit('chat:session_update', { session });
      _io.to(String(session.userId)).emit('chat:session_update', { session });
    }
    res.json({ success: true, session });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  setChatIO,
  getAdminStatus,
  getHistory,
  closeSession,
  getSessions,
  getSessionMessages,
  assignSession,
  adminCloseSession,
};
