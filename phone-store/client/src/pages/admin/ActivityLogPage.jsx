import { useEffect, useState, useCallback, Fragment } from 'react';
import { getActivityLogs, getActivityStats, getTimeHeatmap, getActivityUsers, getClickRankings } from '../../api/activity';
import {
  getCartedProducts, getCartedProductCustomers,
  getRemovedCartProducts, getRemovedCartProductCustomers,
} from '../../api/admin';
import Pagination from '../../components/ui/Pagination';
import { Activity, Users, ShieldAlert, Search, AlertTriangle, UserCheck, MousePointerClick, ShoppingCart, Trash2, X } from 'lucide-react';

const TABS = [
  { key: 'customer', label: 'Hành vi khách hàng', icon: Users },
  { key: 'staff', label: 'Nhật ký nhân viên', icon: ShieldAlert },
];

const DOW_ORDER = [2, 3, 4, 5, 6, 7, 1];
const DOW_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);

const TYPE_OPTIONS = [
  { value: '', label: 'Tất cả loại' },
  { value: 'page_view', label: 'Xem trang' },
  { value: 'api', label: 'Hành động (API)' },
  { value: 'interaction', label: 'Click banner/sản phẩm' },
];

const ROLE_BADGE = {
  admin: 'bg-red-100 text-red-700',
  staff: 'bg-yellow-100 text-yellow-700',
  user: 'bg-gray-100 text-gray-600',
  guest: 'bg-gray-50 text-gray-400',
};

const STATUS_COLOR = (code) => {
  if (!code) return 'text-gray-400';
  if (code >= 500) return 'text-red-600';
  if (code >= 400) return 'text-orange-500';
  return 'text-green-600';
};

const SENSITIVE_ACTION_KEYWORDS = [
  'Xóa', 'Đổi role', 'Đổi quyền', 'Khóa/mở tài khoản',
  'nạp tiền', 'rút tiền', 'trả hàng', 'trạng thái đơn hàng', 'Xác nhận thanh toán',
];

const isSensitiveAction = (action) => SENSITIVE_ACTION_KEYWORDS.some((k) => action?.includes(k));

const isImportantLog = (log) =>
  log.statusCode >= 400 || log.method === 'DELETE' || isSensitiveAction(log.action);

