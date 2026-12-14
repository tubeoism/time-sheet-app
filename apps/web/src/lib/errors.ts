import axios from 'axios';
import type { ApiErrorResponse } from '@time-sheet/shared';
import { tr } from './i18n';

// Error codes with one meaning get a short Vietnamese message. Others fall
// back to the server's own words (English), which name the field at fault.
const BY_CODE: Record<string, [string, string]> = {
  invalid_code: ['Mã sai hoặc đã hết hạn. Hãy lấy mã mới.', 'The code is wrong or has expired. Request a new one.'],
  too_many_requests: ['Anh/chị đã lấy mã quá nhiều lần. Vui lòng đợi vài phút rồi thử lại.', 'Too many codes requested. Please wait a few minutes and try again.'],
  reauth_required: ['Vui lòng xác nhận bằng mã mới để tiếp tục.', 'Please confirm with a new code to continue.'],
  totp_reauth_required: ['Thay đổi cài đặt cần mã từ app xác thực.', 'Please confirm with your authenticator app to change settings.'],
  unauthorized: ['Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.', 'Your session has ended. Please sign in again.'],
  day_locked: ['Ngày này đã khoá.', 'This day is locked.'],
  no_check_in: ['Chưa vào ca nên không thể ra ca.', 'Cannot check out without checking in.'],
  no_working_days: ['Những ngày đã chọn không có ngày làm việc nào.', 'The selected dates contain no working day.'],
  insufficient_balance: ['Không đủ ngày phép năm.', 'Not enough annual leave.'],
  email_taken: ['Email này đã được dùng.', 'This email is already used.'],
  totp_not_enabled: ['Chưa bật app xác thực.', 'The authenticator app is not set up.'],
  no_pending_enrollment: ['Hãy bắt đầu lại bước cài app xác thực.', 'Start the authenticator setup again.'],
};

const BY_MESSAGE: Record<string, [string, string]> = {
  'Request was changed by someone else': ['Đơn vừa được người khác cập nhật. Hãy tải lại trang.', 'Request was changed by someone else. Reload the page.'],
  'Forbidden': ['Anh/chị không có quyền làm việc này.', 'You are not allowed to do this.'],
  'You cannot deactivate yourself': ['Không thể tự khoá tài khoản của mình.', 'You cannot deactivate yourself.'],
  'You cannot change your own role': ['Không thể tự đổi vai trò của mình.', 'You cannot change your own role.'],
  'You cannot cancel this request': ['Anh/chị không thể huỷ đơn này.', 'You cannot cancel this request.'],
  'You cannot adjust your own balance': ['Không thể tự chỉnh số ngày phép của mình.', 'You cannot adjust your own balance.'],
  'Only the direct manager can acknowledge this request': ['Chỉ quản lý trực tiếp mới xác nhận được đơn này.', 'Only the direct manager can acknowledge this request.'],
  'Only a Director can decide this request': ['Chỉ Giám đốc mới duyệt được đơn này.', 'Only a Director can decide this request.'],
  'Only admin can change roles': ['Chỉ Quản trị mới đổi được vai trò.', 'Only admin can change roles.'],
  'Only admin can give a role other than employee': ['Chỉ Quản trị mới gán được vai trò khác Nhân viên.', 'Only admin can give a role other than employee.'],
  'note: a reason is required': ['Vui lòng ghi lý do.', 'Please give a reason.'],
  'Employee code already used': ['Mã nhân viên đã được dùng.', 'Employee code already used.'],
};

export function errorCode(err: unknown): string | undefined {
  return axios.isAxiosError<ApiErrorResponse>(err) ? err.response?.data?.code : undefined;
}

export function getErrorMessage(err: unknown, fallback = tr('Có lỗi xảy ra. Vui lòng thử lại.', 'Something went wrong')): string {
  if (!axios.isAxiosError<ApiErrorResponse>(err)) return fallback;
  const data = err.response?.data;
  if (!data) return err.response ? fallback : tr('Không kết nối được máy chủ.', 'Cannot reach the server.');
  const known = (data.code && BY_CODE[data.code]) || (data.error && BY_MESSAGE[data.error]);
  if (known) return tr(known[0], known[1]);
  return data.error ?? fallback;
}
