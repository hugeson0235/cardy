import { clampMonth, currentMonth } from "../core/client.js"

const MONTH_PATTERN = /^(\d{1,4})-(\d{1,2})$/

function clampYear(year) {
  const parsed = Math.trunc(Number(year))
  if (!Number.isFinite(parsed)) return 1
  return Math.min(9999, Math.max(1, parsed))
}

/**
 * Parse a `YYYY-MM` string into `{ year, monthNumber }`, falling back to KST currentMonth.
 */
export function parseMonth(month) {
  const match = typeof month === "string" ? MONTH_PATTERN.exec(month.trim()) : null
  if (match) {
    const year = Number(match[1])
    const monthNumber = Number(match[2])
    if (year >= 1 && year <= 9999 && monthNumber >= 1 && monthNumber <= 12) {
      return { year, monthNumber }
    }
  }
  const [fallbackYear, fallbackMonth] = currentMonth().split("-").map(Number)
  return { year: fallbackYear, monthNumber: fallbackMonth }
}

/**
 * Format `(year, monthNumber)` as `YYYY-MM`, clamped safely to `0001-01`..`9999-12`.
 */
export function formatMonth(year, monthNumber) {
  return clampMonth(year, monthNumber)
}

/**
 * Return whether stepping `year` by `delta` stays inside the supported `0001`..`9999` range.
 */
export function canStepYear(year, delta) {
  const numericYear = Number(year)
  const numericDelta = Number(delta)
  if (!Number.isInteger(numericYear) || !Number.isInteger(numericDelta) || numericDelta === 0) {
    return false
  }
  if (numericYear < 1 || numericYear > 9999) return false
  const nextYear = numericYear + numericDelta
  return nextYear >= 1 && nextYear <= 9999
}

/**
 * Build the ordered 12-month grid items for `year`.
 */
export function monthGrid(year) {
  const safeYear = clampYear(year)
  return Array.from({ length: 12 }, (_, index) => {
    const number = index + 1
    return {
      value: clampMonth(safeYear, number),
      label: `${number}월`,
      number,
    }
  })
}
