export interface User {
  id: number;
  email: string;
  role: 'admin' | 'manager' | 'employee' | 'hr';
  full_name: string;
}

export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}
