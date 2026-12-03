/** The Shizuku drop: marks a picture or collection that is on public display. */
export function Drop({ size = 8 }: { readonly size?: number }) {
  return (
    <svg
      width={size}
      height={size * 1.25}
      viewBox="0 0 8 10"
      aria-hidden="true"
      className="sz-drop"
    >
      <path
        d="M4 0C4 0 8 4 8 6.4A3.8 3.8 0 0 1 4 10 3.8 3.8 0 0 1 0 6.4C0 4 4 0 4 0Z"
        fill="currentColor"
      />
    </svg>
  );
}
