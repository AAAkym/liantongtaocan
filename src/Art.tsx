export function Avatar({ index }: { index: number }) {
  const k = index % 5;
  const tone = ["#dae9ff", "#ffe3dd", "#e1f1e9", "#ffebcb", "#ede4ff"][k];
  const hair = ["#323c50", "#6e422d", "#858696", "#6a5450", "#513538"][k];
  return (
    <svg
      width="36"
      height="36"
      viewBox="0 0 40 40"
      className="avatar"
      aria-hidden
    >
      <rect width="40" height="40" rx="20" fill={tone} />
      <path
        fill={["#668edf", "#ed7365", "#55aa97", "#d68a43", "#9271d8"][k]}
        d="M5 43q1-14 15-14t15 14"
      />
      {(k === 1 || k === 3) && (
        <path d="M8 28Q4 6 20 6q16 0 12 23Q20 36 8 28" fill={hair} />
      )}
      <ellipse cx="20" cy="20" rx="10" ry="12" fill="#ffce9e" />
      <path
        fill={hair}
        d={
          k === 1 || k === 3
            ? "M9 21Q6 6 20 6q14 1 11 15-7-2-11-10-2 6-11 10"
            : "M9 20Q4 3 19 7q14-4 12 13l-5-6q-7 5-14 3z"
        }
      />
      <circle cx="16" cy="21" r="1.1" fill="#473a44" />
      <circle cx="24" cy="21" r="1.1" fill="#473a44" />
      {k === 2 && (
        <path
          d="M11 20h8q0 7-7 3zm18 0h-8q0 7 7 3z"
          stroke="#4e5c65"
          fill="none"
        />
      )}
      <path
        d="M18 26q2 2 4 0"
        fill="none"
        stroke="#b7554a"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Bot() {
  return (
    <svg
      className="bot"
      width="52"
      height="52"
      viewBox="0 0 100 100"
      aria-hidden
    >
      <defs>
        <linearGradient id="face" x1=".24" x2=".74" y1="0" y2="1">
          <stop stopColor="#38405d" />
          <stop offset=".52" stopColor="#1b2039" />
          <stop offset="1" stopColor="#323a54" />
        </linearGradient>
        <linearGradient id="shell" x1=".3" y1=".1" x2=".7" y2="1">
          <stop stopColor="#fff" />
          <stop offset=".66" stopColor="#fff7f6" />
          <stop offset="1" stopColor="#f5b6b6" />
        </linearGradient>
        <linearGradient id="red" x1=".2" y1="0" x2=".78" y2=".9">
          <stop stopColor="#ff9180" />
          <stop offset=".6" stopColor="#ff3a31" />
          <stop offset="1" stopColor="#d9202e" />
        </linearGradient>
      </defs>
      <g transform="rotate(-7 50 50)">
        <path d="M49 36V11" stroke="#e32f37" strokeWidth="4" />
        <circle cx="49" cy="11" r="7" fill="url(#red)" />
        <rect x="3" y="42" width="94" height="32" rx="14" fill="url(#red)" />
        <rect
          x="12"
          y="22"
          width="76"
          height="66"
          rx="30"
          stroke="#ffc3be"
          strokeWidth="1.7"
          fill="url(#shell)"
        />
        <rect
          x="19"
          y="34"
          width="62"
          height="44"
          rx="20"
          stroke="white"
          strokeWidth="2"
          fill="url(#face)"
        />
        <path
          d="M26 49q3-10 16-10"
          stroke="#697994"
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <g fill="none" strokeLinecap="round">
          <path d="M37 53v8m26-8v8" stroke="#fff" strokeWidth="6.5" />
          <path d="M45 63q5 6 10 0" stroke="#ff9488" strokeWidth="3" />
        </g>
        <path d="m74 12 3-8 3 8 8 3-8 3-3 8-3-8-8-3" fill="#ffad52" />
      </g>
    </svg>
  );
}

export function Folder() {
  return (
    <svg
      width="80"
      height="62"
      className="folder"
      viewBox="0 0 100 78"
      aria-hidden
    >
      <defs>
        <linearGradient id="f1" x1=".4" y1="0" x2=".6" y2="1">
          <stop stopColor="#ff8165" />
          <stop offset="1" stopColor="#f53038" />
        </linearGradient>
        <linearGradient id="f2" x1="0" x2="1" y1="0" y2=".9">
          <stop stopColor="#ffb99f" />
          <stop offset=".8" stopColor="#ff5245" />
        </linearGradient>
      </defs>
      <g transform="rotate(-7 50 36)">
        <path
          d="M9 18q0-8 8-8h19l9 9h36q8 0 8 8v34q0 9-9 9H18q-9 0-9-9z"
          fill="url(#f1)"
        />
        <rect
          x="30"
          y="8"
          width="47"
          height="50"
          rx="5"
          fill="#ffded0"
          transform="rotate(18 53 34)"
        />
        <rect
          x="23"
          y="7"
          width="46"
          height="54"
          rx="5"
          fill="#fff"
          stroke="#ffe0d8"
          transform="rotate(4 46 34)"
        />
        <path
          d="M31 17h14m-14 7h23"
          stroke="#ffb1a0"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M13 35q0-5 7-5h66q8 0 6 9l-5 24q-1 7-9 7H18q-7 0-7-7z"
          fill="url(#f2)"
          stroke="#ffb4a7"
        />
        <path
          d="M51 58V41m-7 7 7-7 7 7"
          stroke="white"
          strokeWidth="4.5"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
