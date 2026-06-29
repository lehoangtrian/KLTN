require('dotenv').config();
const http = require('http');
const app = require('./src/app');


const JWT_SECRET = process.env.JWT_SECRET || '';
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.warn('[SECURITY] JWT_SECRET chưa được đặt hoặc quá ngắn (< 32 ký tự). Hãy đặt giá trị mạnh trong .env trước khi deploy!');
}
const connectDB = require('./src/config/db');

const PORT = process.env.PORT || 5000;

const server = http.createServer(app);

const { Server } = require('socket.io');
const io = new Server(server, {
  cors: { origin: process.env.CLIENT_URL, credentials: true },
});
app.set('io', io);


const { setIO } = require('./src/controllers/notification.controller');
setIO(io);


const adminSockets = new Map(); 

const onlineUsers = new Map(); 
const { User } = require('./src/models/index');

const isUserOnline = (userId) => {
  const uid = String(userId);
  for (const v of onlineUsers.values()) if (v === uid) return true;
  return false;
};

io.on('connection', (socket) => {

  socket.on('join', async (userId) => {
    if (!userId) return;
    const uid = String(userId);
    socket.join(uid);
    socket._chatUserId = uid;
    console.log(`[Socket] join: userId=${userId}, socketId=${socket.id}`);

    const wasOnline = isUserOnline(uid);
    onlineUsers.set(socket.id, uid);

    if (!wasOnline) {
      io.to('admin_watch_room').emit('chat:presence', { userId: uid, isOnline: true });
    }

    try {
      const user = await User.findById(uid).select('role').lean();
      if (user && ['admin', 'staff'].includes(user.role)) {
        adminSockets.set(socket.id, uid);
        socket._chatRole = user.role;

        if (user.role === 'admin') {
          socket.join('admin_watch_room');

          socket.emit('chat:presence_snapshot', { onlineUserIds: [...new Set(onlineUsers.values())] });
        }

        io.emit('chat:admin_status', { isOnline: true });
      }
    } catch (_) {}
  });

  socket.on('disconnect', () => {
    const uid = onlineUsers.get(socket.id);
    onlineUsers.delete(socket.id);
    if (uid && !isUserOnline(uid)) {
      io.to('admin_watch_room').emit('chat:presence', { userId: uid, isOnline: false });
    }
    if (adminSockets.has(socket.id)) {
      adminSockets.delete(socket.id);
      if (adminSockets.size === 0) {
        io.emit('chat:admin_status', { isOnline: false });
      }
    }
  });
});


const isAdminOnline = (excludeUserId) => {
  if (!excludeUserId) return adminSockets.size > 0;
  for (const uid of adminSockets.values()) {
    if (uid !== String(excludeUserId)) return true;
  }
  return false;
};
app.set('isAdminOnline', isAdminOnline);


const isSpecificAdminOnline = (userId) => {
  if (!userId) return false;
  for (const uid of adminSockets.values()) {
    if (uid === String(userId)) return true;
  }
  return false;
};
app.set('isSpecificAdminOnline', isSpecificAdminOnline);


const isAnyAdminRoleOnline = () => (io.sockets.adapter.rooms.get('admin_watch_room')?.size || 0) > 0;
app.set('isAnyAdminRoleOnline', isAnyAdminRoleOnline);


const { setChatIO } = require('./src/controllers/chat.controller');
setChatIO(io, app);

connectDB()
  .then(() => {
    const { startStockReleaseJob } = require('./src/jobs/stockRelease.job');
    const { startAutoExpireOrdersJob } = require('./src/jobs/autoExpireOrders.job');
    const { startBirthdayCouponJob } = require('./src/jobs/birthdayCoupon.job');
    startStockReleaseJob();
    startAutoExpireOrdersJob();
    startBirthdayCouponJob();
    server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  })
  .catch((err) => {
    console.error('MongoDB connection failed:', err);
    process.exit(1);
  });
