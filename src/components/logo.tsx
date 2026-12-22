/** The Plenum mark: an assembly seated around the orchestrator. The centre takes the text colour. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 22 100 59" className={className} aria-hidden="true">
      <circle cx="27" cy="70" r="8" fill="#4f46e5" />
      <circle cx="38.5" cy="50.08" r="8" fill="#4f46e5" />
      <circle cx="61.5" cy="50.08" r="8" fill="#4f46e5" />
      <circle cx="73" cy="70" r="8" fill="#4f46e5" />
      <circle cx="8" cy="70" r="7" fill="#0ea5e9" />
      <circle cx="16.02" cy="45.31" r="7" fill="#0ea5e9" />
      <circle cx="37.02" cy="30.06" r="7" fill="#0ea5e9" />
      <circle cx="62.98" cy="30.06" r="7" fill="#0ea5e9" />
      <circle cx="83.98" cy="45.31" r="7" fill="#0ea5e9" />
      <circle cx="92" cy="70" r="7" fill="#0ea5e9" />
      <circle cx="50" cy="70" r="10" fill="currentColor" />
    </svg>
  );
}
