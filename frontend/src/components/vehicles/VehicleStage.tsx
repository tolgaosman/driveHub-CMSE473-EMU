'use client';

import React, { useId, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Eye, EyeOff, ScanLine, ShieldCheck } from 'lucide-react';
import { DamageDetection, MANDATORY_ANGLES, PhotoAngle } from '@shared/contracts';

interface VehicleStageProps {
  make: string;
  model: string;
  year: number;
  bodyType?: string;
  accentColor?: string;
  damages?: DamageDetection[];
  scanning?: boolean;
  plateBlur?: boolean;
  modelVersion?: string;
  compact?: boolean;
  /** Stretch to the height of a flex column instead of using a fixed stage height. */
  fill?: boolean;
  activeDamageId?: string | null;
  onSelectDamage?: (id: string) => void;
}

const ANGLE_META: Record<PhotoAngle, { cam: string; deg: number; label: string }> = {
  front: { cam: 'CAM 01', deg: 0, label: '0° FRONT ELEVATION' },
  'front-right': { cam: 'CAM 02', deg: 45, label: '45° FRONT-RIGHT 3/4' },
  right: { cam: 'CAM 03', deg: 90, label: '90° RIGHT PROFILE' },
  'rear-right': { cam: 'CAM 04', deg: 135, label: '135° REAR-RIGHT 3/4' },
  rear: { cam: 'CAM 05', deg: 180, label: '180° REAR ELEVATION' },
  'rear-left': { cam: 'CAM 06', deg: 225, label: '225° REAR-LEFT 3/4' },
  left: { cam: 'CAM 07', deg: 270, label: '270° LEFT PROFILE' },
  'front-left': { cam: 'CAM 08', deg: 315, label: '315° FRONT-LEFT 3/4' },
};

const AlloyWheel: React.FC<{ cx: number; cy: number; rx?: number; ry?: number; uid: string }> = ({
  cx,
  cy,
  rx = 35,
  ry = 35,
  uid,
}) => {
  const scaleX = rx / ry;
  const r = ry;
  const rimR = r * 0.68;
  const hubR = r * 0.2;
  const rotorR = r * 0.48;
  const angles = [0, 72, 144, 216, 288];

  return (
    <g transform={`translate(${cx}, ${cy}) scale(${scaleX}, 1) translate(${-cx}, ${-cy})`}>
      <circle cx={cx} cy={cy - 1} r={r + 5} fill="#0c0c0b" />
      <circle cx={cx} cy={cy} r={r} fill="#181817" stroke="#2f2f2c" strokeWidth="2" />
      <circle cx={cx} cy={cy} r={r - 4} fill="none" stroke="#242422" strokeWidth="1.2" />
      <circle cx={cx} cy={cy} r={rimR} fill={`url(#wheelBarrel-${uid})`} stroke="#a3a098" strokeWidth="1.8" />
      <circle cx={cx} cy={cy} r={rotorR} fill="#2d2d2b" stroke="#52504a" strokeWidth="1" />
      <path
        d={`M ${cx - rotorR * 0.88} ${cy - 7} Q ${cx - rotorR * 1.02} ${cy} ${cx - rotorR * 0.88} ${cy + 8} L ${cx - rotorR * 0.56} ${cy + 6} Q ${cx - rotorR * 0.64} ${cy} ${cx - rotorR * 0.56} ${cy - 5} Z`}
        fill="#0ea5e9"
        opacity="0.92"
      />
      {angles.map((deg) => {
        const radA = ((deg - 9) * Math.PI) / 180;
        const radB = ((deg + 9) * Math.PI) / 180;
        const radMid = (deg * Math.PI) / 180;
        return (
          <g key={deg}>
            <line
              x1={cx + Math.cos(radMid) * hubR}
              y1={cy + Math.sin(radMid) * hubR}
              x2={cx + Math.cos(radA) * (rimR - 1.5)}
              y2={cy + Math.sin(radA) * (rimR - 1.5)}
              stroke="#d6d3cb"
              strokeWidth="2.1"
              strokeLinecap="round"
            />
            <line
              x1={cx + Math.cos(radMid) * hubR}
              y1={cy + Math.sin(radMid) * hubR}
              x2={cx + Math.cos(radB) * (rimR - 1.5)}
              y2={cy + Math.sin(radB) * (rimR - 1.5)}
              stroke="#b8b5ad"
              strokeWidth="2.1"
              strokeLinecap="round"
            />
          </g>
        );
      })}
      <circle cx={cx} cy={cy} r={hubR} fill="#252523" stroke="#d6d3cb" strokeWidth="1.5" />
      <circle cx={cx} cy={cy} r={2.6} fill="#38bdf8" />
    </g>
  );
};

