import axios from 'axios';

const instance = axios.create({ baseURL: import.meta.env.VITE_API_URL });


let refreshPromise = null;

let permRefreshPromise = null;


instance.interceptors.request.use((config) => {
  const user = JSON.parse(localStorage.getItem('user') || 'null');
  if (user?.accessToken) {
    config.headers.Authorization = `Bearer ${user.accessToken}`;
  }
  return config;
});


instance.interceptors.response.use(
  (res) => res,
  async (err) => {
    const original = err.config;

    if (err.response?.status === 401 && !original._retry) {
      original._retry = true;
      try {
        const user = JSON.parse(localStorage.getItem('user') || 'null');
        if (user?.refreshToken) {

          if (!refreshPromise) {
            refreshPromise = axios
              .post(`${import.meta.env.VITE_API_URL}/auth/refresh-token`, { refreshToken: user.refreshToken })
              .finally(() => { refreshPromise = null; });
          }
          const { data } = await refreshPromise;
          const updated = { ...user, accessToken: data.data.accessToken, refreshToken: data.data.refreshToken };
          localStorage.setItem('user', JSON.stringify(updated));
          original.headers.Authorization = `Bearer ${data.data.accessToken}`;
          return instance(original);
        }
      } catch {
        refreshPromise = null;
        localStorage.removeItem('user');
        window.location.href = '/login';
      }
    }


    if (err.response?.status === 403 && !original?._permRetry && !original?.url?.includes('/auth/me')) {
      original._permRetry = true;
      const saved = JSON.parse(localStorage.getItem('user') || 'null');
      if (saved) {
        try {
          if (!permRefreshPromise) {
            permRefreshPromise = instance.get('/auth/me').finally(() => { permRefreshPromise = null; });
          }
          const { data } = await permRefreshPromise;
          if (data?.data) {
            const updated = { ...saved, role: data.data.role, permissions: data.data.permissions };
            localStorage.setItem('user', JSON.stringify(updated));
            window.dispatchEvent(new CustomEvent('auth:user-updated', { detail: updated }));
          }
        } catch {

        }
      }
    }

    return Promise.reject(err);
  }
);

export default instance;
