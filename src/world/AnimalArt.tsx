import { memo, useId, type CSSProperties } from 'react'

const COW_BODY =
  'M23 47C21 34 30 24 47 23L76 22C92 22 102 30 103 42C104 54 96 63 81 64L44 65C32 65 25 58 23 47Z'

const COW_PATCH_A =
  'M40 25C48 19 60 21 62 30C64 39 53 44 44 41C35 38 33 31 40 25Z'

const COW_PATCH_B =
  'M75 39C83 34 95 37 95 46C95 55 84 59 77 54C70 49 69 43 75 39Z'

const COW_PATCH_C =
  'M51 43C58 39.5 66 42 67 48.5C68 55 59 59 52 55.5C47 53 46.5 46.5 51 43Z'

const COW_HEAD =
  'M91 35C94 27 102 24 109 28C116 32 118 43 113 51C108 59 98 58 94 51C91 46 90 40 91 35Z'

const COW_LEGS: { x: number; className: string }[] = [
  { x: 31, className: 'leg-1' },
  { x: 42, className: 'leg-2' },
  { x: 79, className: 'leg-3' },
  { x: 90, className: 'leg-4' },
]

const HORSE_BODY =
  'M22 46C20 34 30 27 46 26L76 25C92 25 102 32 103 43C104 54 96 61 82 62L44 64C31 64 24 57 22 46Z'

const HORSE_NECK_HEAD =
  'M90 38C91 28 96 19 103 13C108 9 115 10 117 16C119 22 115 26 112 28C109 30 107 33 107 37C107 42 104 46 99 46C94 46 90 43 90 38Z'

const HORSE_MANE =
  'M104 12C96 17 90 26 88.5 39C92.5 30 97.5 24 105 19Z'

const HORSE_PATCH_A =
  'M35 40C44 34 55 36 57 45C59 54 47 61 38 56C30 51 29 45 35 40Z'

const HORSE_PATCH_B =
  'M74 31C84 27 94 31 93 39C92 47 82 50 76 45C70 40 69 34 74 31Z'

const HORSE_LEGS: { x: number; className: string }[] = [
  { x: 31, className: 'leg-1' },
  { x: 42, className: 'leg-2' },
  { x: 79, className: 'leg-3' },
  { x: 90, className: 'leg-4' },
]

/** Each animal blinks and flicks its ears on its own slow, seeded rhythm. */
function blinkStyle(seed: number, offset: number): CSSProperties {
  return {
    animationDelay: `-${(((seed >> 3) + offset * 5) % 12) * 0.9 + 0.4}s`,
    animationDuration: `${7 + ((seed + offset) % 5)}s`,
  }
}

function earStyle(seed: number, offset: number): CSSProperties {
  return {
    animationDelay: `-${(((seed >> 5) + offset * 3) % 10) * 1.05}s`,
    animationDuration: `${8 + ((seed + offset) % 4)}s`,
  }
}

function Shadow({ id }: { id: string }) {
  return (
    <ellipse
      className="animal-shadow"
      cx="64"
      cy="80"
      rx="37"
      ry="7.5"
      fill={`url(#${id})`}
    />
  )
}

function ShadowDefs({ id }: { id: string }) {
  return (
    <radialGradient id={id}>
      <stop offset="0" stopColor="#344120" stopOpacity="0.3" />
      <stop offset="0.65" stopColor="#344120" stopOpacity="0.12" />
      <stop offset="1" stopColor="#344120" stopOpacity="0" />
    </radialGradient>
  )
}

function Eyes({ seed }: { seed: number }) {
  const openStyle = blinkStyle(seed, 0)
  return (
    <>
      <g className="animal-eye-open" style={openStyle}>
        <ellipse
          cx="104"
          cy="39"
          rx="1.7"
          ry="2"
          fill="var(--animal-line)"
        />
        <circle cx="104.6" cy="38.3" r="0.55" fill="#fff" opacity="0.85" />
      </g>
      <path
        className="animal-eye-closed"
        style={openStyle}
        d="M102.4 39.3C103.6 40.2 105 40.2 106 39.3"
        fill="none"
        stroke="var(--animal-line)"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </>
  )
}

