'use client';

// React Aria's interactive pieces in the Desain Akrab look. Client components, so a server component
// can place them with string props; anything that reacts to a press lives in a client parent.
//
// Text here inherits the body type (preflight makes controls inherit the font). A type-*
// utility is a `font` shorthand that Tailwind sorts after its weight utilities, so the two are
// never put on one element: a weight goes on text that inherits its size.
import {
  Button as AriaButton,
  Checkbox as AriaCheckbox,
  Input,
  Label,
  Link as AriaLink,
  TextArea,
  TextField,
  type ButtonProps as AriaButtonProps,
  type LinkProps as AriaLinkProps,
} from 'react-aria-components';

import { ArrowIcon, CheckIcon } from './icons';

/**
 * The one focus ring: from the keyboard only, in the data blue. `outline-solid` is not optional:
 * `outline-none` leaves Tailwind's outline style at none, so `outline-2` alone draws nothing.
 */
export const FOCUS =
  'outline-none data-focus-visible:outline-2 data-focus-visible:outline-solid data-focus-visible:outline-offset-2 data-focus-visible:outline-data';

const BUTTONS = {
  // The main action, in the data blue (token "tombol utama"). Disabled, it reads as
  // unavailable rather than as a paler blue.
  primary:
    'justify-center rounded-hm bg-data px-5 text-surface data-hovered:bg-data-strong data-pressed:bg-data-strong data-disabled:bg-range data-disabled:text-text-2',
  secondary:
    'justify-center rounded-hm border border-ink bg-surface px-5 text-ink data-hovered:bg-paper data-pressed:bg-paper data-disabled:border-rule data-disabled:text-text-2',
  dark: 'justify-center rounded-hm bg-ink px-5 text-surface data-pressed:bg-text-2',
  // An action that reads like a link, such as "Muat ulang".
  link: 'text-accent underline underline-offset-4 data-hovered:text-data-strong',
} as const;

export type ButtonProps = Omit<AriaButtonProps, 'className'> & {
  variant?: keyof typeof BUTTONS;
  className?: string;
};

export function Button({ variant = 'primary', className = '', ...props }: ButtonProps) {
  return (
    <AriaButton
      {...props}
      className={`inline-flex min-h-12 cursor-pointer items-center gap-2 text-center font-semibold data-disabled:cursor-default ${FOCUS} ${BUTTONS[variant]} ${className}`}
    />
  );
}

export type LinkProps = Omit<AriaLinkProps, 'className' | 'children'> & {
  children: React.ReactNode;
  /** `action`: a link of its own, 48 px tall, with an arrow when `arrow`. `inline`: in a sentence. */
  variant?: 'action' | 'inline';
  arrow?: boolean;
  className?: string;
};

export function Link({ variant = 'inline', arrow = false, className = '', children, ...props }: LinkProps) {
  const look =
    variant === 'action' ? 'inline-flex min-h-12 items-center gap-2 font-semibold underline-offset-4' : 'underline-offset-2';
  return (
    <AriaLink
      {...props}
      className={`cursor-pointer text-accent underline data-hovered:text-data-strong ${FOCUS} ${look} ${className}`}
    >
      {children}
      {arrow ? <ArrowIcon /> : null}
    </AriaLink>
  );
}

const FIELD =
  'rounded-hm border border-ink bg-surface px-3 text-ink outline-none placeholder:text-label data-focus-visible:outline-2 data-focus-visible:outline-solid data-focus-visible:outline-data';

/** A one-line field. With `hideLabel` the label is for screen readers only, as the design shows none. */
export function TextInput({
  label,
  hideLabel = false,
  placeholder,
  className = '',
}: {
  label: string;
  hideLabel?: boolean;
  placeholder?: string;
  className?: string;
}) {
  return (
    <TextField className={`flex flex-col gap-2 ${className}`}>
      <Label className={hideLabel ? 'sr-only' : 'type-label text-ink'}>{label}</Label>
      <Input placeholder={placeholder} className={`min-h-12 ${FIELD}`} />
    </TextField>
  );
}

/** A note of several lines, such as what to change in a draft. */
export function NoteField({ label, defaultValue }: { label: string; defaultValue?: string }) {
  return (
    <TextField defaultValue={defaultValue} className="flex flex-col gap-2">
      <Label className="type-label text-ink">{label}</Label>
      <TextArea rows={3} className={`min-h-24 py-3 ${FIELD}`} />
    </TextField>
  );
}

export function Checkbox({
  children,
  isSelected,
  onChange,
}: {
  children: React.ReactNode;
  isSelected?: boolean;
  onChange?: (selected: boolean) => void;
}) {
  return (
    <AriaCheckbox
      isSelected={isSelected}
      onChange={onChange}
      className="group flex min-h-12 cursor-pointer items-start gap-3 py-2 outline-none"
    >
      <span
        aria-hidden="true"
        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-hm border border-ink bg-surface text-surface group-data-selected:border-data group-data-selected:bg-data group-data-focus-visible:outline-2 group-data-focus-visible:outline-solid group-data-focus-visible:outline-offset-2 group-data-focus-visible:outline-data"
      >
        <CheckIcon className="size-4" />
      </span>
      <span>{children}</span>
    </AriaCheckbox>
  );
}
