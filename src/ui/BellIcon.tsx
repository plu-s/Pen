/** Little hand-drawn bell used by the journal's reminder button. */
export function BellIcon() {
  return (
    <svg
      className="reminder-bell"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M8 2.2C5.9 2.2 4.4 3.8 4.4 5.9V8.4L3.2 10.5C2.9 11 3.2 11.7 3.9 11.7H12.1C12.8 11.7 13.1 11 12.8 10.5L11.6 8.4V5.9C11.6 3.8 10.1 2.2 8 2.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M6.4 12.6C6.7 13.3 7.3 13.7 8 13.7C8.7 13.7 9.3 13.3 9.6 12.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  )
}
