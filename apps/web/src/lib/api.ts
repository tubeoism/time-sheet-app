
import axios from 'axios';

// VITE_API_URL wins when set. Otherwise production builds call the API on the
// same origin (the Worker is routed at <host>/api/*, so the SameSite=Lax session
// cookie is first-party); dev talks to `wrangler dev` on :8787.
const API_URL =
  import.meta.env.VITE_API_URL || (import.meta.env.PROD ? '/api' : 'http://localhost:8787/api');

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
