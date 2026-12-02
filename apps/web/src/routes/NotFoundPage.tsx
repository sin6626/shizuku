import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <div
      data-testid="not-found-page"
      className="flex min-h-screen w-full flex-col items-center justify-center bg-[#FFFFFF] px-6 text-center text-[#181818]"
    >
      <p className="tabular-nums text-[14px] font-medium text-[#6A6A6A]">404</p>
      <h1 className="mt-2 text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
        页面不存在
      </h1>
      <Link
        to="/"
        className="mt-6 inline-flex h-10 items-center justify-center rounded-[8px] bg-[#1D4ED8] px-5 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#1E40AF]"
      >
        返回公开图墙
      </Link>
    </div>
  );
}
