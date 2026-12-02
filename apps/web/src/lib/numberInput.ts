/** Preserve an empty numeric field as invalid state instead of coercing it to
 * zero. This is important where zero is itself a valid scientific setting. */
export function readNumberInput(input: HTMLInputElement): number {
  return input.value.trim() === "" ? Number.NaN : input.valueAsNumber;
}

/** React must receive an empty string for non-finite values; rendering a
 * non-finite number emits a warning and engines disagree about its display. */
export function displayNumberInput(value: number): number | "" {
  return Number.isFinite(value) ? value : "";
}
