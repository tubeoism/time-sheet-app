# Time Sheet App — Web

Frontend cho hệ thống chấm công & timesheet nội bộ. React 19 + TypeScript + Vite,
Tailwind CSS, React Router, TanStack Query.

Backend tương ứng nằm ở [`../../packages/worker`](../../packages/worker) (Cloudflare
Worker + D1). Xem README ở đó để biết cách chạy API.

## Chạy dev

Từ thư mục gốc repo (khuyến nghị, chạy cả web lẫn worker cùng lúc):

```bash
npm install
npm run dev
```

Hoặc chỉ chạy riêng phần web:

```bash
npm run dev --workspace=apps/web
```

Mặc định web chạy ở `http://localhost:5173`, gọi API tới
`http://localhost:8787/api` (worker chạy bằng `wrangler dev`). Đổi endpoint API
qua biến môi trường `VITE_API_URL` nếu cần (xem `src/lib/api.ts`).

## Build

```bash
npm run build --workspace=apps/web
```

## Cấu trúc thư mục

```
src/
  components/    -- UI components dùng lại được (attendance, timesheet, leave request, ui/ primitives)
  context/        -- AuthContext (trạng thái đăng nhập)
  hooks/          -- TanStack Query hooks gọi API
  lib/            -- axios client, cn() helper
  pages/          -- Login, Dashboard, Settings
```
