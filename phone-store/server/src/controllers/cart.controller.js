const mongoose = require('mongoose');
const { Cart, ProductVariant, CartRemovalLog } = require('../models/index');
const { success, error } = require('../utils/response.utils');

const HOLD_DURATION_MS = 15 * 60 * 1000; 


const getAvailableStock = async (variantId) => {
  const variant = await ProductVariant.findById(variantId).lean();
  return variant ? variant.stock : 0;
};


const getCart = async (req, res, next) => {
  try {
    const cart = await Cart.findOne({ userId: req.user._id })
      .populate({ path: 'items.productId', select: 'name slug images badge' })
      .populate({ path: 'items.variantId', select: 'color storage price salePrice stock images' })
      .lean();

    if (!cart) return success(res, { data: { items: [], total: 0 } });


    const variantIds = cart.items.map((i) => i.variantId?._id).filter(Boolean);
    const now = new Date();
    const { FlashSale } = require('../models/index');
    const flashSales = await FlashSale.find({
      $or: [{ type: 'variant' }, { type: { $exists: false } }, { type: null }],
      variantId: { $in: variantIds },
      isActive: true,
      startTime: { $lte: now },
      endTime: { $gte: now },
    }).lean();

    const fsMap = {};
    flashSales.forEach((fs) => {
      if (fs.quantity == null || fs.sold < fs.quantity) {
        fsMap[fs.variantId.toString()] = fs.salePrice;
      }
    });

    const items = cart.items.map((item) => {
      const vId = item.variantId?._id?.toString();
      const fsPrice = vId ? fsMap[vId] : null;
      return {
        ...item,
        effectivePrice: fsPrice || item.variantId?.salePrice || item.variantId?.price || item.price,
        isHoldExpired: item.holdExpiry ? item.holdExpiry < new Date() : true,
      };
    });

    const total = items.reduce((sum, i) => sum + (i.effectivePrice || i.price) * i.quantity, 0);
    return success(res, { data: { ...cart, items, total } });
  } catch (err) {
    next(err);
  }
};

const isActivelyHeld = (item) => item.holdExpiry && new Date(item.holdExpiry) > new Date();


const restoreStock = async (items) => {
  if (!items.length) return;
  await Promise.allSettled(
    items.map((i) => ProductVariant.findByIdAndUpdate(i.variantId, { $inc: { stock: i.quantity } }))
  );
};


const logCartRemoval = (userId, items) => {
  const rows = (items || [])
    .filter((i) => !i.isBuyNow)
    .map((i) => ({ userId, productId: i.productId, variantId: i.variantId, quantity: i.quantity }));
  if (!rows.length) return;
  CartRemovalLog.insertMany(rows).catch(() => {});
};


const addItem = async (req, res, next) => {
  try {
    const { variantId, quantity = 1 } = req.body;

    const variant = await ProductVariant.findById(variantId).populate('productId', 'name slug isActive status');
    if (!variant || !variant.isActive) return error(res, 'Sản phẩm không tồn tại', 404);
    if (variant.productId?.status === 'discontinued') return error(res, 'Sản phẩm đã ngừng kinh doanh', 400);

    let cart = await Cart.findOne({ userId: req.user._id });
    if (!cart) cart = new Cart({ userId: req.user._id, items: [] });


    const existingIdx = cart.items.findIndex((i) => i.variantId.toString() === variantId && !i.isBuyNow);
    if (existingIdx >= 0) {
      const existing = cart.items[existingIdx];
      if (isActivelyHeld(existing)) {
        return error(res, 'Sản phẩm đang được giữ để thanh toán, vui lòng hoàn tất hoặc hủy thanh toán trước khi sửa giỏ hàng', 400);
      }
      const available = await getAvailableStock(variantId);
      const newQty = existing.quantity + quantity;
      if (newQty > available) return error(res, `Chỉ còn ${available} sản phẩm trong kho`, 400);
      existing.quantity = newQty;
      existing.price = variant.salePrice || variant.price;
    } else {
      const available = await getAvailableStock(variantId);
      if (available < quantity) return error(res, 'Không đủ hàng trong kho', 400);
      cart.items.push({
        variantId,
        productId: variant.productId._id,
        quantity,
        price: variant.salePrice || variant.price,
      });
    }

    await cart.save();
    return success(res, {}, 'Đã thêm vào giỏ hàng', 201);
  } catch (err) {
    next(err);
  }
};