export default function ActivityLogPage() {
  const [tab, setTab] = useState('customer');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const [activityUsers, setActivityUsers] = useState([]);
  const [activityUsersLoading, setActivityUsersLoading] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState('');

  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const [stats, setStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(true);

  const [timeHeatmap, setTimeHeatmap] = useState([]);
  const [timeHeatmapLoading, setTimeHeatmapLoading] = useState(true);

  const [clickRankings, setClickRankings] = useState({ banners: [], products: [] });
  const [clickRankingsLoading, setClickRankingsLoading] = useState(true);

  const [cartedProducts, setCartedProducts] = useState([]);
  const [cartedLoading, setCartedLoading] = useState(true);

  const [removedProducts, setRemovedProducts] = useState([]);
  const [removedLoading, setRemovedLoading] = useState(true);

  const [cartCustomerModal, setCartCustomerModal] = useState(null);

  const load = useCallback((p = 1) => {
    setLoading(true);
    getActivityLogs({
      scope: tab,
      q: selectedUserId ? undefined : (q || undefined),
      userId: selectedUserId || undefined,
      type: type || undefined, from: from || undefined, to: to || undefined, page: p, limit: 30,
    })
      .then((res) => { setLogs(res.data.data || []); setTotalPages(res.data.pagination?.pages || 1); })
      .catch(() => { setLogs([]); setTotalPages(1); })
      .finally(() => setLoading(false));
  }, [tab, q, selectedUserId, type, from, to]);

  const loadStats = useCallback(() => {
    setStatsLoading(true);
    getActivityStats({ scope: tab, userId: selectedUserId || undefined, from: from || undefined, to: to || undefined })
      .then((res) => setStats(res.data.data))
      .catch(() => setStats(null))
      .finally(() => setStatsLoading(false));
  }, [tab, selectedUserId, from, to]);

  useEffect(() => {
    const t = setTimeout(() => { setPage(1); load(1); }, 350);
    return () => clearTimeout(t);
  }, [tab, q, selectedUserId, type, from, to]);

  useEffect(() => { loadStats(); }, [loadStats]);

  useEffect(() => {
    if (tab !== 'customer') return;
    setTimeHeatmapLoading(true);
    getTimeHeatmap({ scope: tab, userId: selectedUserId || undefined, from: from || undefined, to: to || undefined })
      .then((res) => setTimeHeatmap(res.data.data || []))
      .catch(() => setTimeHeatmap([]))
      .finally(() => setTimeHeatmapLoading(false));
  }, [tab, selectedUserId, from, to]);

  useEffect(() => {
    if (tab !== 'customer') return;
    setClickRankingsLoading(true);
    getClickRankings({ from: from || undefined, to: to || undefined })
      .then((res) => setClickRankings(res.data.data || { banners: [], products: [] }))
      .catch(() => setClickRankings({ banners: [], products: [] }))
      .finally(() => setClickRankingsLoading(false));
  }, [tab, from, to]);

  useEffect(() => {
    if (tab !== 'customer') return;
    setCartedLoading(true);
    getCartedProducts(10)
      .then((res) => setCartedProducts(res.data.data || []))
      .catch(() => setCartedProducts([]))
      .finally(() => setCartedLoading(false));

    setRemovedLoading(true);
    getRemovedCartProducts(10)
      .then((res) => setRemovedProducts(res.data.data || []))
      .catch(() => setRemovedProducts([]))
      .finally(() => setRemovedLoading(false));
  }, [tab]);

  const CART_FETCH_CUSTOMERS = { carted: getCartedProductCustomers, removed: getRemovedCartProductCustomers };

  const openCartCustomers = (type, product) => {
    setCartCustomerModal({ type, product, customers: [], loading: true });
    CART_FETCH_CUSTOMERS[type](product._id)
      .then((res) => setCartCustomerModal({ type, product, customers: res.data.data || [], loading: false }))
      .catch(() => setCartCustomerModal({ type, product, customers: [], loading: false }));
  };

  useEffect(() => {
    setSelectedUserId('');
    setActivityUsersLoading(true);
    getActivityUsers({ scope: tab })
      .then((res) => setActivityUsers(res.data.data || []))
      .catch(() => setActivityUsers([]))
      .finally(() => setActivityUsersLoading(false));
  }, [tab]);

  const maxActionCount = stats?.topActions?.[0]?.count || 1;
  const maxUserCount = stats?.topUsers?.[0]?.count || 1;
  const heatmapMap = {};
  timeHeatmap.forEach((r) => { heatmapMap[`${r.dow}-${r.hour}`] = r.count; });

  const sortedCounts = timeHeatmap.map((r) => r.count).filter((c) => c > 0).sort((a, b) => a - b);
  const quantile = (p) => sortedCounts[Math.min(sortedCounts.length - 1, Math.floor(sortedCounts.length * p))] || 0;
  const heatmapLevels = sortedCounts.length
    ? [quantile(0.25), quantile(0.5), quantile(0.75), quantile(0.9)]
    : [0, 0, 0, 0];
  const HEATMAP_COLORS = ['#f3f4f6', 'rgba(37,99,235,0.18)', 'rgba(37,99,235,0.4)', 'rgba(37,99,235,0.62)', 'rgba(37,99,235,0.82)', 'rgba(37,99,235,1)'];
  const heatLevel = (count) => {
    if (!count) return 0;
    let lvl = 1;
    while (lvl <= 4 && count > heatmapLevels[lvl - 1]) lvl++;
    return lvl;
  };
  const selectedUser = activityUsers.find((u) => u._id === selectedUserId);

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <Activity size={22} className="text-blue-600" /> Giám sát hoạt động
        </h1>
        <p className="text-sm text-gray-500 mt-1">Phân tích hành vi khách hàng và giám sát hành vi nhân viên</p>
      </div>

      <div className="flex gap-1 bg-gray-100 rounded-lg p-1 w-fit">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-md transition-all ${tab === t.key ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'
              }`}
          >
            <t.icon size={15} /> {t.label}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[200px]">
          <label className="text-xs font-medium text-gray-500 block mb-1">Tìm theo tên/email</label>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setSelectedUserId(''); }}
              placeholder="Nhập tên hoặc email..."
              className="w-full pl-8 pr-3 py-2 text-sm border border-gray-200 rounded-lg outline-none focus:border-blue-400"
            />
          </div>
        </div>
        <div className="flex-1 min-w-[220px]">
          <label className="text-xs font-medium text-gray-500 block mb-1">
            Chọn {tab === 'staff' ? 'nhân viên' : 'khách hàng'} cụ thể
          </label>
          <div className="relative">
            <UserCheck size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <select
              value={selectedUserId}
              onChange={(e) => { setSelectedUserId(e.target.value); setQ(''); }}
              disabled={activityUsersLoading}
              className="w-full pl-8 pr-3 py-2 text-sm border border-gray-200 rounded-lg outline-none focus:border-blue-400 appearance-none bg-white"
            >
              <option value="">{tab === 'staff' ? 'Tất cả nhân viên' : 'Tất cả khách hàng'}</option>
              {activityUsers.map((u) => (
                <option key={u._id} value={u._id}>{u.name} — {u.email} ({u.count})</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="text-xs font-medium text-gray-500 block mb-1">Loại</label>
          <select value={type} onChange={(e) => setType(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-blue-400">
            {TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs font-medium text-gray-500 block mb-1">Từ ngày</label>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-blue-400" />
        </div>
        <div>
          <label className="text-xs font-medium text-gray-500 block mb-1">Đến ngày</label>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-blue-400" />
        </div>
      </div>

      {selectedUser && (
        <div className="flex items-center gap-2 bg-blue-50 border border-blue-100 text-blue-700 text-sm rounded-xl px-4 py-2.5">
          <UserCheck size={15} className="shrink-0" />
          Đang xem riêng hoạt động của <strong>{selectedUser.name}</strong> ({selectedUser.email}) — {selectedUser.count} hành động.
          <button onClick={() => setSelectedUserId('')} className="ml-auto text-xs underline shrink-0">Xem tất cả</button>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          <h3 className="font-semibold text-gray-800">Top hành động</h3>
          <p className="text-xs text-gray-400 mb-4">
            Hành động được thực hiện nhiều nhất trong khoảng thời gian đã chọn
            {tab === 'staff' && <span className="text-red-500"> — chữ đỏ là hành động cần chú ý</span>}
          </p>
          {statsLoading ? (
            <div className="text-sm text-gray-400 py-8 text-center">Đang tải...</div>
          ) : !stats?.topActions?.length ? (
            <div className="text-sm text-gray-400 py-8 text-center">Chưa có dữ liệu</div>
          ) : (
            <div className="space-y-2.5">
              {stats.topActions.map((a) => {
                const sensitive = tab === 'staff' && isSensitiveAction(a._id);
                return (
                  <div key={a._id} className="flex items-center gap-3">
                    {sensitive && <AlertTriangle size={13} className="text-red-500 shrink-0" />}
                    <p className={`text-sm flex-1 min-w-0 truncate ${sensitive ? 'text-red-600 font-semibold' : 'text-gray-700'}`}>{a._id}</p>
                    <div className="w-24 bg-gray-100 rounded-full h-1.5 shrink-0">
                      <div className={`h-1.5 rounded-full ${sensitive ? 'bg-red-500' : 'bg-blue-500'}`} style={{ width: `${Math.round((a.count / maxActionCount) * 100)}%` }} />
                    </div>
                    <span className={`text-xs font-semibold w-10 text-right shrink-0 ${sensitive ? 'text-red-600' : 'text-gray-500'}`}>{a.count}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          <h3 className="font-semibold text-gray-800">
            {tab === 'staff' ? 'Nhân viên hoạt động nhiều nhất' : 'Khách hàng hoạt động nhiều nhất'}
          </h3>
          <p className="text-xs text-gray-400 mb-4">Xếp hạng theo số hành động đã ghi nhận</p>
          {statsLoading ? (
            <div className="text-sm text-gray-400 py-8 text-center">Đang tải...</div>
          ) : !stats?.topUsers?.length ? (
            <div className="text-sm text-gray-400 py-8 text-center">Chưa có dữ liệu</div>
          ) : (
            <div className="space-y-2.5">
              {stats.topUsers.map((u) => (
                <div key={u._id} className="flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-700 truncate">{u.name} <span className="text-gray-400">· {u.email}</span></p>
                  </div>
                  <div className="w-24 bg-gray-100 rounded-full h-1.5 shrink-0">
                    <div className="bg-cyan-500 h-1.5 rounded-full" style={{ width: `${Math.round((u.count / maxUserCount) * 100)}%` }} />
                  </div>
                  <span className="text-xs font-semibold text-gray-500 w-10 text-right shrink-0">{u.count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {tab === 'customer' && (
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          <h3 className="font-semibold text-gray-800">
            Top 3 sản phẩm {selectedUser ? `${selectedUser.name} xem nhiều nhất` : 'được xem nhiều nhất'}
          </h3>
          <p className="text-xs text-gray-400 mb-4">Xếp hạng theo số lần xem trang chi tiết sản phẩm</p>
          {statsLoading ? (
            <div className="text-sm text-gray-400 py-8 text-center">Đang tải...</div>
          ) : !stats?.topProducts?.length ? (
            <div className="text-sm text-gray-400 py-8 text-center">Chưa có dữ liệu</div>
          ) : (
            <div className="grid sm:grid-cols-3 gap-4">
              {stats.topProducts.map((p, i) => (
                <div key={p.slug} className="flex items-center gap-3 border border-gray-100 rounded-xl p-3">
                  <span className="shrink-0 w-6 h-6 rounded-full bg-blue-100 text-blue-600 text-xs font-bold flex items-center justify-center">{i + 1}</span>
                  {p.image && (
                    <img src={p.image} alt={p.name} className="w-10 h-10 rounded-lg object-cover shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-800 truncate">{p.name}</p>
                    <p className="text-xs text-gray-400">{p.count} lượt xem</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'customer' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <h3 className="font-semibold text-gray-800 flex items-center gap-2">
              <MousePointerClick size={16} className="text-blue-600" /> Banner được click nhiều nhất
            </h3>
            <p className="text-xs text-gray-400 mb-4">Bao gồm banner chính, banner quảng cáo và banner 2 bên trang</p>
            {clickRankingsLoading ? (
              <div className="text-sm text-gray-400 py-8 text-center">Đang tải...</div>
            ) : !clickRankings.banners.length ? (
              <div className="text-sm text-gray-400 py-8 text-center">Chưa có dữ liệu</div>
            ) : (
              <div className="space-y-2.5">
                {clickRankings.banners.map((b, i) => {
                  const max = clickRankings.banners[0].count || 1;
                  return (
                    <div key={b.bannerId} className="flex items-center gap-3">
                      <span className="shrink-0 w-5 h-5 rounded-full bg-blue-100 text-blue-600 text-[11px] font-bold flex items-center justify-center">{i + 1}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-gray-700 truncate whitespace-pre-line">{b.title}</p>
                        <p className="text-[11px] text-gray-400">{b.bannerTypeLabel}</p>
                      </div>
                      <div className="w-20 bg-gray-100 rounded-full h-1.5 shrink-0">
                        <div className="bg-blue-500 h-1.5 rounded-full" style={{ width: `${Math.round((b.count / max) * 100)}%` }} />
                      </div>
                      <span className="text-xs font-semibold text-gray-500 w-8 text-right shrink-0">{b.count}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <h3 className="font-semibold text-gray-800 flex items-center gap-2">
              <MousePointerClick size={16} className="text-blue-600" /> Sản phẩm được click nhiều nhất
            </h3>
            <p className="text-xs text-gray-400 mb-4">Số lượt click vào ảnh/tên sản phẩm trên các trang duyệt, tìm kiếm</p>
            {clickRankingsLoading ? (
              <div className="text-sm text-gray-400 py-8 text-center">Đang tải...</div>
            ) : !clickRankings.products.length ? (
              <div className="text-sm text-gray-400 py-8 text-center">Chưa có dữ liệu</div>
            ) : (
              <div className="space-y-2.5">
                {clickRankings.products.map((p, i) => {
                  const max = clickRankings.products[0].count || 1;
                  return (
                    <div key={p.productId} className="flex items-center gap-3">
                      <span className="shrink-0 w-5 h-5 rounded-full bg-blue-100 text-blue-600 text-[11px] font-bold flex items-center justify-center">{i + 1}</span>
                      {p.image && <img src={p.image} alt={p.name} className="w-8 h-8 rounded-lg object-cover shrink-0" />}
                      <p className="text-sm text-gray-700 flex-1 min-w-0 truncate">{p.name}</p>
                      <div className="w-20 bg-gray-100 rounded-full h-1.5 shrink-0">
                        <div className="bg-blue-500 h-1.5 rounded-full" style={{ width: `${Math.round((p.count / max) * 100)}%` }} />
                      </div>
                      <span className="text-xs font-semibold text-gray-500 w-8 text-right shrink-0">{p.count}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'customer' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <h3 className="font-semibold text-gray-800">Sản phẩm được thêm vào giỏ hàng</h3>
            <p className="text-xs text-gray-400 mb-4">
              Xếp hạng theo số khách đang giữ trong giỏ hàng (giảm dần) — bấm vào sản phẩm để xem danh sách khách hàng
            </p>

            {cartedLoading ? (
              <div className="text-sm text-gray-400 py-8 text-center">Đang tải...</div>
            ) : !cartedProducts.length ? (
              <div className="text-sm text-gray-400 py-8 text-center">Chưa có sản phẩm nào trong giỏ hàng khách</div>
            ) : (
              <div className="space-y-1">
                {cartedProducts.map((p, i) => (
                  <button
                    key={p._id}
                    onClick={() => openCartCustomers('carted', p)}
                    className="w-full flex items-center gap-3 py-2 px-2 -mx-2 rounded-xl hover:bg-blue-50 transition-colors text-left"
                  >
                    <span className={`w-5 text-xs font-bold text-center shrink-0 ${i < 3 ? 'text-blue-600' : 'text-gray-400'}`}>
                      #{i + 1}
                    </span>
                    <img
                      src={p.images?.[0] || 'https://placehold.co/40x40'}
                      alt={p.name}
                      className="w-9 h-9 object-cover rounded-lg shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-800 truncate">{p.name}</p>
                      <p className="text-xs text-gray-400">{p.totalQuantity?.toLocaleString()} sản phẩm trong giỏ</p>
                    </div>
                    <div className="flex items-center gap-1.5 text-blue-600 font-bold text-sm shrink-0">
                      <ShoppingCart size={14} />
                      {p.customerCount?.toLocaleString()} khách
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <h3 className="font-semibold text-gray-800">Sản phẩm bị bỏ khỏi giỏ hàng</h3>
            <p className="text-xs text-gray-400 mb-4">
              Xếp hạng theo số khách đã từng chủ động bỏ ra khỏi giỏ (giảm dần) — bấm vào sản phẩm để xem chi tiết
            </p>

            {removedLoading ? (
              <div className="text-sm text-gray-400 py-8 text-center">Đang tải...</div>
            ) : !removedProducts.length ? (
              <div className="text-sm text-gray-400 py-8 text-center">Chưa có dữ liệu sản phẩm bị bỏ khỏi giỏ</div>
            ) : (
              <div className="space-y-1">
                {removedProducts.map((p, i) => (
                  <button
                    key={p._id}
                    onClick={() => openCartCustomers('removed', p)}
                    className="w-full flex items-center gap-3 py-2 px-2 -mx-2 rounded-xl hover:bg-red-50 transition-colors text-left"
                  >
                    <span className={`w-5 text-xs font-bold text-center shrink-0 ${i < 3 ? 'text-red-500' : 'text-gray-400'}`}>
                      #{i + 1}
                    </span>
                    <img
                      src={p.images?.[0] || 'https://placehold.co/40x40'}
                      alt={p.name}
                      className="w-9 h-9 object-cover rounded-lg shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-800 truncate">{p.name}</p>
                      <p className="text-xs text-gray-400">{p.totalRemovals?.toLocaleString()} lần bị bỏ khỏi giỏ</p>
                    </div>
                    <div className="flex items-center gap-1.5 text-red-500 font-bold text-sm shrink-0">
                      <Trash2 size={14} />
                      {p.customerCount?.toLocaleString()} khách
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'customer' && (
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
          <h3 className="font-semibold text-gray-800 flex items-center gap-2">
            <Activity size={16} className="text-blue-600" /> Heatmap thời gian hoạt động
          </h3>
          <p className="text-xs text-gray-400 mb-4">Khung giờ/ngày khách hoạt động nhiều nhất (giờ Việt Nam) — màu đậm hơn = nhiều hoạt động hơn</p>

          {timeHeatmapLoading ? (
            <div className="text-sm text-gray-400 py-8 text-center">Đang tải...</div>
          ) : !timeHeatmap.length ? (
            <div className="text-sm text-gray-400 py-8 text-center">Chưa có dữ liệu</div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '32px repeat(7, 1fr)', gap: 3 }}>
              <div />
              {DOW_LABELS.map((d) => (
                <div key={d} className="text-[10px] text-gray-400 text-center font-medium">{d}</div>
              ))}
              {HOURS.map((h) => (
                <Fragment key={h}>
                  <div className="text-[9px] text-gray-400 text-right pr-1 flex items-center justify-end">{h}h</div>
                  {DOW_ORDER.map((dow) => {
                    const count = heatmapMap[`${dow}-${h}`] || 0;
                    return (
                      <div
                        key={`${dow}-${h}`}
                        title={`${DOW_LABELS[DOW_ORDER.indexOf(dow)]} ${h}h: ${count} hoạt động`}
                        className="rounded-sm"
                        style={{ height: 14, backgroundColor: HEATMAP_COLORS[heatLevel(count)] }}
                      />
                    );
                  })}
                </Fragment>
              ))}
            </div>
          )}

          {!timeHeatmapLoading && timeHeatmap.length > 0 && (
            <div className="flex items-center gap-1.5 mt-4 text-[10px] text-gray-400">
              <span>Ít</span>
              {HEATMAP_COLORS.map((c, i) => (
                <span key={i} className="w-4 h-3 rounded-sm" style={{ backgroundColor: c }} />
              ))}
              <span>Nhiều</span>
              <span className="ml-2 text-gray-300">
                (0 · 1–{heatmapLevels[0]} · {heatmapLevels[0] + 1}–{heatmapLevels[1]} · {heatmapLevels[1] + 1}–{heatmapLevels[2]} · {heatmapLevels[2] + 1}–{heatmapLevels[3]} · &gt;{heatmapLevels[3]} hoạt động)
              </span>
            </div>
          )}
        </div>
      )}

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        {tab === 'staff' && (
          <div className="px-4 py-2.5 bg-red-50 border-b border-red-100 text-xs text-red-600 flex items-center gap-1.5">
            <AlertTriangle size={13} /> Dòng bôi đỏ là hành động cần chú ý: xóa dữ liệu, đổi quyền/role, giao dịch tiền (ví/hoàn tiền/rút tiền), xử lý đơn/trả hàng, hoặc request bị lỗi/từ chối.
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-500 text-xs uppercase">
              <tr>
                <th className="text-left px-4 py-3">Thời gian</th>
                <th className="text-left px-4 py-3">Người dùng</th>
                <th className="text-left px-4 py-3">Hành động</th>
                <th className="text-left px-4 py-3">Method &amp; Path</th>
                <th className="text-left px-4 py-3">Trạng thái</th>
                <th className="text-left px-4 py-3">IP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr><td colSpan={6} className="text-center text-gray-400 py-10">Đang tải...</td></tr>
              ) : !logs.length ? (
                <tr><td colSpan={6} className="text-center text-gray-400 py-10">Không có dữ liệu</td></tr>
              ) : (
                logs.map((l) => {
                  const important = tab === 'staff' && isImportantLog(l);
                  return (
                    <tr key={l._id} className={important ? 'bg-red-50 hover:bg-red-100' : 'hover:bg-gray-50'}>
                      <td className={`px-4 py-2.5 whitespace-nowrap ${important ? 'text-red-500' : 'text-gray-500'}`}>
                        {new Date(l.createdAt).toLocaleString('vi-VN')}
                      </td>
                      <td className="px-4 py-2.5">
                        {l.userId ? (
                          <div>
                            <p className={`font-medium ${important ? 'text-red-700' : 'text-gray-800'}`}>{l.userId.name}</p>
                            <p className="text-xs text-gray-400">{l.userId.email}</p>
                          </div>
                        ) : (
                          <span className="text-gray-400">Khách (chưa đăng nhập)</span>
                        )}
                        <span className={`inline-block mt-1 text-[10px] px-1.5 py-0.5 rounded-full font-medium ${ROLE_BADGE[l.role] || ROLE_BADGE.guest}`}>
                          {l.role}
                        </span>
                      </td>
                      <td className={`px-4 py-2.5 ${important ? 'text-red-700 font-semibold' : 'text-gray-700'}`}>
                        <span className="inline-flex items-center gap-1.5">
                          {important && <AlertTriangle size={13} className="text-red-500 shrink-0" />}
                          {l.action}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-gray-400 font-mono text-xs">{l.method} {l.path}</td>
                      <td className={`px-4 py-2.5 font-semibold ${STATUS_COLOR(l.statusCode)}`}>{l.statusCode || '—'}</td>
                      <td className="px-4 py-2.5 text-gray-400 font-mono text-xs">{l.ip || '—'}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Pagination page={page} totalPages={totalPages} loading={loading} onPageChange={(p) => { setPage(p); load(p); }} />

      {cartCustomerModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => setCartCustomerModal(null)}>
          <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-2xl max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1 shrink-0">
              <h3 className="font-bold text-gray-800 flex items-center gap-2 min-w-0">
                {cartCustomerModal.type === 'removed'
                  ? <Trash2 size={18} className="text-red-500 shrink-0" />
                  : <ShoppingCart size={18} className="text-blue-600 shrink-0" />}
                <span className="truncate">{cartCustomerModal.product.name}</span>
              </h3>
              <button onClick={() => setCartCustomerModal(null)} className="text-gray-400 hover:text-gray-600 shrink-0"><X size={18} /></button>
            </div>
            <p className="text-xs text-gray-400 mb-4 shrink-0">
              {cartCustomerModal.type === 'removed'
                ? 'Khách hàng đã từng bỏ sản phẩm này khỏi giỏ hàng'
                : 'Khách hàng đang có sản phẩm này trong giỏ hàng'}
            </p>

            <div className="overflow-y-auto flex-1 -mx-2 px-2">
              {cartCustomerModal.loading ? (
                <div className="text-sm text-gray-400 py-8 text-center">Đang tải...</div>
              ) : !cartCustomerModal.customers.length ? (
                <div className="text-sm text-gray-400 py-8 text-center">Không tìm thấy khách hàng nào</div>
              ) : (
                <div className="space-y-2">
                  {cartCustomerModal.customers.map((c, i) => {
                    const variants = c.variants || (c.variant ? [c.variant] : []);
                    const eventDate = c.addedAt || c.removedAt;
                    return (
                      <div key={i} className="flex items-center justify-between gap-3 py-2 border-b last:border-0">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-gray-800 truncate">{c.user?.name || 'Không rõ'}</p>
                          <p className="text-xs text-gray-400 truncate">{c.user?.email}{c.user?.phone ? ` · ${c.user.phone}` : ''}</p>
                          {variants.length > 0 && (
                            <p className="text-xs text-gray-400 truncate">
                              {variants.map((v) => [v.color, v.storage].filter(Boolean).join('/')).join(', ')}
                            </p>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <p className={`text-sm font-bold ${cartCustomerModal.type === 'removed' ? 'text-red-500' : 'text-blue-600'}`}>x{c.quantity}</p>
                          {eventDate && (
                            <p className="text-[11px] text-gray-400">{new Date(eventDate).toLocaleDateString('vi-VN')}</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
