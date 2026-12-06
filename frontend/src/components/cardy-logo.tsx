export function CardyLogo({ className }: { className?: string }) {
  return <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 7V4.5" />
    <circle cx="12" cy="3" r="1.6" fill="currentColor" stroke="none" />
    <rect x="2" y="7" width="20" height="14" rx="3" />
    <path d="M2 11.5h20" />
    <path d="M8.5 15.4v1.2M15.5 15.4v1.2" />
  </svg>
}
