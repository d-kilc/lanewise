import { METRES_PER_MILE } from './plan/length';

export type Units = 'km' | 'mi';

export const FEET_PER_METRE = 3.280_84;
const whole = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });

/** Such as "42.9 km". */
export function formatDistance(metres: number, units: Units, digits = 1): string {
  return `${(metres / (units === 'mi' ? METRES_PER_MILE : 1_000)).toFixed(digits)} ${units}`;
}

/** Such as "1,029 m" or "3,376 ft". */
export function formatClimb(metres: number, units: Units): string {
  return units === 'mi' ? `${whole.format(metres * FEET_PER_METRE)} ft` : `${whole.format(metres)} m`;
}

/** Such as "2 h 41 min". */
export function formatMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const [hours, rest] = [Math.floor(total / 60), total % 60];
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export const formatShare = (share: number): string => {
  const percent = share * 100;
  return percent > 0 && percent < 1 ? 'under 1%' : `${Math.round(percent)}%`;
};

/**
 * Rewrites the metric figures in a sentence for someone who thinks in miles. Explanations are
 * always written in km and m, so switching units never needs another call to Claude.
 */
export function convertUnits(text: string, units: Units): string {
  if (units === 'km') return text;
  return text.replace(
    /(\d[\d,]*(?:\.\d+)?)(\s?)(km|m)\b/g,
    (_, figure: string, space: string, unit: string) => {
      const value = Number(figure.replaceAll(',', ''));
      if (unit === 'm') return formatClimb(value, 'mi').replace(' ', space);
      return formatDistance(value * 1_000, 'mi', figure.includes('.') ? 1 : 0).replace(' ', space);
    },
  );
}

/** Keeps "41.9 km" and "A climbs" on one line. */
export const bindWords = (text: string): string =>
  text.replace(/(\d) (?=(?:km|m|mi|ft|h|min)\b)/g, '$1\u00a0').replace(/\b([ABC]) (?=[a-z])/g, '$1\u00a0');
