import { clsx } from "clsx"
import { twMerge } from "tailwind-merge"

/**
 * Merge conditional class names while resolving Tailwind utility conflicts cleanly.
 */
export function cn(...inputs) {
  return twMerge(clsx(inputs))
}
