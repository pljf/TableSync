/** Small summary helpers. An empty list gives null, never NaN, so saved results stay valid JSON. */

export function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Nearest-rank percentile: the smallest value that has at least the given share
 * of all values at or below it. percentile(values, 0.95) is the usual "p95".
 */
export function percentile(values: readonly number[], share: number): number | null {
  if (values.length === 0) {
    return null;
  }
  if (!(share >= 0 && share <= 1)) {
    throw new RangeError(`A percentile share must be between 0 and 1, received ${share}.`);
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(1, Math.ceil(share * sorted.length)) - 1];
}

export function rounded(value: number, decimals: number): number;
export function rounded(value: number | null, decimals: number): number | null;
export function rounded(value: number | null, decimals: number): number | null {
  if (value === null) {
    return null;
  }
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}
