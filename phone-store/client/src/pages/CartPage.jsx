import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { useCoupon } from '../hooks/useCoupon';
import Breadcrumb from '../components/ui/Breadcrumb';
import CartEmpty from '../components/cart/CartEmpty';
import CartItem from '../components/cart/CartItem';
import CouponInput from '../components/cart/CouponInput';
import OrderSummary from '../components/cart/OrderSummary';

export default function CartPage() {
  const { items, removeItem, updateQty, fetchCart } = useCart();
  const { user } = useAuth();
  const navigate = useNavigate();


  useEffect(() => { fetchCart(); }, []);

  const inStockIds = (list) => list.filter(i => i.stock > 0).map(i => i.variantId);

  const [selectedIds, setSelectedIds] = useState(() => new Set(inStockIds(items)));
  const selectAllRef = useRef(null);


  useEffect(() => {
    setSelectedIds(prev => {
      const currentIds = new Set(items.map(i => i.variantId));
      const next = new Set([...prev].filter(id => currentIds.has(id)));
      for (const item of items) {
        if (!prev.has(item.variantId) && item.stock > 0) next.add(item.variantId);
      }
      return next;
    });
  }, [items]);

  const selectableIds = inStockIds(items);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selectedIds.size > 0 && selectedIds.size < selectableIds.length;
    }
  }, [selectedIds.size, selectableIds.length]);

  const allSelected = selectableIds.length > 0 && selectedIds.size === selectableIds.length;

  const toggleAll = () =>
    setSelectedIds(allSelected ? new Set() : new Set(selectableIds));

  const toggleOne = (variantId) => {
    const item = items.find(i => i.variantId === variantId);
    if (item && item.stock <= 0) return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.has(variantId) ? next.delete(variantId) : next.add(variantId);
      return next;
    });
  };

  const totalQty = items.reduce((sum, i) => sum + i.quantity, 0);
  const selectedItems = items.filter(i => selectedIds.has(i.variantId));
  const selectedQty = selectedItems.reduce((sum, i) => sum + i.quantity, 0);
  const selectedTotal = selectedItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const shippingFee = selectedTotal > 0 ? (selectedTotal >= 5000000 ? 0 : 30000) : 0;

  const { couponCode, setCouponCode, coupon, couponError, applying, handleApply, handleRemove } = useCoupon(selectedTotal);
  const grandTotal = selectedTotal + shippingFee - (coupon?.discountAmount || 0);

  const handleCheckout = () => {
    if (!selectedIds.size) return;
    if (!user) navigate('/login', { state: { from: '/checkout' } });
    else navigate('/checkout', { state: { coupon, selectedVariantIds: [...selectedIds] } });
  };

  if (!items.length) return <CartEmpty />;

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <Breadcrumb items={[{ label: 'Giỏ hàng' }]} />
      <h1 className="section-title text-2xl mb-6">
        Giỏ hàng <span className="text-gray-400 font-normal text-lg">({totalQty} sản phẩm)</span>
      </h1>

      <div className="grid md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-3">
          <div className="card px-4 py-3 flex items-center gap-3">
            <input
              type="checkbox"
              ref={selectAllRef}
              checked={allSelected}
              onChange={toggleAll}
              className="w-4 h-4 accent-red-600 cursor-pointer"
            />
            <span className="text-sm text-gray-600 flex-1">Chọn tất cả ({totalQty} sản phẩm)</span>
            {selectedIds.size > 0 && selectedIds.size < selectableIds.length && (
              <span className="text-xs text-gray-400">Đã chọn {selectedIds.size}</span>
            )}
          </div>

          {items.map((item) => (
            <CartItem
              key={item.variantId}
              item={item}
              selected={selectedIds.has(item.variantId)}
              onToggle={toggleOne}
              onUpdateQty={updateQty}
              onRemove={removeItem}
            />
          ))}
        </div>

        <div className="space-y-4">
          <CouponInput
            coupon={coupon}
            couponCode={couponCode}
            setCouponCode={setCouponCode}
            couponError={couponError}
            applying={applying}
            onApply={handleApply}
            onRemove={handleRemove}
          />
          <OrderSummary
            selectedItems={selectedItems}
            selectedQty={selectedQty}
            total={selectedTotal}
            coupon={coupon}
            shippingFee={shippingFee}
            grandTotal={grandTotal}
            user={user}
            onCheckout={handleCheckout}
          />
        </div>
      </div>
    </div>
  );
}
