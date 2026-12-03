'use client';

// React Aria's interactive pieces in the Desain Akrab look. Client components, so a server component
// can place them with string props; anything that reacts to a press lives in a client parent.
//
// Text here inherits the body type (preflight makes controls inherit the font). A type-*
// utility is a `font` shorthand that Tailwind sorts after its weight utilities, so the two are
// never put on one element: a weight goes on text that inherits its size.
import { useId } from 'react';
import {
  Button as AriaButton,
  Checkbox as AriaCheckbox,
  Input,
  Label,
  Link as AriaLink,
  ListBox,
  ListBoxItem,
  Popover,
  Radio as AriaRadio,
  RadioGroup as AriaRadioGroup,
  Select as AriaSelect,
  SelectValue,
  Switch as AriaSwitch,
  TextArea,
  TextField,
  type ButtonProps as AriaButtonProps,
  type LinkProps as AriaLinkProps,
} from 'react-aria-components';

import { ArrowIcon, CaretDownIcon, CheckIcon, LockSimpleIcon } from './icons';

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
    'justify-center rounded-control bg-data px-5 text-paper data-hovered:bg-data-strong data-pressed:bg-data-strong data-disabled:bg-range data-disabled:text-text-2',
  secondary:
    'justify-center rounded-control border border-ink bg-paper px-5 text-ink data-hovered:bg-surface data-pressed:bg-surface data-disabled:border-rule data-disabled:text-text-2',
  dark: 'justify-center rounded-control bg-ink px-5 text-paper data-pressed:bg-text-2',
  // An action that reads like a link, with its icon, such as "Muat ulang".
  text: 'text-accent data-hovered:underline data-hovered:underline-offset-4',
  // What a role may not press: dashed, a lock, disabled.
  locked: 'justify-center rounded-control border border-dashed border-ink bg-range px-5 text-ink data-disabled:cursor-not-allowed',
} as const;

/** The look of the secondary button for an element that is not a Button (a <summary>): same height, border and radius. */
export const SECONDARY_LOOK = `inline-flex min-h-13 w-full cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center gap-2 text-center font-semibold outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data ${BUTTONS.secondary}`;

export type ButtonProps = Omit<AriaButtonProps, 'className'> & {
  /** `link` is the old name of `text`. */
  variant?: keyof typeof BUTTONS | 'link';
  /** `small`: 48 px; the default is 52 px. */
  size?: 'small' | 'default';
  className?: string;
};

export function Button({ variant = 'primary', size = 'default', className = '', children, ...props }: ButtonProps) {
  const kind = variant === 'link' ? 'text' : variant;
  const height = size === 'small' || kind === 'text' ? 'min-h-12' : 'min-h-13';
  return (
    <AriaButton
      {...props}
      isDisabled={props.isDisabled || kind === 'locked'}
      className={`inline-flex ${height} max-w-full cursor-pointer items-center gap-2 text-center font-semibold data-disabled:cursor-default ${FOCUS} ${BUTTONS[kind]} ${className}`}
    >
      {(values) => (
        <>
          {kind === 'locked' ? <LockSimpleIcon /> : null}
          {typeof children === 'function' ? children(values) : children}
        </>
      )}
    </AriaButton>
  );
}

export type LinkProps = Omit<AriaLinkProps, 'className' | 'children'> & {
  children: React.ReactNode;
  /** `action`: a link of its own, 48 px tall, with an arrow when `arrow`. `secondary`: looks like the secondary button. `inline`: in a sentence. */
  variant?: 'action' | 'inline' | 'secondary' | 'primary';
  arrow?: boolean;
  className?: string;
};

export function Link({ variant = 'inline', arrow = false, className = '', children, ...props }: LinkProps) {
  const look =
    variant === 'action'
      ? 'inline-flex min-h-12 items-center gap-2 font-semibold underline underline-offset-4'
      : variant === 'primary'
        ? 'inline-flex min-h-13 items-center justify-center rounded-control bg-data px-5 font-semibold text-paper! no-underline data-hovered:bg-data-strong'
        : variant === 'secondary'
        ? 'inline-flex min-h-13 items-center justify-center rounded-control border border-ink bg-paper px-5 font-semibold text-ink! no-underline data-hovered:bg-surface'
        : 'underline underline-offset-2';
  return (
    <AriaLink {...props} className={`cursor-pointer text-accent data-hovered:decoration-2 ${FOCUS} ${look} ${className}`}>
      {children}
      {arrow ? <ArrowIcon /> : null}
    </AriaLink>
  );
}

const FIELD =
  'rounded-control border border-ink bg-paper px-3 text-ink outline-none placeholder:text-label data-focus-visible:outline-2 data-focus-visible:outline-solid data-focus-visible:outline-data';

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
      <Input placeholder={placeholder} className={`min-h-13 ${FIELD}`} />
    </TextField>
  );
}

