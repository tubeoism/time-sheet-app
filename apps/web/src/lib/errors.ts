import axios from 'axios';
import type { ApiErrorResponse } from '@time-sheet/shared';

export function getErrorMessage(err: unknown, fallback = 'Something went wrong'): string {
  if (axios.isAxiosError<ApiErrorResponse>(err)) {
    return err.response?.data?.error ?? fallback;
  }
  return fallback;
}
