/** The MACROINTEL mark: the rings of the site icon, used wherever the brand signs the page. */
export default function Mark({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 40 40" fill="none" className={className}>
      <circle cx="20" cy="20" r="17.5" stroke="var(--dot)" strokeWidth="3" />
      <circle cx="20" cy="20" r="10.5" stroke="var(--next)" strokeWidth="2.4" />
      <circle cx="20" cy="20" r="4" fill="var(--dot)" />
    </svg>
  );
}