function Dust() {
  return (
    <g className="animal-dust" aria-hidden="true">
      <circle cx="27" cy="79" r="2.2" fill="rgba(125, 102, 70, 0.3)" />
      <circle cx="21" cy="75" r="1.5" fill="rgba(125, 102, 70, 0.24)" />
      <circle cx="34" cy="81" r="1.7" fill="rgba(125, 102, 70, 0.2)" />
    </g>
  )
}

export const CowArt = memo(function CowArt({
  variant,
  seed,
}: {
  variant: number
  seed: number
}) {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const shadowId = `animal-shadow-${rawId}`
  const clipId = `animal-clip-${rawId}`
  const headClipId = `animal-head-clip-${rawId}`

  const hasHorns = (seed & 1) === 0
  const shortHorns = (seed & 2) !== 0
  const hasBell = seed % 4 === 1
  const hasBlaze = seed % 5 === 2
  const showPatchC = ((seed >> 2) & 1) === 1
  const patchX = (((seed >> 3) % 7) - 3) * 1.2
  const patchY = (((seed >> 6) % 5) - 2) * 0.7
  const patchRotate = (((seed >> 4) % 7) - 3) * 1.6

  return (
    <svg
      className="animal-art"
      viewBox="0 0 120 88"
      aria-hidden="true"
      focusable="false"
      data-variant={variant}
    >
      <defs>
        <ShadowDefs id={shadowId} />
        <clipPath id={clipId}>
          <path d={COW_BODY} />
        </clipPath>
        <clipPath id={headClipId}>
          <path d={COW_HEAD} />
        </clipPath>
      </defs>

      <Shadow id={shadowId} />
      <Dust />

      <g className="animal-tail">
        <path
          d="M25 31C16 34 11 42 13 51"
          fill="none"
          stroke="var(--animal-line)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path
          className="animal-tail-tuft"
          d="M13 50C9 55 10 61 15 62C19 63 21 59 19 55C18 52 15 51 13 50Z"
          fill="var(--animal-mane)"
          stroke="var(--animal-line)"
          strokeWidth="1.1"
        />
      </g>

      <g className="animal-legs">
        {COW_LEGS.map(({ x, className }) => (
          <g key={className} className={`animal-leg ${className}`}>
            <rect
              x={x - 3.6}
              y={54}
              width="7.2"
              height="21"
              rx="3.4"
              fill="var(--animal-body)"
              stroke="var(--animal-line)"
              strokeWidth="1.4"
            />
            <rect
              x={x - 3.8}
              y={70}
              width="7.6"
              height="6"
              rx="2.6"
              fill="var(--animal-hoof)"
            />
          </g>
        ))}
      </g>

      <g className="animal-body-group">
        <path
          d={COW_BODY}
          fill="var(--animal-body)"
          stroke="var(--animal-line)"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <g clipPath={`url(#${clipId})`}>
          <ellipse
            cx="62"
            cy="62"
            rx="36"
            ry="9"
            fill="rgba(60, 48, 30, 0.09)"
          />
          <ellipse
            cx="58"
            cy="28"
            rx="30"
            ry="9"
            fill="rgba(255, 250, 235, 0.22)"
          />
          <g
            transform={`translate(${patchX.toFixed(2)} ${patchY.toFixed(2)}) rotate(${patchRotate.toFixed(2)} 62 45)`}
          >
            <path d={COW_PATCH_A} fill="var(--animal-patch)" opacity="0.95" />
            <path d={COW_PATCH_B} fill="var(--animal-patch)" opacity="0.95" />
            {showPatchC && (
              <path d={COW_PATCH_C} fill="var(--animal-patch)" opacity="0.92" />
            )}
          </g>
          <g
            stroke="var(--animal-line)"
            strokeOpacity="0.14"
            strokeWidth="0.8"
            fill="none"
            strokeLinecap="round"
          >
            <path d="M34 34C43 30 52 29 60 30" />
            <path d="M58 27C68 25 78 26 85 30" />
            <path d="M31 47C39 51 48 52 55 51" />
            <path d="M68 57C74 58 80 58 85 56" />
          </g>
          <path
            d="M31 50C37 57 51 61 66 60"
            fill="none"
            stroke="var(--animal-line)"
            strokeWidth="1"
            opacity="0.18"
            strokeLinecap="round"
          />
        </g>
      </g>

      <g className="animal-head">
        <path
          d={COW_HEAD}
          fill="var(--animal-body)"
          stroke="var(--animal-line)"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        {hasBlaze && (
          <g className="animal-blaze" clipPath={`url(#${headClipId})`}>
            <path
              d="M101 25C104 23.5 107.5 24 110 26C109 29.5 107 32.5 104 34C102 31.5 101 28 101 25Z"
              fill="rgba(250, 244, 230, 0.75)"
              stroke="var(--animal-line)"
              strokeOpacity="0.2"
              strokeWidth="0.8"
            />
          </g>
        )}
        <g className="animal-ear" style={earStyle(seed, 0)}>
          <path
            d="M92 31C87 26 80 27 80 31C80 35 86 37 92 34Z"
            fill="var(--animal-body)"
            stroke="var(--animal-line)"
            strokeWidth="1.3"
          />
          <path
            d="M83 31C86 29 89 30 90 32"
            fill="none"
            stroke="var(--animal-ear-inner)"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </g>
        {hasHorns &&
          (shortHorns ? (
            <path
              className="animal-horn"
              d="M102.5 27C104.5 24.5 106.5 23.8 108.2 25"
              fill="none"
              stroke="var(--animal-horn)"
              strokeWidth="3"
              strokeLinecap="round"
            />
          ) : (
            <>
              <path
                className="animal-horn"
                d="M102 27C104 21 108 18 112 19C109 23 108 26 108 29"
                fill="none"
                stroke="var(--animal-horn)"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <path
                d="M106 28C108 25 110 24 112 25"
                fill="none"
                stroke="var(--animal-line)"
                strokeWidth="0.9"
                opacity="0.45"
                strokeLinecap="round"
              />
            </>
          ))}
        <g className="animal-muzzle">
          <ellipse
            cx="109"
            cy="50"
            rx="8.6"
            ry="6.6"
            fill="var(--animal-muzzle)"
            stroke="var(--animal-line)"
            strokeWidth="1.2"
          />
          <ellipse
            cx="107"
            cy="51"
            rx="1.1"
            ry="1.4"
            fill="var(--animal-line)"
            opacity="0.75"
          />
          <ellipse
            cx="112.2"
            cy="48.4"
            rx="1"
            ry="1.3"
            fill="var(--animal-line)"
            opacity="0.6"
          />
        </g>
        <Eyes seed={seed} />
        <g className="animal-anger-vein">
          <path
            d="M97.4 27.2C99.1 27.7 100.5 28.8 101.5 30.3"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.3"
            strokeLinecap="round"
            opacity="0.85"
          />
          <path
            d="M101.5 27C100.4 28.3 99.1 29.3 97.6 30"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.3"
            strokeLinecap="round"
            opacity="0.85"
          />
        </g>
        <g className="animal-brow">
          <path
            d="M99.8 34.4C102.2 35.5 105.1 36.7 108.2 38.3"
            fill="none"
            stroke="var(--animal-line)"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </g>
        <g className="animal-annoyed">
          <path
            d="M100.4 28.4C98.8 26.4 98.7 24.1 100.1 22.4"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.3"
            strokeLinecap="round"
            opacity="0.7"
          />
        </g>
        <g className="animal-angry-strong">
          <circle
            cx="104"
            cy="39"
            r="3.2"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.3"
            opacity="0.9"
          />
          <path
            d="M99.6 28.6C96.8 25.6 96.6 22.2 98.8 19.6"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.5"
            strokeLinecap="round"
            opacity="0.8"
          />
          <path
            d="M102.4 26.8C100.4 24.4 100.2 22 101.8 19.8"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.3"
            strokeLinecap="round"
            opacity="0.65"
          />
          <path
            d="M97.4 25.6C95.6 23.4 95.6 21.2 97 19.4"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.1"
            strokeLinecap="round"
            opacity="0.5"
          />
        </g>
        <path
          d="M107 32C109 31 111 31 113 32"
          fill="none"
          stroke="var(--animal-line)"
          strokeWidth="1.2"
          opacity="0.35"
          strokeLinecap="round"
        />
        <path
          d="M110 39C112 38.4 114 38.6 115 39.4"
          fill="none"
          stroke="var(--animal-line)"
          strokeWidth="1"
          opacity="0.25"
          strokeLinecap="round"
        />
        {hasBell && (
          <g className="animal-bell">
            <path
              d="M83.5 50C87 54 91.5 56.5 95.5 57"
              fill="none"
              stroke="#7a5433"
              strokeWidth="2"
              strokeLinecap="round"
              opacity="0.85"
            />
            <path
              d="M86.6 54.6L88.8 55L90.4 60.6L85 61Z"
              fill="#d9b35c"
              stroke="var(--animal-line)"
              strokeWidth="0.9"
              strokeLinejoin="round"
            />
            <path
              d="M86.3 57.2H89.5"
              stroke="#f1dd9b"
              strokeWidth="0.8"
              opacity="0.8"
            />
            <circle cx="87.7" cy="61.4" r="1.1" fill="#7a5a25" />
          </g>
        )}
        <g className="animal-grass">
          <path
            d="M105 57C105 53.5 106 51.5 107.5 50.5"
            stroke="#6f8b4c"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          <path
            d="M108.5 57.5C109.5 54 110.5 52.5 112 51.5"
            stroke="#6f8b4c"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          <path
            d="M112 57C113.5 54.5 114.5 54 116 54.5"
            stroke="#7d9a56"
            strokeWidth="1"
            strokeLinecap="round"
          />
        </g>
      </g>
    </svg>
  )
})

