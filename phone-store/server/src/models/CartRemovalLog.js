const mongoose = require('mongoose');

const cartRemovalLogSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  variantId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductVariant' },
  quantity: { type: Number, required: true, min: 1 },
}, { timestamps: true });

cartRemovalLogSchema.index({ productId: 1, createdAt: -1 });

module.exports = mongoose.model('CartRemovalLog', cartRemovalLogSchema);
