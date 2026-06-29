const mongoose = require('mongoose');

const activityLogSchema = new mongoose.Schema({
  scope: { type: String, enum: ['customer', 'staff'], required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, 
  role: { type: String, default: 'guest' }, 

  type: { type: String, enum: ['page_view', 'api', 'interaction'], required: true },
  method: { type: String },
  path: { type: String },
  action: { type: String, required: true }, 
  statusCode: { type: Number },
  durationMs: { type: Number },
  ip: { type: String },
  meta: { type: mongoose.Schema.Types.Mixed }, 
}, { timestamps: true });

activityLogSchema.index({ scope: 1, createdAt: -1 });
activityLogSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('ActivityLog', activityLogSchema);
