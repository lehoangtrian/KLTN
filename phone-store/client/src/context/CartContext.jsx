import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from './ToastContext';
import { useAuth } from './AuthContext';
import {
  getCart as apiGetCart,
  addCartItem,
  updateCartItem,
  removeCartItem,
  clearCart as apiClearCart,
} from '../api/cart';

const CartContext = createContext(null);

const mapItems = (serverItems = []) =>
  serverItems.map((item) => ({
    _id: item._id,
    variantId: item.variantId?._id || item.variantId,
    productId: item.productId?._id || item.productId,
    name: item.productId?.name || '',
    slug: item.productId?.slug || '',
    image: item.productId?.images?.[0] || '',
    color: item.variantId?.color || '',
    storage: item.variantId?.storage || '',
    price: item.effectivePrice || item.price || 0,
    quantity: item.quantity,
    stock: item.variantId?.stock ?? Infinity,
    isBuyNow: !!item.isBuyNow,
  }));

export const CartProvider = ({ children }) => {
  const { showToast } = useToast();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [rawItems, setRawItems] = useState([]);
  const [cartLoading, setCartLoading] = useState(false);

  const fetchCart = useCallback(async () => {
    if (!user) { setRawItems([]); return; }
    setCartLoading(true);
    try {
      const res = await apiGetCart();
      setRawItems(mapItems(res.data.data?.items || []));
    } catch {
      setRawItems([]);
    } finally {
      setCartLoading(false);
    }
  }, [user]);

  useEffect(() => { fetchCart(); }, [fetchCart]);

  const addItem = async (product, variant, qty = 1, flashSalePrice = null) => {
    if (!user) {
      showToast({ message: 'Vui lòng đăng nhập để thêm sản phẩm vào giỏ hàng', type: 'error' });
      navigate('/login');
      return;
    }
    if (!variant) return;

    const key = variant._id;
    const price = flashSalePrice ?? variant.salePrice ?? variant.price;
    const maxStock = variant.stock ?? Infinity;

    const existing = rawItems.find((i) => i.variantId === key && !i.isBuyNow);
    if (existing && existing.quantity >= maxStock) {
      showToast({ message: `"${product.name}" đã đạt giới hạn tồn kho (${maxStock})`, type: 'error' });
      return;
    }

    setRawItems((prev) => {
      const ex = prev.find((i) => i.variantId === key && !i.isBuyNow);
      if (ex) {
        return prev.map((i) =>
          (i.variantId === key && !i.isBuyNow) ? { ...i, quantity: Math.min(i.quantity + qty, maxStock) } : i
        );
      }
      return [...prev, {
        variantId: key,
        productId: product._id,
        name: product.name,
        slug: product.slug,
        image: product.images?.[0] || '',
        color: variant.color,
        storage: variant.storage,
        price,
        quantity: Math.min(qty, maxStock),
        stock: maxStock,
        isBuyNow: false,
      }];
    });

    try {
      await addCartItem(key, qty);
      showToast({ message: `Đã thêm "${product.name}" vào giỏ hàng`, type: 'success', image: product.images?.[0] || null });
    } catch (err) {

      fetchCart();
      showToast({ message: err.response?.data?.message || 'Không thể thêm vào giỏ hàng', type: 'error' });
    }
  };

  const removeItem = async (variantId) => {
    setRawItems((prev) => prev.filter((i) => !(i.variantId === variantId && !i.isBuyNow)));
    try {
      await removeCartItem(variantId);
    } catch (err) {
      fetchCart();
      showToast({ message: err.response?.data?.message || 'Không thể xóa sản phẩm khỏi giỏ hàng', type: 'error' });
    }
  };

  const updateQty = async (variantId, quantity) => {
    if (quantity < 1) return removeItem(variantId);
    setRawItems((prev) => prev.map((i) => {
      if (i.variantId !== variantId || i.isBuyNow) return i;
      return { ...i, quantity: Math.min(quantity, i.stock ?? Infinity) };
    }));
    try {
      await updateCartItem(variantId, quantity);
    } catch (err) {
      fetchCart();
      showToast({ message: err.response?.data?.message || 'Không thể cập nhật số lượng', type: 'error' });
    }
  };

  const clearCart = async () => {
    setRawItems([]);
    try { await apiClearCart(); } catch {  }
  };

  const items = rawItems.filter((i) => !i.isBuyNow);
  const total = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

  return (
    <CartContext.Provider value={{ items, allItems: rawItems, addItem, removeItem, updateQty, clearCart, total, itemCount, cartLoading, fetchCart }}>
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => useContext(CartContext);