export const VehicleStage: React.FC<VehicleStageProps> = ({
  make,
  model,
  year,
  bodyType = 'Saloon',
  accentColor = '#3a4654',
  damages = [],
  scanning = false,
  plateBlur = true,
  modelVersion = 'yolov8s-drivehub-v1.4',
  compact = false,
  fill = false,
  activeDamageId = null,
  onSelectDamage,
}) => {
  const uid = useId().replace(/:/g, '');
  const [showBoxes, setShowBoxes] = useState(true);
  const [selectedAngle, setSelectedAngle] = useState<PhotoAngle>('right');

  const isSuv = bodyType.toLowerCase().includes('suv') || bodyType.toLowerCase().includes('cross');
  const isHatch = bodyType.toLowerCase().includes('hatch');

  const isFront = selectedAngle === 'front';
  const isRear = selectedAngle === 'rear';
  const isFrontQuarter = selectedAngle === 'front-right' || selectedAngle === 'front-left';
  const isRearQuarter = selectedAngle === 'rear-right' || selectedAngle === 'rear-left';
  const isMirrored =
    selectedAngle === 'left' || selectedAngle === 'front-left' || selectedAngle === 'rear-left';

  const confirmedDamages = damages.filter((d) => d.confirmedByInspector !== false);

  // Filter damages realistically to the active angle (so each angle shows its own findings)
  const angleDamages = confirmedDamages.filter((d) => {
    if (d.angle === selectedAngle) return true;
    // Also surface rear bumper damage on rear-right/rear-left 3/4 views, and side door dent on front-right 3/4
    if (selectedAngle === 'rear-right' && d.angle === 'rear') return true;
    if (selectedAngle === 'rear-left' && d.angle === 'rear') return true;
    if (selectedAngle === 'front-right' && d.angle === 'right') return true;
    return false;
  });

  const meta = ANGLE_META[selectedAngle];
  const camRad = ((meta.deg - 90) * Math.PI) / 180;
  const camDotX = 18 + Math.cos(camRad) * 13;
  const camDotY = 18 + Math.sin(camRad) * 13;

  return (
    <div
      className={`relative flex flex-col overflow-hidden rounded-[var(--r-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-primary)] ${
        fill ? 'lg:min-h-0 lg:flex-1' : 'shrink-0'
      }`}
    >
      {/* Inspection-sheet dot grid */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.065) 1px, transparent 1px)',
          backgroundSize: '16px 16px',
        }}
      />

      {/* Top HUD bar */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs">
        <div className="flex items-center gap-3 text-[var(--ink-secondary)]">
          <span className="inline-flex items-center gap-1.5 font-mono-num text-[11px]">
            <ScanLine className="h-3.5 w-3.5 text-[var(--brand)]" />
            {modelVersion}
          </span>
          {plateBlur && (
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--success)]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Plate blur on
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowBoxes((v) => !v)}
          aria-pressed={showBoxes}
          className="inline-flex h-7 items-center gap-1.5 rounded-[var(--r-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--bg-hover)]"
        >
          {showBoxes ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          {showBoxes ? 'Damage boxes on' : 'Damage boxes off'}
        </button>
      </div>

      {/* Main SVG Automotive Stage */}
      <div
        className={`relative w-full select-none overflow-hidden [container-type:size] ${
          compact ? 'h-[clamp(8rem,20vh,12rem)]' : 'h-[clamp(11rem,36vh,20rem)]'
        } ${fill ? 'lg:h-auto lg:min-h-[9rem] lg:flex-1' : ''}`}
      >
        {/* Full-height sweeping YOLOv8 laser scan beam */}
        {scanning && (
          <div className="animate-scan-beam pointer-events-none absolute inset-x-0 z-20 flex flex-col">
            <div className="h-14 w-full bg-gradient-to-b from-transparent via-[var(--brand)]/10 to-[var(--brand)]/25" />
            <div className="h-[2px] w-full bg-[var(--brand)] shadow-[0_0_12px_2px_rgba(56,189,248,0.65)]" />
          </div>
        )}

        {/* Top-Right Camera Angle Radar HUD */}
        <div className={`pointer-events-none absolute right-3 top-2 z-10 ${compact ? 'hidden' : 'flex'} items-center gap-2 rounded-[var(--r-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 px-2 py-1`}>
          <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
            <circle cx="18" cy="18" r="14" fill="none" stroke="rgba(255,255,255,0.14)" strokeDasharray="2 2" />
            {/* Tiny top-down car */}
            <rect x="14" y="10" width="8" height="16" rx="3" fill="#475569" stroke="#94a3b8" strokeWidth="0.8" />
            {/* Camera beam line & dot */}
            <line x1={camDotX} y1={camDotY} x2="18" y2="18" stroke="#38bdf8" strokeWidth="1.2" opacity="0.7" />
            <circle cx={camDotX} cy={camDotY} r="2.8" fill="#38bdf8" />
          </svg>
          <div className="font-mono-num leading-tight">
            <div className="text-[10px] font-semibold text-[var(--brand)]">{meta.cam}</div>
            <div className="text-[10px] text-[var(--ink-secondary)]">{meta.label}</div>
          </div>
        </div>

        {/* Clean Angle Indicator when no damage is on this specific camera angle */}
        {showBoxes && angleDamages.length === 0 && (
          <div className="pointer-events-none absolute left-4 top-3 z-10 inline-flex items-center gap-1.5 rounded-[var(--r-sm)] border border-[var(--success-line)] bg-[var(--success-bg)]/90 px-2.5 py-1 font-mono-num text-[10px] font-medium text-[var(--success)]">
            <CheckCircle2 className="h-3 w-3" />
            No exterior damage on {selectedAngle}
          </div>
        )}

        <div className="absolute left-1/2 top-1/2 aspect-[680/280] w-[min(100cqw,242.857cqh)] -translate-x-1/2 -translate-y-1/2">
        <motion.svg
          key={selectedAngle}
          initial={{ opacity: 0.72, scale: 0.985 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
          viewBox="0 0 680 280"
          className="h-full w-full"
          role="img"
          aria-label={`${year} ${make} ${model} ${selectedAngle} inspection viewport`}
        >
          <defs>
            <linearGradient id={`bodyPaint-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#d8d6cf" stopOpacity="0.98" />
              <stop offset="22%" stopColor="#8a94a0" stopOpacity="0.96" />
              <stop offset="52%" stopColor={accentColor} stopOpacity="1" />
              <stop offset="82%" stopColor="#262c34" stopOpacity="1" />
              <stop offset="100%" stopColor="#141619" stopOpacity="1" />
            </linearGradient>
            <linearGradient id={`bodySideDark-${uid}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#94a3b8" stopOpacity="0.9" />
              <stop offset="50%" stopColor={accentColor} stopOpacity="0.95" />
              <stop offset="100%" stopColor="#111317" stopOpacity="1" />
            </linearGradient>
            <linearGradient id={`cabinGlass-${uid}`} x1="0" y1="0" x2="0.6" y2="1">
              <stop offset="0%" stopColor="#cbd5e1" stopOpacity="0.88" />
              <stop offset="42%" stopColor="#64748b" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#1e242c" stopOpacity="0.98" />
            </linearGradient>
            <linearGradient id={`specular-${uid}`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="35%" stopColor="#ffffff" stopOpacity="0.42" />
              <stop offset="70%" stopColor="#ffffff" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
            <radialGradient id={`wheelBarrel-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#262624" />
              <stop offset="72%" stopColor="#3c3c39" />
              <stop offset="100%" stopColor="#6b6962" />
            </radialGradient>
            <radialGradient id={`floorShadow-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#000000" stopOpacity="0.85" />
              <stop offset="65%" stopColor="#000000" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#000000" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={`drlGlow-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.7" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Studio floor */}
          <ellipse
            cx="340"
            cy="228"
            rx={isFront || isRear ? 175 : 255}
            ry="18"
            fill={`url(#floorShadow-${uid})`}
          />
          <line x1="40" y1="230" x2="640" y2="230" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />

          {isFront ? (
            /* === 1. FRONT ELEVATION (0°) === */
            <g>
              <rect x="200" y="168" width="38" height="60" rx="8" fill="#171716" stroke="#2d2d2a" strokeWidth="1.5" />
              <rect x="442" y="168" width="38" height="60" rx="8" fill="#171716" stroke="#2d2d2a" strokeWidth="1.5" />
              <path d="M214 114 L182 108 Q174 108 176 118 L184 126 L216 124 Z" fill={`url(#bodyPaint-${uid})`} stroke="rgba(255,255,255,0.22)" />
              <path d="M466 114 L498 108 Q506 108 504 118 L496 126 L464 124 Z" fill={`url(#bodyPaint-${uid})`} stroke="rgba(255,255,255,0.22)" />
              <path
                d={
                  isSuv
                    ? 'M222 114 L244 66 Q266 56 340 56 Q414 56 436 66 L458 114 Q482 124 486 154 L486 198 Q484 210 468 212 L212 212 Q196 210 194 198 L194 154 Q198 124 222 114 Z'
                    : 'M222 122 L248 74 Q272 64 340 64 Q408 64 432 74 L458 122 Q482 132 486 158 L486 198 Q484 210 468 212 L212 212 Q196 210 194 198 L194 158 Q198 132 222 122 Z'
                }
                fill={`url(#bodyPaint-${uid})`}
                stroke="rgba(255,255,255,0.25)"
                strokeWidth="1.5"
              />
              <path
                d={
                  isSuv
                    ? 'M234 114 L252 72 Q278 65 340 65 Q402 65 428 72 L446 114 Z'
                    : 'M234 122 L254 80 Q280 73 340 73 Q400 73 426 80 L446 122 Z'
                }
                fill={`url(#cabinGlass-${uid})`}
                stroke="rgba(255,255,255,0.2)"
              />
              <path d="M268 122 L286 152 M412 122 L394 152" stroke="rgba(255,255,255,0.2)" strokeWidth="1.3" />
              <rect x="292" y="148" width="44" height="22" rx="6" fill="#0d0e10" stroke="#94a3b8" strokeWidth="1.4" />
              <rect x="344" y="148" width="44" height="22" rx="6" fill="#0d0e10" stroke="#94a3b8" strokeWidth="1.4" />
              <path d="M206 146 L278 150 L272 164 L212 162 Z" fill="#181c22" stroke="#cbd5e1" strokeWidth="1.2" />
              <path d="M214 156 L270 158" stroke="#fef3c7" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M474 146 L402 150 L408 164 L468 162 Z" fill="#181c22" stroke="#cbd5e1" strokeWidth="1.2" />
              <path d="M466 156 L410 158" stroke="#fef3c7" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M242 184 L438 184 L430 202 L250 202 Z" fill="#101113" />
              <rect x="306" y="181" width="68" height="16" rx="3" fill={plateBlur ? '#3e3d38' : '#f4f4f0'} stroke="rgba(255,255,255,0.25)" />
              <text x="340" y="192" textAnchor="middle" fontSize="8" fontFamily="monospace" fill={plateBlur ? '#a8a29e' : '#111'} fontWeight="700">
                {plateBlur ? 'BLURRED' : 'KKTC 473'}
              </text>
            </g>
          ) : isRear ? (
            /* === 2. REAR ELEVATION (180°) === */
            <g>
              <rect x="200" y="168" width="38" height="60" rx="8" fill="#171716" stroke="#2d2d2a" strokeWidth="1.5" />
              <rect x="442" y="168" width="38" height="60" rx="8" fill="#171716" stroke="#2d2d2a" strokeWidth="1.5" />
              <path
                d={
                  isSuv
                    ? 'M220 112 L242 64 Q268 56 340 56 Q412 56 438 64 L460 112 Q482 124 486 154 L486 198 Q484 210 468 212 L212 212 Q196 210 194 198 L194 154 Q198 124 220 112 Z'
                    : 'M222 120 L248 74 Q274 64 340 64 Q406 64 432 74 L458 120 Q482 132 486 158 L486 198 Q484 210 468 212 L212 212 Q196 210 194 198 L194 158 Q198 132 222 120 Z'
                }
                fill={`url(#bodyPaint-${uid})`}
                stroke="rgba(255,255,255,0.25)"
                strokeWidth="1.5"
              />
              <path d="M240 118 L258 78 Q284 72 340 72 Q396 72 422 78 L440 118 Z" fill={`url(#cabinGlass-${uid})`} stroke="rgba(255,255,255,0.2)" />
              <path d="M204 140 L282 144 L276 158 L208 156 Z" fill="#991b1b" stroke="#f87171" strokeWidth="1.3" />
              <path d="M212 149 L274 151" stroke="#fca5a5" strokeWidth="2.2" strokeLinecap="round" />
              <path d="M476 140 L398 144 L404 158 L472 156 Z" fill="#991b1b" stroke="#f87171" strokeWidth="1.3" />
              <path d="M468 149 L406 151" stroke="#fca5a5" strokeWidth="2.2" strokeLinecap="round" />
              <path d="M224 192 L456 192 L448 210 L232 210 Z" fill="#101113" />
              <ellipse cx="262" cy="202" rx="12" ry="5" fill="#27272a" stroke="#a1a1aa" strokeWidth="1.4" />
              <ellipse cx="418" cy="202" rx="12" ry="5" fill="#27272a" stroke="#a1a1aa" strokeWidth="1.4" />
              <rect x="306" y="164" width="68" height="16" rx="3" fill={plateBlur ? '#3e3d38' : '#f4f4f0'} stroke="rgba(255,255,255,0.25)" />
              <text x="340" y="175" textAnchor="middle" fontSize="8" fontFamily="monospace" fill={plateBlur ? '#a8a29e' : '#111'} fontWeight="700">
                {plateBlur ? 'BLURRED' : 'KKTC 473'}
              </text>
            </g>
          ) : isFrontQuarter ? (
            /* === 3. FRONT-RIGHT (45°) & FRONT-LEFT (315°) 3/4 PERSPECTIVE === */
            <g transform={isMirrored ? 'translate(680, 0) scale(-1, 1)' : undefined}>
              {/* Far front tire peeking under nose */}
              <rect x="526" y="176" width="28" height="44" rx="8" fill="#141413" stroke="#2d2d2a" />
              {/* Main 3/4 sculpted body (side + angled front fascia) */}
              <path
                d={
                  isSuv
                    ? 'M 108 186 L 114 134 Q 124 114 164 108 L 210 66 Q 238 56 320 56 L 396 58 Q 434 62 466 106 L 548 118 Q 576 126 580 156 L 576 196 Q 568 206 542 208 L 444 210 L 408 206 L 198 194 L 122 192 Q 108 191 108 186 Z'
                    : 'M 104 188 L 112 140 Q 122 118 168 112 L 222 72 Q 252 62 332 62 L 398 64 Q 438 68 472 110 L 552 124 Q 578 132 582 160 L 576 196 Q 568 206 540 208 L 444 210 L 404 206 L 198 194 L 118 192 Q 104 192 104 188 Z'
                }
                fill={`url(#bodyPaint-${uid})`}
                stroke="rgba(255,255,255,0.28)"
                strokeWidth="1.4"
              />
              {/* Angled Front Fascia plane */}
              <path
                d="M 434 116 L 552 124 Q 578 132 582 160 L 576 196 Q 568 206 540 208 L 444 210 L 424 162 Z"
                fill={`url(#bodySideDark-${uid})`}
                opacity="0.72"
              />
              {/* Angled Windshield (shows perspective!) */}
              <path
                d="M 334 68 L 394 69 Q 428 73 460 112 L 352 114 Z"
                fill={`url(#cabinGlass-${uid})`}
                stroke="rgba(255,255,255,0.22)"
              />
              {/* Side Greenhouse Windows */}
              <path d="M 186 112 L 234 78 Q 254 71 290 71 L 322 71 L 334 114 Z" fill={`url(#cabinGlass-${uid})`} />
              <line x1="266" y1="72" x2="264" y2="113" stroke="#111214" strokeWidth="6" />
              {/* Side mirror */}
              <path d="M 332 108 Q 348 104 354 112 Q 353 120 336 120 Z" fill="#1c2026" stroke="rgba(255,255,255,0.25)" />
              {/* Character crease & door seams */}
              <path d="M 124 134 Q 280 124 446 138" stroke={`url(#specular-${uid})`} strokeWidth="2" fill="none" />
              <path d="M 264 115 L 260 190 M 356 118 L 348 194" stroke="rgba(0,0,0,0.42)" strokeWidth="1.2" fill="none" />
              <rect x="218" y="130" width="18" height="4" rx="2" fill="#d6d3cb" opacity="0.72" />
              <rect x="294" y="132" width="18" height="4" rx="2" fill="#d6d3cb" opacity="0.72" />
              {/* Twin Kidney Grille (perspective foreshortened!) */}
              <path d="M 498 152 L 534 150 L 530 168 L 496 170 Z" fill="#0c0d0f" stroke="#94a3b8" strokeWidth="1.3" />
              <path d="M 540 150 L 568 148 L 564 166 L 536 168 Z" fill="#0c0d0f" stroke="#94a3b8" strokeWidth="1.3" />
              {/* Near & Far LED DRL Headlamps */}
              <circle cx="468" cy="154" r="22" fill={`url(#drlGlow-${uid})`} opacity="0.5" />
              <path d="M 434 144 L 490 152 L 486 164 L 432 156 Z" fill="#16191f" stroke="#cbd5e1" strokeWidth="1.1" />
              <path d="M 438 151 L 484 158" stroke="#fef3c7" strokeWidth="2.3" strokeLinecap="round" />
              <path d="M 570 144 L 580 146 L 578 158 L 568 156 Z" fill="#fef3c7" opacity="0.88" />
              {/* Blurred Front Plate */}
              <path d="M 508 182 L 558 179 L 556 192 L 506 195 Z" fill={plateBlur ? '#3e3d38' : '#f4f4f0'} stroke="rgba(255,255,255,0.22)" />
              {/* Perspective elliptical wheels (foreshortened) */}
              <AlloyWheel cx={176} cy={186} rx={26} ry={32} uid={uid} />
              <AlloyWheel cx={396} cy={198} rx={30} ry={36} uid={uid} />
            </g>
          ) : isRearQuarter ? (
            /* === 4. REAR-RIGHT (135°) & REAR-LEFT (225°) 3/4 PERSPECTIVE === */
            <g transform={isMirrored ? 'translate(680, 0) scale(-1, 1)' : undefined}>
              {/* Far rear tire peeking */}
              <rect x="114" y="176" width="28" height="44" rx="8" fill="#141413" stroke="#2d2d2a" />
              {/* Main 3/4 sculpted rear body */}
              <path
                d={
                  isSuv
                    ? 'M 102 154 Q 108 122 140 114 L 204 62 Q 238 56 320 56 L 420 58 Q 464 62 496 106 L 560 118 Q 576 128 576 156 L 572 188 L 488 194 L 268 206 L 144 206 Q 108 204 102 188 Z'
                    : 'M 102 158 Q 108 126 146 116 L 222 68 Q 258 62 340 62 L 426 66 Q 468 72 504 114 L 566 126 Q 578 136 578 162 L 572 188 L 488 194 L 268 206 L 144 206 Q 108 204 102 188 Z'
                }
                fill={`url(#bodyPaint-${uid})`}
                stroke="rgba(255,255,255,0.28)"
                strokeWidth="1.4"
              />
              {/* Rear Deck / Tailgate Plane */}
              <path
                d="M 102 158 Q 108 126 146 116 L 236 118 L 246 168 L 232 206 L 144 206 Q 108 204 102 188 Z"
                fill={`url(#bodySideDark-${uid})`}
                opacity="0.72"
              />
              {/* Angled Rear Glass */}
              <path
                d="M 156 114 L 218 72 Q 248 68 292 68 L 242 116 Z"
                fill={`url(#cabinGlass-${uid})`}
                stroke="rgba(255,255,255,0.22)"
              />
              {/* Side Greenhouse */}
              <path d="M 266 116 L 310 72 L 418 72 Q 456 76 488 114 Z" fill={`url(#cabinGlass-${uid})`} />
              <line x1="382" y1="73" x2="378" y2="115" stroke="#111214" strokeWidth="6" />
              {/* Side Mirror */}
              <path d="M 464 110 Q 478 106 482 114 Q 480 120 466 120 Z" fill="#1c2026" stroke="rgba(255,255,255,0.25)" />
              {/* Character crease & door seams */}
              <path d="M 234 134 Q 400 124 558 138" stroke={`url(#specular-${uid})`} strokeWidth="2" fill="none" />
              <path d="M 380 116 L 374 194 M 472 118 L 466 190" stroke="rgba(0,0,0,0.42)" strokeWidth="1.2" fill="none" />
              <rect x="330" y="132" width="18" height="4" rx="2" fill="#d6d3cb" opacity="0.72" />
              <rect x="414" y="132" width="18" height="4" rx="2" fill="#d6d3cb" opacity="0.72" />
              {/* Wrap-around LED Taillamps (both near & far!) */}
              <path d="M 186 138 L 248 136 L 244 150 L 184 152 Z" fill="#991b1b" stroke="#f87171" strokeWidth="1.2" />
              <path d="M 190 145 L 242 144" stroke="#fecaca" strokeWidth="2" strokeLinecap="round" />
              <path d="M 106 140 L 138 138 L 136 150 L 105 152 Z" fill="#991b1b" stroke="#f87171" strokeWidth="1.1" />
              {/* Blurred Rear Plate & Dual Exhausts */}
              <path d="M 136 164 L 188 166 L 186 179 L 134 177 Z" fill={plateBlur ? '#3e3d38' : '#f4f4f0'} stroke="rgba(255,255,255,0.22)" />
              <path d="M 116 188 L 226 192 L 222 206 L 122 203 Z" fill="#101113" />
              <ellipse cx="138" cy="197" rx="9" ry="4" fill="#27272a" stroke="#a1a1aa" strokeWidth="1.2" />
              <ellipse cx="204" cy="199" rx="10" ry="4.2" fill="#27272a" stroke="#a1a1aa" strokeWidth="1.2" />
              {/* Perspective elliptical wheels */}
              <AlloyWheel cx={288} cy={198} rx={30} ry={36} uid={uid} />
              <AlloyWheel cx={506} cy={186} rx={26} ry={32} uid={uid} />
            </g>
          ) : (
            /* === 5. PURE LATERAL PROFILE (RIGHT 90° / LEFT 270°) === */
            <g transform={isMirrored ? 'translate(680, 0) scale(-1, 1)' : undefined}>
              {isSuv ? (
                <g>
                  <path d="M214 66 L422 66" stroke="#a8a69e" strokeWidth="2.4" strokeLinecap="round" />
                  <path d="M210 66 L224 58 L230 66 Z" fill="#3a4654" />
                  <path
                    d="M 88 190 L 90 144 Q 94 126 118 118 L 154 114 L 196 74 Q 214 64 252 64 L 414 64 Q 446 65 478 106 L 542 114 Q 582 120 592 146 L 594 182 Q 594 194 580 196 L 528 196 A 42 42 0 0 0 444 196 L 238 196 A 42 42 0 0 0 154 196 L 102 196 Q 88 195 88 190 Z"
                    fill={`url(#bodyPaint-${uid})`}
                    stroke="rgba(255,255,255,0.28)"
                    strokeWidth="1.4"
                  />
                  <path d="M 238 189 L 444 189 L 444 198 L 238 198 Z" fill="#141413" opacity="0.9" />
                  <path d="M 168 114 L 208 76 Q 222 71 252 71 L 318 71 L 318 114 Z" fill={`url(#cabinGlass-${uid})`} />
                  <path d="M 328 71 L 410 71 Q 434 72 464 110 L 468 114 L 328 114 Z" fill={`url(#cabinGlass-${uid})`} />
                  <rect x="318" y="71" width="10" height="44" fill="#121315" />
                  <path d="M 432 108 Q 446 104 452 112 Q 452 120 436 120 Z" fill="#1e2228" stroke="rgba(255,255,255,0.25)" strokeWidth="1" />
                  <path d="M 102 134 Q 340 122 574 134" stroke={`url(#specular-${uid})`} strokeWidth="2.2" fill="none" />
                  <path d="M 244 166 L 442 162" stroke="rgba(0,0,0,0.45)" strokeWidth="2" fill="none" />
                  <path d="M 324 115 L 322 188 M 446 115 L 442 166" stroke="rgba(0,0,0,0.42)" strokeWidth="1.2" fill="none" />
                  <rect x="274" y="128" width="22" height="4.5" rx="2" fill="#d6d3cb" opacity="0.7" />
                  <rect x="372" y="128" width="22" height="4.5" rx="2" fill="#d6d3cb" opacity="0.7" />
                  <path d="M 550 128 Q 576 130 589 142 L 584 148 Q 566 142 546 138 Z" fill="#fef3c7" opacity="0.92" />
                  <path d="M 92 130 Q 112 128 128 134 L 122 144 Q 106 142 91 142 Z" fill="#dc2626" opacity="0.9" />
                  <AlloyWheel cx={196} cy={196} rx={36} ry={36} uid={uid} />
                  <AlloyWheel cx={486} cy={196} rx={36} ry={36} uid={uid} />
                </g>
              ) : isHatch ? (
                <g>
                  <path d="M196 76 L210 68 L216 76 Z" fill="#3a4654" />
                  <path
                    d="M 110 194 L 112 150 Q 118 128 144 118 L 166 114 L 194 78 Q 212 70 250 70 L 398 70 Q 434 71 472 112 L 542 120 Q 578 128 586 154 L 586 188 Q 584 198 570 199 L 522 199 A 40 40 0 0 0 442 199 L 240 199 A 40 40 0 0 0 160 199 L 122 199 Q 110 198 110 194 Z"
                    fill={`url(#bodyPaint-${uid})`}
                    stroke="rgba(255,255,255,0.28)"
                    strokeWidth="1.4"
                  />
                  <path d="M 240 193 L 442 193 L 442 200 L 240 200 Z" fill="#141413" />
                  <path d="M 178 115 L 204 82 Q 218 77 248 77 L 316 77 L 316 115 Z" fill={`url(#cabinGlass-${uid})`} />
                  <path d="M 326 77 L 396 77 Q 426 78 460 115 L 326 115 Z" fill={`url(#cabinGlass-${uid})`} />
                  <rect x="316" y="77" width="10" height="39" fill="#121315" />
                  <path d="M 426 110 Q 440 106 446 114 Q 446 121 430 121 Z" fill="#1e2228" stroke="rgba(255,255,255,0.25)" strokeWidth="1" />
                  <path d="M 124 136 Q 340 126 566 140" stroke={`url(#specular-${uid})`} strokeWidth="2.2" fill="none" />
                  <path d="M 322 116 L 320 192 M 440 118 L 436 170" stroke="rgba(0,0,0,0.42)" strokeWidth="1.2" fill="none" />
                  <rect x="272" y="131" width="20" height="4" rx="2" fill="#d6d3cb" opacity="0.7" />
                  <rect x="368" y="131" width="20" height="4" rx="2" fill="#d6d3cb" opacity="0.7" />
                  <path d="M 544 134 Q 570 136 583 148 L 578 154 Q 560 148 540 144 Z" fill="#fef3c7" opacity="0.92" />
                  <path d="M 114 134 Q 134 132 148 138 L 142 148 Q 126 146 113 146 Z" fill="#dc2626" opacity="0.9" />
                  <AlloyWheel cx={200} cy={198} rx={34} ry={34} uid={uid} />
                  <AlloyWheel cx={482} cy={198} rx={34} ry={34} uid={uid} />
                </g>
              ) : (
                <g>
                  <path d="M 228 74 L 244 65 L 250 74 Z" fill="#3a4654" />
                  <path
                    d="M 68 192 L 72 150 Q 76 130 102 122 L 154 115 L 222 78 Q 246 68 290 68 L 392 68 Q 432 69 476 112 L 560 119 Q 598 125 608 152 L 610 186 Q 608 197 592 199 L 538 199 A 41 41 0 0 0 456 199 L 228 199 A 41 41 0 0 0 146 199 L 82 199 Q 68 198 68 192 Z"
                    fill={`url(#bodyPaint-${uid})`}
                    stroke="rgba(255,255,255,0.28)"
                    strokeWidth="1.4"
                  />
                  <path d="M 228 191 L 456 191 L 456 200 L 228 200 Z" fill="#121315" />
                  <path d="M 234 188 L 450 188" stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
                  <path d="M 94 122 L 116 118 L 122 122 Z" fill="#18191b" />
                  <path d="M 188 115 L 236 81 Q 254 75 288 75 L 336 75 L 336 115 Z" fill={`url(#cabinGlass-${uid})`} />
                  <path d="M 346 75 L 392 75 Q 426 76 466 115 L 346 115 Z" fill={`url(#cabinGlass-${uid})`} />
                  <rect x="336" y="75" width="10" height="40" fill="#111214" />
                  <path d="M 188 115 L 466 115" stroke="rgba(255,255,255,0.32)" strokeWidth="1.3" />
                  <path d="M 432 108 Q 448 104 454 113 Q 453 121 436 120 Z" fill="#1c2026" stroke="rgba(255,255,255,0.25)" strokeWidth="1" />
                  <path d="M 442 154 L 448 154 L 444 176 L 438 176 Z" fill="#111214" opacity="0.7" />
                  <path d="M 88 134 Q 340 123 584 139" stroke={`url(#specular-${uid})`} strokeWidth="2.3" fill="none" />
                  <path d="M 236 170 L 442 162" stroke="rgba(0,0,0,0.48)" strokeWidth="2" fill="none" />
                  <path d="M 341 116 L 338 192 M 446 118 L 440 176 M 218 116 L 222 174" stroke="rgba(0,0,0,0.42)" strokeWidth="1.2" fill="none" />
                  <rect x="276" y="130" width="22" height="4.2" rx="2" fill="#d6d3cb" opacity="0.75" />
                  <rect x="374" y="130" width="22" height="4.2" rx="2" fill="#d6d3cb" opacity="0.75" />
                  <circle cx="592" cy="145" r="24" fill={`url(#drlGlow-${uid})`} opacity="0.45" />
                  <path d="M 556 134 Q 586 135 604 148 L 598 154 Q 576 148 552 144 Z" fill="#16191f" stroke="#cbd5e1" strokeWidth="1" />
                  <path d="M 558 140 Q 582 142 597 150" stroke="#fef3c7" strokeWidth="2.2" strokeLinecap="round" fill="none" />
                  <path d="M 73 136 Q 98 134 118 140 L 112 150 Q 92 148 72 149 Z" fill="#991b1b" stroke="#f87171" strokeWidth="1" />
                  <path d="M 76 143 L 110 144" stroke="#fecaca" strokeWidth="1.8" strokeLinecap="round" />
                  <rect x="66" y="186" width="12" height="6" rx="2" fill="#52525b" stroke="#a1a1aa" strokeWidth="1" />
                  <AlloyWheel cx={187} cy={198} rx={35} ry={35} uid={uid} />
                  <AlloyWheel cx={497} cy={198} rx={35} ry={35} uid={uid} />
                </g>
              )}
            </g>
          )}
        </motion.svg>

        {/* Angle-Aware YOLOv8 Bounding Box Overlay */}
        {showBoxes &&
          angleDamages.map((dmg) => {
            const isDent = dmg.type === 'DENT';
            const isSelected = activeDamageId === dmg.id;
            const color = isDent ? '#d92d20' : '#dc8a05';
            const leftPct = isRear
              ? 36
              : isRearQuarter
              ? isMirrored
                ? 68
                : 18
              : isFrontQuarter
              ? isMirrored
                ? 44
                : 38
              : isMirrored
              ? 100 - dmg.bbox.x - dmg.bbox.width
              : dmg.bbox.x;
            const topPct = isRear ? 60 : dmg.bbox.y;

            return (
              <motion.button
                key={`${dmg.id}-${selectedAngle}`}
                type="button"
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                onClick={() => onSelectDamage?.(dmg.id)}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                  width: `${dmg.bbox.width}%`,
                  height: `${dmg.bbox.height}%`,
                  borderColor: color,
                  backgroundColor: isSelected ? `${color}30` : `${color}14`,
                }}
                className="group absolute z-10 rounded-[3px] border-[1.5px] transition-colors"
              >
                <span style={{ borderColor: color }} className="pointer-events-none absolute -left-[2px] -top-[2px] h-2 w-2 border-l-2 border-t-2" />
                <span style={{ borderColor: color }} className="pointer-events-none absolute -right-[2px] -top-[2px] h-2 w-2 border-r-2 border-t-2" />
                <span style={{ borderColor: color }} className="pointer-events-none absolute -bottom-[2px] -left-[2px] h-2 w-2 border-b-2 border-l-2" />
                <span style={{ borderColor: color }} className="pointer-events-none absolute -bottom-[2px] -right-[2px] h-2 w-2 border-b-2 border-r-2" />

                <span
                  style={{ backgroundColor: color }}
                  className="pointer-events-none absolute -top-5 -left-0.5 whitespace-nowrap rounded-t-[3px] px-1.5 py-px font-mono-num text-[10px] font-semibold uppercase tracking-wide text-white shadow-xs"
                >
                  {dmg.type} {(dmg.confidence * 100).toFixed(0)}%
                </span>
              </motion.button>
            );
          })}

        </div>

        {/* Bottom-left Vehicle Watermark */}
        <div className="pointer-events-none absolute bottom-1.5 left-3 flex items-center gap-2 text-xs">
          <span className="font-semibold text-[var(--ink-primary)]">
            {year} {make} {model}
          </span>
          <span className="text-[var(--ink-muted)]">·</span>
          <span className="font-mono-num text-[11px] uppercase text-[var(--ink-muted)]">
            {selectedAngle}
          </span>
        </div>
      </div>

      {/* 8-Angle Selector Strip */}
      {!compact && (
        <div className="relative z-10 flex items-center gap-1 overflow-x-auto border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1">
          {MANDATORY_ANGLES.map((ang) => {
            const hasDamageOnAngle = confirmedDamages.some((d) => d.angle === ang.id);
            const active = selectedAngle === ang.id;
            return (
              <button
                key={ang.id}
                type="button"
                onClick={() => setSelectedAngle(ang.id)}
                className={`relative flex h-6 shrink-0 items-center gap-1.5 rounded-[var(--r-sm)] px-2 text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-[var(--ink-primary)] text-[var(--bg-canvas)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {ang.labelEn}
                {hasDamageOnAngle && (
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      active ? 'bg-[var(--bg-canvas)]' : 'bg-[var(--danger)]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
