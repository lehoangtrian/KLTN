const { ActivityLog } = require('../models/index');
const { success } = require('../utils/response.utils');
const { sanitize } = require('../middlewares/activityLogger.middleware');

const trackPageView = async (req, res, next) => {
  try {
    const { path, referrer } = req.body || {};
    if (!path || typeof path !== 'string') return success(res, {}, 'OK');

    const isAdminPath = path.startsWith('/admin');
    const role = req.user?.role || 'guest';
    const scope = isAdminPath && (role === 'admin' || role === 'staff') ? 'staff' : 'customer';

    ActivityLog.create({
      scope,
      userId: req.user?._id || null,
      role,
      type: 'page_view',
      method: 'GET',
      path,
      action: `Xem trang: ${path}`,
      statusCode: 200,
      ip: req.ip,
      meta: referrer ? sanitize({ referrer }) : undefined,
    }).catch(() => {});

    return success(res, {}, 'OK');
  } catch (err) { next(err); }
};

const KIND_LABELS = {
  banner_click: (meta) => `Click banner: ${meta?.title || 'Không rõ'}`,
  product_click: (meta) => `Click sản phẩm: ${meta?.name || 'Không rõ'}`,
};

const trackEvent = async (req, res, next) => {
  try {
    const { kind, path, meta } = req.body || {};
    const buildLabel = KIND_LABELS[kind];
    if (!buildLabel || typeof path !== 'string' || !path) return success(res, {}, 'OK');

    const safeMeta = sanitize(meta) || {};

    ActivityLog.create({
      scope: 'customer',
      userId: req.user?._id || null,
      role: req.user?.role || 'guest',
      type: 'interaction',
      method: 'CLICK',
      path,
      action: buildLabel(safeMeta),
      statusCode: 200,
      ip: req.ip,
      meta: safeMeta,
    }).catch(() => {});

    return success(res, {}, 'OK');
  } catch (err) { next(err); }
};

module.exports = { trackPageView, trackEvent };
