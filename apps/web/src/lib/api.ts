
import axios from 'axios';

// Development URL (default) or Production URL from Env
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8787/api';

export const api = axios.create({
  baseURL: API_URL,
  withCredentials: true, // Important for HttpOnly cookies
  headers: {
    'Content-Type': 'application/json',
  },
});

// Interceptor to handle 401s (optional)
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Handle unauthorized (redirect to login handled by context usually)
    }
    return Promise.reject(error);
  }
);
