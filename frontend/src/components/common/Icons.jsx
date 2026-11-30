/**
 * Crisp inline SVG icons (Lucide-style stroke vectors).
 * Avoids OS-dependent emoji rendering and character-encoding corruption.
 */

function Svg({ children, size = 16, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`icon-svg ${className}`.trim()}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function BrandLogoIcon({ size = 20 }) {
  return (
    <Svg size={size}>
      <path d="M8 7h12" />
      <path d="m17 4 3 3-3 3" />
      <path d="M16 17H4" />
      <path d="m7 14-3 3 3 3" />
    </Svg>
  );
}

export function DashboardIcon({ size = 16 }) {
  return (
    <Svg size={size}>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </Svg>
  );
}

export function ApiLayersIcon({ size = 16 }) {
  return (
    <Svg size={size}>
      <path d="m12 2 9 4.5-9 4.5-9-4.5Z" />
      <path d="m3 12 9 4.5 9-4.5" />
      <path d="m3 17.5 9 4.5 9-4.5" />
    </Svg>
  );
}

export function SparklesIcon({ size = 16 }) {
  return (
    <Svg size={size}>
      <path d="M12 3v3" />
      <path d="M12 18v3" />
      <path d="m4.9 4.9 2.1 2.1" />
      <path d="m17 17 2.1 2.1" />
      <path d="M3 12h3" />
      <path d="M18 12h3" />
      <path d="m4.9 19.1 2.1-2.1" />
      <path d="m17 7 2.1-2.1" />
      <circle cx="12" cy="12" r="3" />
    </Svg>
  );
}

export function RulesShieldIcon({ size = 16 }) {
  return (
    <Svg size={size}>
      <path d="M12 2 4 5v6.1c0 5 3.4 9.6 8 10.9 4.6-1.3 8-5.9 8-10.9V5Z" />
      <path d="m9 12 2 2 4-4" />
    </Svg>
  );
}

export function FlaskIcon({ size = 16 }) {
  return (
    <Svg size={size}>
      <path d="M9 3h6" />
      <path d="M10 3v6l-5 8.5A2 2 0 0 0 6.7 20h10.6a2 2 0 0 0 1.7-2.5L14 9V3" />
      <path d="M7.5 15h9" />
    </Svg>
  );
}

export function RefreshIcon({ size = 15, spinning = false }) {
  return (
    <Svg size={size} className={spinning ? 'icon-spin' : ''}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </Svg>
  );
}

export function CheckCircleIcon({ size = 16 }) {
  return (
    <Svg size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="m9 12 2 2 4-4" />
    </Svg>
  );
}

export function AlertTriangleIcon({ size = 16 }) {
  return (
    <Svg size={size}>
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </Svg>
  );
}

export function XCircleIcon({ size = 16 }) {
  return (
    <Svg size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="m15 9-6 6" />
      <path d="m9 9 6 6" />
    </Svg>
  );
}

export function ArrowRightIcon({ size = 14 }) {
  return (
    <Svg size={size}>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </Svg>
  );
}

export function ArrowLeftIcon({ size = 14 }) {
  return (
    <Svg size={size}>
      <path d="M19 12H5" />
      <path d="m11 18-6-6 6-6" />
    </Svg>
  );
}

export function PlusIcon({ size = 14 }) {
  return (
    <Svg size={size}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Svg>
  );
}

export function PlayIcon({ size = 14 }) {
  return (
    <Svg size={size}>
      <polygon points="6 4 20 12 6 20 6 4" />
    </Svg>
  );
}

export function CheckIcon({ size = 14 }) {
  return (
    <Svg size={size}>
      <path d="M20 6 9 17l-5-5" />
    </Svg>
  );
}

export function CloseIcon({ size = 14 }) {
  return (
    <Svg size={size}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Svg>
  );
}

export function CopyIcon({ size = 14 }) {
  return (
    <Svg size={size}>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </Svg>
  );
}

export function SearchIcon({ size = 14 }) {
  return (
    <Svg size={size}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </Svg>
  );
}

export function BoxEmptyIcon({ size = 32 }) {
  return (
    <Svg size={size}>
      <path d="M12 2 3 7v10l9 5 9-5V7Z" />
      <path d="M3 7l9 5 9-5" />
      <path d="M12 22V12" />
    </Svg>
  );
}
