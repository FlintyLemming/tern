import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react'
import { Loader2 } from 'lucide-react'
import { cx } from '../lib/cx'

export type ButtonVariant = 'primary' | 'utility' | 'danger'
export type ButtonSize = 'default' | 'control' | 'icon'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  // pending: a request is in flight. The button is disabled until it settles,
  // so a double click on a slow network sends one request, not two.
  pending?: boolean
  icon?: ReactNode
  ref?: Ref<HTMLButtonElement>
}

const variants: Record<ButtonVariant, string> = {
  // the one blue action of a view: pill, pressed state darker
  primary: 'rounded-full bg-primary font-medium text-on-primary active:bg-primary-active',
  utility: 'rounded-md border border-hairline bg-surface font-medium text-ink active:bg-canvas-soft',
  danger: 'rounded-md bg-danger font-medium text-white active:opacity-90',
}

function sizeClass(variant: ButtonVariant, size: ButtonSize): string {
  if (size === 'icon') return 'size-9 shrink-0 p-0 text-body leading-none'
  if (size === 'control') return 'h-9 shrink-0 px-3 text-body'
  return variant === 'primary' ? 'px-5 py-2 text-[16px]' : 'px-[14px] py-1 text-body'
}

export function Button({ variant = 'utility', size = 'default', pending, disabled, icon, className, children, onClick, type, ...rest }: ButtonProps) {
  const off = disabled || pending
  return (
    <button
      type={type ?? 'button'}
      disabled={off}
      aria-busy={pending || undefined}
      className={cx(
        'inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors select-none',
        'disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        sizeClass(variant, size),
        className,
      )}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        if (off) return
        onClick?.(e)
      }}
      {...rest}
    >
      {pending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  )
}
