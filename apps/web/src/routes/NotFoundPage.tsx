import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <div
      data-testid="not-found-page"
      className="flex min-h-screen bg-sky-25 flex-col items-center justify-center gap-6 px-6 text-center"
    >
      <h1 className="text-[22px] leading-8 font-semibold text-sky-900">这里没有图</h1>
      <Link to="/" data-tone="primary" className="sz-btn">
        回到图墙
      </Link>
    </div>
  );
}
