import type { Letter } from '../plan/result';

/**
 * Each loop wears a jersey: A plain blue, B pink with hoops, C green with dots. The same pattern is
 * drawn along its line on the map, so the loops can be told apart without seeing colour.
 */
export const COLOURS: Record<Letter, string> = { A: '#1747c4', B: '#e0357a', C: '#1a6b2a' };
export const PATTERNS: Record<Letter, string> = { A: 'plain', B: 'hooped', C: 'dotted' };

const SHIRT =
  'M11 3.5 4.2 6.6 1.5 14l5.3 2 1-2.2V29h16.4V13.8l1 2.2 5.3-2-2.7-7.4L21 3.5c-.9 1.7-2.8 2.8-5 2.8s-4.1-1.1-5-2.8Z';

export function Jersey({ letter, size = 32 }: { letter: Letter; size?: number }) {
  const clip = `shirt-${letter}`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <clipPath id={clip}>
        <path d={SHIRT} />
      </clipPath>
      <path d={SHIRT} fill={COLOURS[letter]} />
      <g clipPath={`url(#${clip})`} fill="#fff">
        {letter === 'B' && [5.5, 24.5].map((y) => <rect key={y} x="0" y={y} width="32" height="2.4" />)}
        {letter === 'C' &&
          [
            [5.5, 11],
            [26.5, 11],
            [10, 26],
            [16, 26],
            [22, 26],
          ].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.5" />)}
      </g>
      <path d={SHIRT} fill="none" stroke={COLOURS[letter]} strokeWidth="1.6" strokeLinejoin="round" />
      <text x="16" y="21.5" textAnchor="middle" fontSize="14" fontWeight="800" fill="#fff">
        {letter}
      </text>
    </svg>
  );
}

/** A short piece of the loop's line, exactly as the map draws it. */
export function LineSample({ letter }: { letter: Letter }) {
  return (
    <svg width="36" height="8" viewBox="0 0 36 8" aria-hidden="true" focusable="false">
      <path d="M4 4h28" stroke={COLOURS[letter]} strokeWidth="6" strokeLinecap="round" />
      {letter === 'B' && <path d="M6 4h26" stroke="#fff" strokeWidth="6" strokeDasharray="2 6" />}
      {letter === 'C' && (
        <path d="M6 4h26" stroke="#fff" strokeWidth="2.6" strokeDasharray="0 6" strokeLinecap="round" />
      )}
    </svg>
  );
}
