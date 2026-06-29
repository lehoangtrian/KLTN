const { ActivityLog } = require('../models/index');
const logger = require('../utils/logger');

const SENSITIVE_KEYS = new Set([
  'password', 'newPassword', 'oldPassword', 'currentPassword', 'confirmPassword',
  'token', 'accessToken', 'refreshToken', 'otp', 'code',
  'cardNumber', 'cvv', 'vnp_SecureHash',
]);
const MAX_STRING_LEN = 200;

function sanitize(value, depth = 0) {
  if (value == null || depth > 3) return undefined;
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LEN ? `${value.slice(0, MAX_STRING_LEN)}…` : value;
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((v) => sanitize(v, depth + 1));
  }
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key)) {
      out[key] = '***';
      continue;
    }
    out[key] = sanitize(val, depth + 1);
  }
  return out;
}

const ACTION_RULES = [
  [/^POST \/api\/auth\/login$/, 'Đăng nhập'],
  [/^POST \/api\/auth\/register$/, 'Đăng ký tài khoản'],
  [/^POST \/api\/auth\/logout$/, 'Đăng xuất'],
  [/^POST \/api\/auth\/forgot-password/, 'Quên mật khẩu'],
  [/^GET \/api\/products\/search/, 'Tìm kiếm sản phẩm'],
  [/^GET \/api\/products\/[^/]+$/, 'Xem chi tiết sản phẩm'],
  [/^GET \/api\/products/, 'Xem danh sách sản phẩm'],
  [/^POST \/api\/cart\/items/, 'Thêm sản phẩm vào giỏ'],
  [/^PUT \/api\/cart\/items/, 'Cập nhật giỏ hàng'],
  [/^DELETE \/api\/cart\/items/, 'Xóa sản phẩm khỏi giỏ'],
  [/^DELETE \/api\/cart$/, 'Xóa toàn bộ giỏ hàng'],
  [/^POST \/api\/cart\/hold/, 'Giữ hàng để thanh toán'],
  [/^POST \/api\/wishlist/, 'Thêm vào yêu thích'],
  [/^DELETE \/api\/wishlist/, 'Bỏ khỏi yêu thích'],
  [/^POST \/api\/orders$/, 'Đặt hàng'],
  [/^PUT \/api\/orders\/[^/]+\/cancel/, 'Hủy đơn hàng'],
  [/^GET \/api\/orders/, 'Xem đơn hàng'],
  [/^POST \/api\/coupons\/validate/, 'Áp dụng mã giảm giá'],
  [/^POST \/api\/reviews/, 'Viết đánh giá sản phẩm'],
  [/^POST \/api\/returns/, 'Yêu cầu trả hàng'],
  [/^POST \/api\/wallet\/topup/, 'Nạp tiền vào ví'],
  [/^POST \/api\/wallet\/withdraw/, 'Yêu cầu rút tiền'],

  [/^PUT \/api\/admin\/orders\/[^/]+\/status/, 'Cập nhật trạng thái đơn hàng'],
  [/^PUT \/api\/admin\/orders\/[^/]+\/payment-status/, 'Xác nhận thanh toán đơn hàng'],
  [/^POST \/api\/admin\/products/, 'Tạo sản phẩm'],
  [/^PUT \/api\/admin\/products\/[^/]+\/variants/, 'Sửa biến thể sản phẩm'],
  [/^PUT \/api\/admin\/products/, 'Sửa sản phẩm'],
  [/^DELETE \/api\/admin\/products\/[^/]+\/hard/, 'Xóa vĩnh viễn sản phẩm'],
  [/^DELETE \/api\/admin\/products/, 'Xóa sản phẩm'],
  [/^PUT \/api\/admin\/users\/[^/]+\/role/, 'Đổi role người dùng'],
  [/^PUT \/api\/admin\/users\/[^/]+\/permissions/, 'Đổi quyền nhân viên'],
  [/^PUT \/api\/admin\/users\/[^/]+\/toggle/, 'Khóa/mở tài khoản người dùng'],
  [/^DELETE \/api\/admin\/users/, 'Xóa tài khoản người dùng'],
  [/^POST \/api\/admin\/wallet\/topup/, 'Admin nạp tiền vào ví khách'],
  [/^PUT \/api\/admin\/wallet\/withdrawals/, 'Xử lý yêu cầu rút tiền'],
  [/^PUT \/api\/admin\/returns/, 'Xử lý yêu cầu trả hàng'],
  [/^(POST|PUT|DELETE) \/api\/admin\/coupons/, 'Quản lý mã giảm giá'],
  [/^(POST|PUT|DELETE) \/api\/admin\/flash-sales/, 'Quản lý flash sale'],
  [/^(POST|PUT|DELETE) \/api\/admin\/banners/, 'Quản lý banner'],
  [/^PUT \/api\/admin\/reviews/, 'Xử lý đánh giá sản phẩm'],
  [/^GET \/api\/admin\/activity/, 'Xem nhật ký hoạt động'],
];

function describeAction(method, path) {
  const key = `${method} ${path}`;
  for (const [re, label] of ACTION_RULES) {
    if (re.test(key)) return label;
  }
  return key;
}

const SKIP_PREFIXES = ['/uploads', '/api/health', '/api/activity'];

const recentGetKeys = new Map(); 
const DEDUPE_WINDOW_MS = 1500;

function isDuplicateGet(key) {
  const now = Date.now();
  const last = recentGetKeys.get(key);
  recentGetKeys.set(key, now);
  if (recentGetKeys.size > 2000) {
    for (const [k, t] of recentGetKeys) {
      if (now - t > DEDUPE_WINDOW_MS) recentGetKeys.delete(k);
    }
  }
  return last != null && now - last < DEDUPE_WINDOW_MS;
}

const activityLogger = (req, res, next) => {

  const method = req.method;
  const originalUrl = req.originalUrl;
  const fullPath = originalUrl.split('?')[0];

  if (method === 'OPTIONS' || SKIP_PREFIXES.some((p) => fullPath.startsWith(p))) {
    return next();
  }

  const startedAt = Date.now();

  res.on('finish', () => {
    try {

      if (res.statusCode === 304) return;

      if (method === 'GET') {
        const userKey = req.user?._id || req.ip;
        if (isDuplicateGet(`${userKey}:${method}:${originalUrl}`)) return;
      }

      const isAdminPath = fullPath.startsWith('/api/admin');
      const role = req.user?.role || 'guest';
      const scope = isAdminPath && (role === 'admin' || role === 'staff') ? 'staff' : 'customer';

      const meta = {};
      if (req.params && Object.keys(req.params).length) meta.params = sanitize(req.params);
      if (req.query && Object.keys(req.query).length) meta.query = sanitize(req.query);
      if (req.body && Object.keys(req.body).length) meta.body = sanitize(req.body);

      ActivityLog.create({
        scope,
        userId: req.user?._id || null,
        role,
        type: 'api',
        method,
        path: fullPath,
        action: describeAction(method, fullPath),
        statusCode: res.statusCode,
        durationMs: Date.now() - startedAt,
        ip: req.ip,
        meta,
      }).catch((err) => logger.error(`[ActivityLog] Lỗi ghi log: ${err.message}`));
    } catch (err) {
      logger.error(`[ActivityLog] Lỗi xử lý log: ${err.message}`);
    }
  });

  next();
};

module.exports = { activityLogger, describeAction, sanitize };
