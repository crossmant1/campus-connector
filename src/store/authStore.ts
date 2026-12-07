import { create } from 'zustand';
import api from '@/lib/api';
import { initializeSocket, disconnectSocket } from '@/lib/socket';

interface User {
  id: string;
  email: string;
  role: string;
  name: string;
  profile_picture?: string;
  university?: string;
  department?: string;
}

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name: string, university: string) => Promise<void>;
  logout: () => Promise<void>;
  fetchCurrentUser: () => Promise<void>;
}

function apiErrorMessage(error: any, fallback: string) {
  const data = error?.response?.data;
  if (typeof data === 'string' && data.trim()) return data;
  const detail = data?.details?.[0]?.msg;
  return detail || data?.error || data?.message || fallback;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isAuthenticated: false,
  isLoading: true,

  login: async (email: string, password: string) => {
    try {
      const response = await api.post('/auth/login', { email, password });
      const { accessToken, refreshToken, user } = response.data;

      localStorage.setItem('accessToken', accessToken);
      localStorage.setItem('refreshToken', refreshToken);

      initializeSocket(accessToken);

      set({ user, isAuthenticated: true });
    } catch (error: any) {
      throw new Error(apiErrorMessage(error, 'Login failed'));
    }
  },

  register: async (email: string, password: string, name: string, university: string) => {
    try {
      await api.post('/auth/register', { email, password, name, university });
    } catch (error: any) {
      throw new Error(apiErrorMessage(error, 'Registration failed'));
    }
  },

  logout: async () => {
    try {
      await api.post('/auth/logout');
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      localStorage.removeItem('accessToken');
      localStorage.removeItem('refreshToken');
      disconnectSocket();
      set({ user: null, isAuthenticated: false });
    }
  },

  fetchCurrentUser: async () => {
    try {
      const token = localStorage.getItem('accessToken');
      if (!token) {
        set({ isLoading: false });
        return;
      }

      const response = await api.get('/auth/me');
      const { user } = response.data;

      initializeSocket(token);

      set({ user, isAuthenticated: true, isLoading: false });
    } catch (error) {
      localStorage.removeItem('accessToken');
      localStorage.removeItem('refreshToken');
      set({ user: null, isAuthenticated: false, isLoading: false });
    }
  },
}));
