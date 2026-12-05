import { cva } from "class-variance-authority"
import { Slot } from "radix-ui"
import { cn } from "./cn.js"

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 border font-medium whitespace-nowrap rounded-[var(--radius-control)] transition-[background-color,border-color,color,opacity] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "border-transparent bg-accent text-white hover:bg-accent-hover",
        secondary: "border-border-strong bg-surface text-ink hover:bg-hover",
        ghost: "border-transparent bg-transparent text-ink-secondary hover:bg-hover hover:text-ink",
        danger: "border-[#F5CACA] bg-negative-soft text-negative hover:bg-[#FEE2E2]",
        link: "h-auto border-transparent bg-transparent px-1 py-0.5 text-sm font-semibold text-accent hover:underline underline-offset-4",
      },
      size: {
        sm: "h-8 px-3 text-[13px]",
        md: "h-10 px-3.5 text-sm",
        icon: "h-9 w-9 p-0 text-sm",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "md",
    },
  },
)

/**
 * Swiss button primitive supporting semantic variants, icon sizing, and Radix Slot composition.
 */
export function Button({
  variant = "secondary",
  size = "md",
  asChild = false,
  className,
  ...props
}) {
  const Comp = asChild ? Slot.Root : "button"
  const isLink = variant === "link"
  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      data-inline-link={isLink ? "" : undefined}
      data-icon-button={size === "icon" && !isLink ? "" : undefined}
      className={cn(
        buttonVariants({ variant, size: isLink ? null : size }),
        isLink && size === "sm" && "text-[13px]",
        className,
      )}
      {...props}
    />
  )
}