export const HorseArt = memo(function HorseArt({
  variant,
  seed,
}: {
  variant: number
  seed: number
}) {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const shadowId = `animal-shadow-${rawId}`
  const clipId = `animal-clip-${rawId}`
  const headClipId = `animal-head-clip-${rawId}`

  const isPinto = variant === 4
  const hasBlaze = (seed & 1) === 0
  const hasSocks = seed % 3 === 0 && variant !== 1
  const openEyeStyle = blinkStyle(seed, 1)

  return (
    <svg
      className="animal-art"
      viewBox="0 0 120 88"
      aria-hidden="true"
      focusable="false"
      data-variant={variant}
    >
      <defs>
        <ShadowDefs id={shadowId} />
        <clipPath id={clipId}>
          <path d={HORSE_BODY} />
        </clipPath>
        <clipPath id={headClipId}>
          <path d={HORSE_NECK_HEAD} />
        </clipPath>
      </defs>

      <Shadow id={shadowId} />
      <Dust />

      {/* long flowing tail */}
      <g className="animal-tail">
        <path
          d="M23 33C13 37 7 48 9 63C11 68 15 67 16 62C15 51 18 42 26 36Z"
          fill="var(--animal-mane)"
          stroke="var(--animal-line)"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M22 34C16 40 13 50 14 60"
          fill="none"
          stroke="var(--animal-line)"
          strokeWidth="0.9"
          opacity="0.3"
          strokeLinecap="round"
        />
      </g>

      <g className="animal-legs">
        {HORSE_LEGS.map(({ x, className }) => (
          <g key={className} className={`animal-leg ${className}`}>
            <rect
              x={x - 2.9}
              y={50}
              width="5.8"
              height="29"
              rx="2.9"
              fill="var(--animal-body)"
              stroke="var(--animal-line)"
              strokeWidth="1.3"
            />
            {hasSocks && (className === 'leg-2' || className === 'leg-4') && (
              <rect
                className="animal-sock"
                x={x - 2.9}
                y={64}
                width="5.8"
                height="12"
                rx="2.9"
                fill="#f4ebd8"
                stroke="var(--animal-line)"
                strokeWidth="1.1"
              />
            )}
            <rect
              x={x - 3.4}
              y={76}
              width="6.8"
              height="6.5"
              rx="2.4"
              fill="var(--animal-hoof)"
            />
          </g>
        ))}
      </g>

      <g className="animal-body-group">
        <path
          d={HORSE_BODY}
          fill="var(--animal-body)"
          stroke="var(--animal-line)"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <g clipPath={`url(#${clipId})`}>
          <ellipse
            cx="62"
            cy="60"
            rx="36"
            ry="8"
            fill="rgba(60, 48, 30, 0.09)"
          />
          <ellipse
            cx="58"
            cy="30"
            rx="30"
            ry="7"
            fill="rgba(255, 250, 235, 0.2)"
          />
        {isPinto && (
          <g className="animal-patches" fill="var(--animal-patch)" opacity="0.92">
            <path d={HORSE_PATCH_A} />
            <path d={HORSE_PATCH_B} />
          </g>
        )}
          <g
            stroke="var(--animal-line)"
            strokeOpacity="0.13"
            strokeWidth="0.8"
            fill="none"
            strokeLinecap="round"
          >
            <path d="M32 36C42 32 52 31 60 32" />
            <path d="M60 29C70 27 80 28 87 32" />
            <path d="M30 48C38 52 48 53 55 52" />
            <path d="M66 56C73 57 80 57 86 55" />
          </g>
        </g>
      </g>

      {/* neck, head, mane, ears */}
      <g className="animal-head">
        <path
          d={HORSE_NECK_HEAD}
          fill="var(--animal-body)"
          stroke="var(--animal-line)"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M94 36C94 27 98 20 104 15L98 12C90 19 87 28 88 39Z"
          fill="var(--animal-mane)"
          opacity="0.9"
        />
        <path
          d={HORSE_MANE}
          fill="var(--animal-mane)"
          stroke="var(--animal-line)"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
        <g
          stroke="var(--animal-line)"
          strokeOpacity="0.18"
          strokeWidth="0.9"
          fill="none"
          strokeLinecap="round"
        >
          <path d="M101 16C96 22 92.5 29 91 37" />
          <path d="M106 14C100 21 96 28 94.5 35" />
        </g>
        <path
          d="M104.5 12C101 15 99.6 19 100.2 23C102.3 19.5 104 16.5 106.8 14.4Z"
          fill="var(--animal-mane)"
          opacity="0.95"
        />
        {hasBlaze && (
          <g className="animal-blaze" clipPath={`url(#${headClipId})`}>
            <path
              d="M106.8 15.5C107.7 19.5 108.7 23.5 110 27.5"
              fill="none"
              stroke="#f6eedc"
              strokeWidth="2.4"
              strokeLinecap="round"
              opacity="0.9"
            />
            <ellipse
              cx="106.6"
              cy="14.6"
              rx="1.8"
              ry="1.3"
              fill="#f6eedc"
              opacity="0.8"
            />
          </g>
        )}
        <g className="animal-ear animal-ear-a" style={earStyle(seed, 0)}>
          <path
            d="M103 13C102 8 104 5 108 4C108.5 8 107.5 11 106 14Z"
            fill="var(--animal-body)"
            stroke="var(--animal-line)"
            strokeWidth="1.2"
          />
          <path
            d="M105 12.5C106.5 9.5 109 8.5 111 9.5"
            fill="none"
            stroke="var(--animal-line)"
            strokeWidth="0.9"
            opacity="0.4"
            strokeLinecap="round"
          />
        </g>
        <g className="animal-ear animal-ear-b" style={earStyle(seed, 1)}>
          <path
            d="M98 11.5C96.5 7 98 3.5 101.5 3C102.5 6.5 101.5 9.5 100.5 12Z"
            fill="var(--animal-body)"
            stroke="var(--animal-line)"
            strokeWidth="1.2"
          />
        </g>
        <g className="animal-muzzle">
          <ellipse
            cx="113"
            cy="30"
            rx="5.4"
            ry="4.2"
            fill="var(--animal-muzzle)"
            stroke="var(--animal-line)"
            strokeWidth="1.1"
          />
          <ellipse
            cx="113"
            cy="30"
            rx="1.1"
            ry="1.3"
            fill="var(--animal-line)"
            opacity="0.7"
          />
        </g>
        <g className="animal-eye-open" style={openEyeStyle}>
          <ellipse
            cx="104.6"
            cy="24"
            rx="1.5"
            ry="1.8"
            fill="var(--animal-line)"
          />
          <circle cx="105.1" cy="23.4" r="0.5" fill="#fff" opacity="0.85" />
        </g>
        <path
          className="animal-eye-closed"
          style={openEyeStyle}
          d="M103 24.5C104.2 25.3 105.6 25.3 106.6 24.5"
          fill="none"
          stroke="var(--animal-line)"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        <g className="animal-anger-vein">
          <path
            d="M98.4 13.2C100.1 13.7 101.4 14.8 102.4 16.3"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.2"
            strokeLinecap="round"
            opacity="0.85"
          />
          <path
            d="M102.4 13C101.3 14.3 100 15.3 98.5 16"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.2"
            strokeLinecap="round"
            opacity="0.85"
          />
        </g>
        <g className="animal-brow">
          <path
            d="M100.2 19.4C102.3 20.1 105.3 21.5 108.4 23.4"
            fill="none"
            stroke="var(--animal-line)"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </g>
        <g className="animal-annoyed">
          <path
            d="M100 16.4C98.4 14.6 98.3 12.5 99.7 10.9"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.3"
            strokeLinecap="round"
            opacity="0.7"
          />
        </g>
        <g className="animal-angry-strong">
          <circle
            cx="104.6"
            cy="24"
            r="3"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.3"
            opacity="0.9"
          />
          <path
            d="M99.2 16.8C96.6 14.2 96.6 11.2 98.8 8.8"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.5"
            strokeLinecap="round"
            opacity="0.8"
          />
          <path
            d="M101.8 15.2C99.8 13.2 99.8 11 101.4 9"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.3"
            strokeLinecap="round"
            opacity="0.65"
          />
          <path
            d="M96.8 13.6C95 11.4 95 9.2 96.4 7.4"
            fill="none"
            stroke="#c4532f"
            strokeWidth="1.1"
            strokeLinecap="round"
            opacity="0.5"
          />
        </g>
        <path
          d="M109 20C110.2 19.4 111.4 19.4 112.4 20"
          fill="none"
          stroke="var(--animal-line)"
          strokeWidth="1"
          opacity="0.3"
          strokeLinecap="round"
        />
        <g className="animal-grass">
          <path
            d="M109.5 35C109.5 32 110.5 30 112 29"
            stroke="#6f8b4c"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          <path
            d="M112.5 35.5C113.5 32.5 114.5 31 116 30.5"
            stroke="#6f8b4c"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          <path
            d="M115.5 35C116.5 33 117.5 32.5 118.5 33"
            stroke="#7d9a56"
            strokeWidth="1"
            strokeLinecap="round"
          />
        </g>
      </g>
    </svg>
  )
})
