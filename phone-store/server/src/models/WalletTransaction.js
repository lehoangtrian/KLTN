const mongoose = require('mongoose');

const walletTransactionSchema = new mongoose.Schema({
  userId:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type:         { type: String, enum: ['topup', 'payment', 'refund', 'adjustment'], required: true },
  amount:       { type: Number, required: true }, 
  balanceAfter: { type: Number, required: true }, 
  orderId:      { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
  returnId:     { type: mongoose.Schema.Types.ObjectId, ref: 'ReturnRequest' },
  description:  { type: String },
  ref:          { type: String }, 
}, { timestamps: true });

walletTransactionSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('WalletTransaction', walletTransactionSchema);