/** A note of several lines, such as what to change in a draft. */
export function NoteField({ label, defaultValue, name }: { label: string; defaultValue?: string; name?: string }) {
  return (
    <TextField name={name} defaultValue={defaultValue} className="flex flex-col gap-2">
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
        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-control border border-ink bg-paper text-paper group-data-selected:border-data group-data-selected:bg-data group-data-focus-visible:outline-2 group-data-focus-visible:outline-solid group-data-focus-visible:outline-offset-2 group-data-focus-visible:outline-data"
      >
        <CheckIcon className="size-4" />
      </span>
      <span>{children}</span>
    </AriaCheckbox>
  );
}

/**
 * An on/off control. Aktif = on (data blue), Dijeda = off, locked = dashed with a lock and
 * "Dikunci <nama> (<peran>)" under it: the person may not flip it, and says who may.
 */
export function Switch({
  children,
  locked,
  isDisabled,
  ...props
}: {
  children: React.ReactNode;
  /** Who locked it, e.g. "Hadi (Finance)"; the control is then disabled. */
  locked?: string;
  /** Disabled without a lock caption (a reader who may only look). */
  isDisabled?: boolean;
  isSelected?: boolean;
  defaultSelected?: boolean;
  onChange?: (selected: boolean) => void;
}) {
  const caption = useId();
  return (
    <div className="flex flex-col gap-1">
      <AriaSwitch
        {...props}
        isDisabled={Boolean(locked) || isDisabled}
        aria-describedby={locked ? caption : undefined}
        className={`group inline-flex min-h-12 w-fit max-w-full cursor-pointer items-center gap-3 rounded-control border px-3 text-ink data-disabled:cursor-not-allowed ${locked ? 'border-dashed border-ink bg-range' : 'border-rule bg-paper'} ${FOCUS}`}
      >
        {locked ? <LockSimpleIcon /> : null}
        <span
          aria-hidden="true"
          className="flex h-6 w-11 shrink-0 items-center rounded-pill border-2 border-ink bg-paper p-0.5 group-data-selected:border-data group-data-selected:bg-data"
        >
          <span className="size-4 rounded-pill bg-ink transition-transform group-data-selected:translate-x-5 group-data-selected:bg-paper" />
        </span>
        <span className="font-semibold">{children}</span>
      </AriaSwitch>
      {locked ? (
        <p id={caption} className="type-caption text-label">
          Dikunci {locked}
        </p>
      ) : null}
    </div>
  );
}

/** "Pindah ke...": a list of choices in a popup, 52 px like the buttons. */
export function Select({ label, placeholder = 'Pindah ke...', items }: { label: string; placeholder?: string; items: { id: string; name: string }[] }) {
  return (
    <AriaSelect placeholder={placeholder} className="flex flex-col gap-2">
      <Label className="type-label text-ink">{label}</Label>
      <AriaButton
        className={`flex min-h-13 w-full cursor-pointer items-center justify-between gap-2 rounded-control border border-ink bg-paper px-3 text-left font-semibold text-ink ${FOCUS}`}
      >
        <SelectValue className="min-w-0 truncate data-placeholder:text-text-2" />
        <CaretDownIcon />
      </AriaButton>
      <Popover className="w-(--trigger-width) rounded-control border border-ink bg-paper">
        <ListBox items={items} className="max-h-60 overflow-auto p-1 outline-none">
          {(item) => (
            <ListBoxItem
              id={item.id}
              textValue={item.name}
              className={`flex min-h-12 cursor-pointer items-center rounded-control px-3 font-semibold text-ink data-focused:bg-info-bg data-selected:text-accent ${FOCUS}`}
            >
              {item.name}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </AriaSelect>
  );
}

/** One choice of several: a ring that fills with the data blue. */
export function RadioGroup({ label, options, defaultValue }: { label: string; options: { value: string; label: string }[]; defaultValue?: string }) {
  return (
    <AriaRadioGroup defaultValue={defaultValue} className="flex flex-col gap-1">
      <Label className="type-label text-ink">{label}</Label>
      {options.map((o) => (
        <AriaRadio key={o.value} value={o.value} className={`group flex min-h-12 cursor-pointer items-center gap-3 py-1 ${FOCUS}`}>
          <span
            aria-hidden="true"
            className="flex size-6 shrink-0 items-center justify-center rounded-pill border border-ink bg-paper group-data-selected:border-data group-data-selected:before:size-3 group-data-selected:before:rounded-pill group-data-selected:before:bg-data group-data-focus-visible:outline-2 group-data-focus-visible:outline-solid group-data-focus-visible:outline-offset-2 group-data-focus-visible:outline-data"
          />
          <span>{o.label}</span>
        </AriaRadio>
      ))}
    </AriaRadioGroup>
  );
}
