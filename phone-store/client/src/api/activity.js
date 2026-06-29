import api from './axios';

export const trackPageView = (path, referrer) =>
  api.post('/activity/page-view', { path, referrer }).catch(() => {});

export const trackEvent = (kind, meta) =>
  api.post('/activity/event', { kind, path: window.location.pathname, meta }).catch(() => {});

export const getActivityLogs = (params) => api.get('/admin/activity', { params });
export const getActivityStats = (params) => api.get('/admin/activity/stats', { params });
export const getTimeHeatmap = (params) => api.get('/admin/activity/heatmap/time', { params });
export const getActivityUsers = (params) => api.get('/admin/activity/users', { params });
export const getClickRankings = (params) => api.get('/admin/activity/click-rankings', { params });
