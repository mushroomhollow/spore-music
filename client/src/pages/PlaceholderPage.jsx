export default function PlaceholderPage({ title }) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-accent1/40">
      <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" className="mb-4 opacity-40">
        <rect x="2" y="2" width="20" height="20" rx="2" />
        <line x1="2" y1="10" x2="22" y2="10" />
        <line x1="10" y1="2" x2="10" y2="22" />
      </svg>
      <p className="text-lg font-semibold mb-1">{title}</p>
      <p className="text-sm">Coming soon</p>
    </div>
  );
}