const buyNowAdd = async (req, res, next) => {
  try {
    const { variantId, quantity = 1 } = req.body;

    const variant = await ProductVariant.findById(variantId).populate('productId', 'name slug isActive status');
    if (!variant || !variant.isActive) return error(res, 'Sản phẩm không tồn tại', 404);
    if (variant.productId?.status === 'discontinued') return error(res, 'Sản phẩm đã ngừng kinh doanh', 400);

    const available = await getAvailableStock(variantId);
    if (available < quantity) return error(res, 'Không đủ hàng trong kho', 400);

    let cart = await Cart.findOne({ userId: req.user._id });
    if (!cart) cart = new Cart({ userId: req.user._id, items: [] });

    cart.items.push({
      variantId,
      productId: variant.productId._id,
      quantity,
      price: variant.salePrice || variant.price,
      isBuyNow: true,
    });
    await cart.save();

    const newItem = cart.items[cart.items.length - 1];
    return success(res, { data: { itemId: newItem._id } }, 'Đã tạo đơn mua ngay', 201);
  } catch (err) {
    next(err);
  }
};


const updateItem = async (req, res, next) => {
  try {
    const { variantId } = req.params;
    const { quantity } = req.body;

    const cart = await Cart.findOne({ userId: req.user._id });
    if (!cart) return error(res, 'Giỏ hàng trống', 404);


    const item = cart.items.find((i) => i.variantId.toString() === variantId && !i.isBuyNow);
    if (!item) return error(res, 'Sản phẩm không có trong giỏ', 404);
    if (isActivelyHeld(item)) {
      return error(res, 'Sản phẩm đang được giữ để thanh toán, vui lòng hoàn tất hoặc hủy thanh toán trước khi sửa giỏ hàng', 400);
    }

    if (quantity === 0) {

      const updated = await Cart.findOneAndUpdate(
        { userId: req.user._id, 'items._id': item._id },
        { $pull: { items: { _id: item._id } } },
        { new: false }
      );
      const prevItem = updated?.items.find((i) => i._id.toString() === item._id.toString());
      if (prevItem?.holdExpiry != null) await restoreStock([prevItem]);
      if (prevItem) logCartRemoval(req.user._id, [prevItem]);
    } else {
      if (quantity < 1) return error(res, 'Số lượng không hợp lệ', 400);
      const available = await getAvailableStock(variantId);
      if (quantity > available) return error(res, `Chỉ còn ${available} sản phẩm`, 400);
      await Cart.updateOne(
        { userId: req.user._id, 'items._id': item._id },
        { $set: { 'items.$.quantity': quantity } }
      );
    }

    return success(res, {}, 'Đã cập nhật giỏ hàng');
  } catch (err) {
    next(err);
  }
};


const removeItem = async (req, res, next) => {
  try {
    const cart = await Cart.findOne({ userId: req.user._id });
    if (!cart) return error(res, 'Giỏ hàng trống', 404);


    const target = cart.items.find((i) => i.variantId.toString() === req.params.variantId && !i.isBuyNow);
    if (!target) return error(res, 'Sản phẩm không có trong giỏ', 404);

    const updated = await Cart.findOneAndUpdate(
      { userId: req.user._id, 'items._id': target._id },
      { $pull: { items: { _id: target._id } } },
      { new: false }
    );
    const prevItem = updated?.items.find((i) => i._id.toString() === target._id.toString());
    if (prevItem?.holdExpiry != null) await restoreStock([prevItem]);
    if (prevItem) logCartRemoval(req.user._id, [prevItem]);

    return success(res, {}, 'Đã xóa sản phẩm khỏi giỏ');
  } catch (err) {
    next(err);
  }
};


