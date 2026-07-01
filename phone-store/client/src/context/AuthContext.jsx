import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { logout as apiLogout } from '../api/auth';
import { disconnectSocket } from '../utils/socketInstance';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('user');
    try {
      return saved ? JSON.parse(saved) : null;
    } catch {
      localStorage.removeItem('user');
      return null;
    }
  });

  const loginUser = (userData) => {
    setUser(userData);
    localStorage.setItem('user', JSON.stringify(userData));
  };


  useEffect(() => {
    const onUserUpdated = (e) => setUser(e.detail);
    window.addEventListener('auth:user-updated', onUserUpdated);
    return () => window.removeEventListener('auth:user-updated', onUserUpdated);
  }, []);

  const logout = () => {
    const saved = JSON.parse(localStorage.getItem('user') || 'null');
    if (saved) apiLogout().catch(() => { });
    disconnectSocket();
    setUser(null);
    localStorage.removeItem('user');
  };

  const hasPermission = useCallback((perm) => {
    if (!user) return false;
    if (user.role === 'admin') return true;
    return user.permissions?.includes(perm) ?? false;
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, loginUser, logout, hasPermission }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
