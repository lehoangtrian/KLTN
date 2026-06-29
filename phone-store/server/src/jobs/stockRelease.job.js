const cron = require('node-cron');
const { Cart, ProductVariant } = require('../models/index');
const logger = require('../utils/logger');


const startStockReleaseJob = () => {
  cron.schedule('* * * * *', async () => {
    try {
      const now = new Date();

      const cartsWithExpired = await Cart.find({ 'items.holdExpiry': { $lt: now } }).lean();
      if (!cartsWithExpired.length) return;

      let totalRestored = 0;
      let modifiedCarts = 0;

      for (const cart of cartsWithExpired) {

        const oldCart = await Cart.findOneAndUpdate(
          { _id: cart._id, 'items.holdExpiry': { $lt: now } },
          { $unset: { 'items.$[expired].holdExpiry': '' } },
          { arrayFilters: [{ 'expired.holdExpiry': { $lt: now } }], new: false }
        );


        if (!oldCart) continue;


        const restoredItems = oldCart.items.filter(item => item.holdExpiry && item.holdExpiry < now);

        if (restoredItems.length > 0) {
          modifiedCarts++;
          totalRestored += restoredItems.length;

          const restoreOps = restoredItems.map(item =>
            ProductVariant.findByIdAndUpdate(item.variantId, { $inc: { stock: item.quantity } })
          );

          await Promise.allSettled(restoreOps);
        }
      }

      if (modifiedCarts > 0) {
        logger.info(`[StockRelease] Hoàn kho + giải phóng hold cho ${modifiedCarts} giỏ hàng (${totalRestored} item)`);
      }
    } catch (err) {
      logger.error(`[StockRelease] Lỗi: ${err.message}`);
    }
  });

  logger.info('[StockRelease] Cron job khởi động — chạy mỗi phút');
};

module.exports = { startStockReleaseJob };
