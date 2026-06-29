import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { MessageSquare, Send, User as UserIcon, Bot, RefreshCw, X, UserCheck, Users } from 'lucide-react';
import { getSocket } from '../../utils/socketInstance';
import { getChatSessions, getSessionMessages, assignChatSession, adminCloseSession } from '../../api/chat';
import { getAdminUsers } from '../../api/admin';
import { useAuth } from '../../context/AuthContext';

const STATUS_LABEL = { bot: 'Bot', open: 'Đang mở', closed: 'Đã đóng' };
const STATUS_COLOR = {
  bot: 'bg-yellow-100 text-yellow-700',
  open: 'bg-green-100 text-green-700',
  closed: 'bg-gray-100 text-gray-500',
};

function formatTime(date) {
  return new Date(date).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function OnlineDot({ online }) {
  return <span className={`w-2 h-2 rounded-full shrink-0 ${online ? 'bg-green-500' : 'bg-gray-300'}`} title={online ? 'Online' : 'Offline'} />;
}

export default function AdminChatPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [sessions, setSessions] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [statusFilter, setStatusFilter] = useState('open');
  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);

  const [onlineUserIds, setOnlineUserIds] = useState(() => new Set());
  const [staffList, setStaffList] = useState([]);

  const selectedSession = sessions.find((s) => s._id === selectedId);
  const visibleSessions = sessions.filter((s) => statusFilter === 'all' || s.status === statusFilter);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await getChatSessions({ status: 'all', limit: 100 });
      setSessions(res.data?.sessions || []);
    } catch (_) { }
    setLoadingSessions(false);
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    if (!isAdmin) return;
    getAdminUsers({ role: 'staff', limit: 100 })
      .then((res) => setStaffList(res.data?.data || []))
      .catch(() => setStaffList([]));
  }, [isAdmin]);

  const loadMessages = useCallback(async (sessionId) => {
    try {
      const res = await getSessionMessages(sessionId);
      setMessages(res.data?.messages || []);
    } catch (_) { }
  }, []);

  useEffect(() => {
    if (selectedId) loadMessages(selectedId);
  }, [selectedId, loadMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    if (selectedId) inputRef.current?.focus();
  }, [selectedId]);

  useEffect(() => {
    if (!user?._id) return;
    const socket = getSocket();
    const emitJoin = () => socket.emit('join', String(user._id));
    emitJoin();
    socket.on('connect', emitJoin);
    return () => socket.off('connect', emitJoin);
  }, [user?._id]);

  useEffect(() => {
    const socket = getSocket();

    const onMessage = ({ message, session }) => {
      if (!message) return;
      if (String(message.sessionId) === String(selectedId)) {
        setMessages((prev) => {
          if (prev.some((m) => m._id === message._id)) return prev;
          return [...prev, message];
        });
      }
      setSessions((prev) => {
        const exists = prev.some((s) => String(s._id) === String(message.sessionId));
        if (!exists && session) return [session, ...prev];
        return prev.map((s) =>
          String(s._id) === String(message.sessionId)
            ? { ...s, ...(session || {}), lastMessage: message, lastMessageAt: message.createdAt }
            : s
        );
      });
    };

    const onNewSession = ({ session }) => {
      if (!session) return;
      setSessions((prev) => {
        const exists = prev.some((s) => s._id === session._id);
        if (exists) return prev.map((s) => (s._id === session._id ? { ...s, ...session } : s));
        return [session, ...prev];
      });
    };

    const onSessionUpdate = ({ session }) => {
      if (!session) return;
      setSessions((prev) => prev.map((s) => (s._id === session._id ? { ...s, ...session } : s)));
    };

    const onPresenceSnapshot = ({ onlineUserIds: ids }) => {
      setOnlineUserIds(new Set(ids || []));
    };
    const onPresence = ({ userId, isOnline }) => {
      setOnlineUserIds((prev) => {
        const next = new Set(prev);
        if (isOnline) next.add(userId); else next.delete(userId);
        return next;
      });
    };

    socket.on('chat:message', onMessage);
    socket.on('chat:new_session', onNewSession);
    socket.on('chat:session_update', onSessionUpdate);
    socket.on('chat:presence_snapshot', onPresenceSnapshot);
    socket.on('chat:presence', onPresence);

    return () => {
      socket.off('chat:message', onMessage);
      socket.off('chat:new_session', onNewSession);
      socket.off('chat:session_update', onSessionUpdate);
      socket.off('chat:presence_snapshot', onPresenceSnapshot);
      socket.off('chat:presence', onPresence);
    };
  }, [selectedId]);

  const sessionsByStaff = useMemo(() => {
    const map = new Map();
    sessions.forEach((s) => {
      if (!s.assignedTo || !['bot', 'open'].includes(s.status)) return;
      const key = String(s.assignedTo._id || s.assignedTo);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(s);
    });
    return map;
  }, [sessions]);

  const handleSelectSession = (sessionId) => {
    setSelectedId(sessionId);
    setMessages([]);
  };

  const handleTakeOver = async (sessionId) => {
    try {
      const res = await assignChatSession(sessionId);
      setSessions((prev) => prev.map((s) => (s._id === sessionId ? { ...s, ...res.data?.session } : s)));
      getSocket().emit('chat:admin_join', { sessionId });
    } catch (err) {
      alert(err.response?.data?.message || 'Không thể nhận xử lý session này');
    }
  };

  const handleSend = () => {
    const text = input.trim();
    if (!text || !selectedId) return;
    getSocket().emit('chat:admin_send', { sessionId: selectedId, text });
    setInput('');
    inputRef.current?.focus();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleCloseSession = async (sessionId) => {
    try {
      await adminCloseSession(sessionId);
      setSessions((prev) => prev.map((s) => (s._id === sessionId ? { ...s, status: 'closed' } : s)));
      if (selectedId === sessionId) setSelectedId(null);
    } catch (_) { }
  };

  const canReply = selectedSession && (isAdmin || String(selectedSession.assignedTo?._id) === String(user?._id));

  return (
    <div className="flex h-screen bg-gray-50">

      <div className="w-72 bg-white border-r border-gray-200 flex flex-col shrink-0">
        <div className="px-4 py-4 border-b border-gray-100">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-gray-800 flex items-center gap-2">
              <MessageSquare size={18} className="text-red-600" />
              Hội thoại
            </h2>
            <button onClick={loadSessions} className="text-gray-400 hover:text-gray-600 transition-colors">
              <RefreshCw size={16} className={loadingSessions ? 'animate-spin' : ''} />
            </button>
          </div>
          <div className="flex gap-1">
            {['open', 'bot', 'all'].map((s) => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`flex-1 text-xs py-1 rounded-lg font-medium transition-colors ${statusFilter === s ? 'bg-red-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
              >
                {s === 'all' ? 'Tất cả' : STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {visibleSessions.length === 0 && !loadingSessions && (
            <div className="text-center text-gray-400 text-sm py-8">Không có hội thoại nào</div>
          )}
          {visibleSessions.map((session) => (
            <button
              key={session._id}
              onClick={() => handleSelectSession(session._id)}
              className={`w-full text-left px-4 py-3 border-b border-gray-50 hover:bg-gray-50 transition-colors ${selectedId === session._id ? 'bg-red-50 border-l-2 border-l-red-600' : ''
                }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    {isAdmin && <OnlineDot online={onlineUserIds.has(String(session.userId?._id))} />}
                    <span className="font-medium text-sm text-gray-800 truncate">
                      {session.userId?.name || 'Khách hàng'}
                    </span>
                    {session.unreadByAdmin > 0 && (
                      <span className="w-4 h-4 bg-red-600 text-white text-[9px] rounded-full flex items-center justify-center shrink-0">
                        {session.unreadByAdmin}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-400 truncate">
                    {session.lastMessage?.text || session.userId?.email || ''}
                  </p>

                  {isAdmin && (
                    <p className="text-[11px] text-blue-600 truncate mt-0.5">
                      {session.assignedTo?.name ? `Đang hỗ trợ: ${session.assignedTo.name}` : 'Chưa có ai nhận'}
                    </p>
                  )}
                </div>
                <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${STATUS_COLOR[session.status]}`}>
                  {STATUS_LABEL[session.status]}
                </span>
              </div>
              <p className="text-[10px] text-gray-300 mt-1">
                {session.lastMessageAt ? formatTime(session.lastMessageAt) : ''}
              </p>
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 flex flex-col min-w-0">
        {!selectedId ? (
          <div className="flex-1 flex items-center justify-center text-gray-400 flex-col gap-3">
            <MessageSquare size={48} className="text-gray-200" />
            <p className="text-sm">Chọn một hội thoại để bắt đầu</p>
          </div>
        ) : (
          <>

            <div className="bg-white border-b border-gray-200 px-6 py-3 flex items-center justify-between shrink-0">
              <div className="min-w-0">
                <p className="font-semibold text-gray-800 flex items-center gap-2">
                  {isAdmin && <OnlineDot online={onlineUserIds.has(String(selectedSession?.userId?._id))} />}
                  {selectedSession?.userId?.name || 'Khách hàng'}
                </p>
                <p className="text-xs text-gray-400">{selectedSession?.userId?.email}</p>
                {isAdmin && (
                  <p className="text-xs text-blue-600 mt-0.5">
                    {selectedSession?.assignedTo?.name ? `Đang hỗ trợ: ${selectedSession.assignedTo.name}` : 'Chưa có ai nhận'}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className={`text-xs px-2 py-1 rounded-full font-medium ${STATUS_COLOR[selectedSession?.status]}`}>
                  {STATUS_LABEL[selectedSession?.status]}
                </span>
                {!canReply && selectedSession?.status !== 'closed' && (
                  <button
                    onClick={() => handleTakeOver(selectedId)}
                    className="text-xs bg-blue-50 text-blue-600 px-2.5 py-1.5 rounded-lg hover:bg-blue-100 flex items-center gap-1 font-medium transition-colors"
                  >
                    <UserCheck size={13} /> Nhận xử lý
                  </button>
                )}
                {selectedSession?.status !== 'closed' && (
                  <button
                    onClick={() => handleCloseSession(selectedId)}
                    className="text-xs text-gray-500 hover:text-red-600 flex items-center gap-1 transition-colors"
                  >
                    <X size={14} /> Đóng
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-0">
              {messages.map((msg, idx) => {
                const isAdminMsg = msg.sender === 'admin';
                const isUser = msg.sender === 'user';
                return (
                  <div key={msg._id || idx} className={`flex items-end gap-2 ${isAdminMsg ? 'flex-row-reverse' : 'flex-row'}`}>
                    <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${isAdminMsg ? 'bg-blue-500' : isUser ? 'bg-gray-300' : 'bg-red-600'
                      }`}>
                      {msg.sender === 'bot' ? <Bot size={14} className="text-white" /> : <UserIcon size={14} className="text-white" />}
                    </div>
                    <div className={`max-w-[70%] flex flex-col ${isAdminMsg ? 'items-end' : 'items-start'}`}>
                      <span className="text-[10px] text-gray-400 mb-0.5 px-1">
                        {isAdminMsg ? 'Bạn' : isUser ? 'Khách hàng' : 'Bot'} · {formatTime(msg.createdAt)}
                      </span>
                      <div className={`px-3 py-2 rounded-2xl text-sm whitespace-pre-wrap break-words leading-relaxed ${isAdminMsg
                          ? 'bg-blue-500 text-white rounded-br-sm'
                          : 'bg-gray-100 text-gray-800 rounded-bl-sm'
                        }`}>
                        {msg.text}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            {selectedSession?.status === 'closed' ? (
              <div className="bg-gray-50 border-t border-gray-200 px-4 py-3 text-center text-sm text-gray-400">
                Hội thoại đã kết thúc
              </div>
            ) : !canReply ? (
              <div className="bg-gray-50 border-t border-gray-200 px-4 py-3 text-center text-sm text-gray-400">
                Session này đang được nhân viên khác xử lý — bấm "Nhận xử lý" để chuyển về cho bạn
              </div>
            ) : (
              <div className="bg-white border-t border-gray-200 p-3 flex gap-2 shrink-0">
                <input
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Nhập tin nhắn cho khách hàng..."
                  className="flex-1 text-sm border border-gray-200 rounded-xl px-4 py-2 outline-none focus:border-red-400"
                  maxLength={1000}
                />
                <button
                  onClick={handleSend}
                  disabled={!input.trim()}
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:bg-gray-200 text-white rounded-xl transition-colors flex items-center gap-2 text-sm font-medium"
                >
                  <Send size={16} /> Gửi
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {isAdmin && (
        <div className="w-64 bg-white border-l border-gray-200 flex flex-col shrink-0">
          <div className="px-4 py-4 border-b border-gray-100">
            <h2 className="font-semibold text-gray-800 flex items-center gap-2">
              <Users size={18} className="text-blue-600" /> Nhân viên
            </h2>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-gray-50">
            {staffList.length === 0 ? (
              <div className="text-center text-gray-400 text-sm py-8">Chưa có nhân viên</div>
            ) : (
              staffList.map((s) => {
                const helping = sessionsByStaff.get(String(s._id)) || [];
                const online = onlineUserIds.has(String(s._id));
                return (
                  <div key={s._id} className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <OnlineDot online={online} />
                      <p className="text-sm font-medium text-gray-800 truncate">{s.name}</p>
                    </div>
                    <p className="text-xs text-gray-400 truncate ml-4">{s.email}</p>
                    {helping.length === 0 ? (
                      <p className="text-[11px] text-gray-400 mt-1 ml-4">Chưa hỗ trợ ai</p>
                    ) : (
                      <p className="text-[11px] text-blue-600 mt-1 ml-4 truncate">
                        Đang hỗ trợ: {helping.map((h) => h.userId?.name || 'Khách').join(', ')}
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
