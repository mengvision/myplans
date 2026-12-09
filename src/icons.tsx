import type { ReactNode } from 'react'

type IconProps = { size?: number }

function Icon({ size = 18, children }: { size?: number; children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export function MenuIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M4 7h16" />
      <path d="M4 12h16" />
      <path d="M4 17h16" />
    </Icon>
  )
}

export function BoardIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <rect x="3.5" y="4" width="5" height="16" rx="1.5" />
      <rect x="9.5" y="4" width="5" height="10" rx="1.5" />
      <rect x="15.5" y="4" width="5" height="13" rx="1.5" />
    </Icon>
  )
}

export function TableIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <rect x="4" y="5" width="16" height="14" rx="1.5" />
      <path d="M4 10h16" />
      <path d="M4 15h16" />
      <path d="M10 5v14" />
    </Icon>
  )
}

export function DocIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M7 3.5h7l5 5V20.5H7z" />
      <path d="M14 3.5v5h5" />
    </Icon>
  )
}

export function PlusIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Icon>
  )
}

export function SearchIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4 4" />
    </Icon>
  )
}

export function ShareIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M14 5h5v5" />
      <path d="M19 5l-8 8" />
      <path d="M16 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1h5" />
    </Icon>
  )
}

export function BackIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M15 6l-6 6 6 6" />
      <path d="M9 12h10" />
    </Icon>
  )
}

export function DownloadIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M12 4v11" />
      <path d="M8 11l4 4 4-4" />
      <path d="M5 19h14" />
    </Icon>
  )
}

export function CloseIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </Icon>
  )
}

export function PencilIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M4 20h4L18.5 9.5a1.8 1.8 0 0 0 0-2.5L17 5.5a1.8 1.8 0 0 0-2.5 0L4 16v4z" />
      <path d="M13.5 7.5l3 3" />
    </Icon>
  )
}

export function TrashIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M5 7h14" />
      <path d="M9 7V5h6v2" />
      <path d="M8 7l.7 12h6.6L16 7" />
    </Icon>
  )
}

export function ChevronIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M6 9l6 6 6-6" />
    </Icon>
  )
}

export function ExpandIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M9 4H4v5" />
      <path d="M15 4h5v5" />
      <path d="M20 15v5h-5" />
      <path d="M4 15v5h5" />
    </Icon>
  )
}

export function CollapseIcon({ size }: IconProps) {
  return (
    <Icon size={size}>
      <path d="M9 4v5H4" />
      <path d="M15 4v5h5" />
      <path d="M15 20v-5h5" />
      <path d="M9 20v-5H4" />
    </Icon>
  )
}