const clearCart = async (req, res, next) => {
  try {
    const updated = await Cart.findOneAndUpdate(
      { userId: req.user._id },
      { items: [], couponCode: null, discountAmount: 0 },
      { new: false }
    );
    const held = (updated?.items || []).filter((i) => i.holdExpiry != null);
    if (held.length) await restoreStock(held);
    logCartRemoval(req.user._id, updated?.items || []);

    return success(res, {}, 'Đã xóa giỏ hàng');
  } catch (err) {
    next(err);
  }
};


const holdStock = async (req, res, next) => {
  try {
    const cart = await Cart.findOne({ userId: req.user._id });
    if (!cart || !cart.items.length) {
      return error(res, 'Giỏ hàng trống', 400);
    }

    const { variantIds, itemId } = req.body;

    const itemsToHold = itemId
      ? cart.items.filter((i) => i._id.toString() === itemId)
      : (variantIds?.length
          ? cart.items.filter((i) => variantIds.includes(i.variantId.toString()))
          : cart.items);

    if (!itemsToHold.length) {
      return error(res, 'Không có sản phẩm nào được chọn', 400);
    }

    const holdExpiry = new Date(Date.now() + HOLD_DURATION_MS);


    const needHold = itemsToHold.filter((i) => !isActivelyHeld(i));

    const successfullyReserved = [];


    for (const item of needHold) {
      const updated = await ProductVariant.findOneAndUpdate(
        { _id: item.variantId, stock: { $gte: item.quantity } },
        { $inc: { stock: -item.quantity } },
        { new: true }
      );

      if (updated) {
        successfullyReserved.push(item);
      } else {

        for (const resItem of successfullyReserved) {
           await ProductVariant.findByIdAndUpdate(
             resItem.variantId,
             { $inc: { stock: resItem.quantity } }
           );
        }

        const variant = await ProductVariant.findById(item.variantId).populate('productId', 'name').lean();
        const fresh = await ProductVariant.findById(item.variantId).select('stock').lean();
        return res.status(400).json({
          success: false,
          message: 'Một số sản phẩm không đủ hàng',
          failures: [{
            variantId: item.variantId,
            name: variant?.productId?.name,
            available: fresh?.stock ?? 0,
            requested: item.quantity,
          }],
        });
      }
    }


    const holdSet = Array.from(new Set(itemsToHold.map((i) => i._id.toString())))
      .map((id) => new mongoose.Types.ObjectId(id));
    await Cart.updateOne(
      { userId: req.user._id },
      { $set: { 'items.$[target].holdExpiry': holdExpiry } },
      { arrayFilters: [{ 'target._id': { $in: holdSet } }] }
    );

    return success(res, { data: { holdExpiry } }, 'Đã giữ hàng thành công, thanh toán trong 15 phút');
  } catch (err) {
    next(err);
  }
};


const releaseHold = async (req, res, next) => {
  try {

    const { itemId, abandon } = req.body || {};
    const cart = await Cart.findOne({ userId: req.user._id });
    if (!cart) return success(res, {}, 'Đã giải phóng giữ hàng');

    if (itemId) {
      const item = cart.items.find((i) => i._id.toString() === itemId);
      if (item) {

        const updated = abandon && item.isBuyNow
          ? await Cart.findOneAndUpdate(
              { userId: req.user._id, 'items._id': item._id },
              { $pull: { items: { _id: item._id } } },
              { new: false }
            )
          : await Cart.findOneAndUpdate(
              { userId: req.user._id, 'items._id': item._id },
              { $unset: { 'items.$.holdExpiry': '' } },
              { new: false }
            );
        const prevItem = updated?.items.find((i) => i._id.toString() === itemId);
        if (prevItem?.holdExpiry != null) await restoreStock([prevItem]);
      }
    } else {
      const updated = await Cart.findOneAndUpdate(
        { userId: req.user._id },
        { $unset: { 'items.$[].holdExpiry': '' } },
        { new: false }
      );
      const held = (updated?.items || []).filter((i) => i.holdExpiry != null);
      if (held.length) await restoreStock(held);
    }

    return success(res, {}, 'Đã giải phóng giữ hàng');
  } catch (err) {
    next(err);
  }
};

module.exports = { getCart, addItem, buyNowAdd, updateItem, removeItem, clearCart, holdStock, releaseHold };
