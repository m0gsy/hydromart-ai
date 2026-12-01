'use client';

// The Command Center masthead: title, sections and the source line, closed by the double rule
// (line.masthead). Below 64 rem of its container it folds to the section name and a menu
// button that opens the same sections. Needs an `@container` ancestor, as every screen has.
import { Button, Disclosure, DisclosurePanel, Link } from 'react-aria-components';

import { Chip } from './data-state';
import { MenuIcon } from './icons';
import { FOCUS } from './ui';

export type NavItem = { label: string; href: string };

function NavList({ items, current, column = false }: { items: NavItem[]; current: string; column?: boolean }) {
  return (
    <ul className={column ? 'flex flex-col' : 'flex flex-wrap gap-x-6'}>
      {items.map((item) => {
        const here = item.label === current;
        return (
          <li key={item.label}>
            <Link
              href={item.href}
              aria-current={here ? 'page' : undefined}
              className={`inline-flex min-h-12 cursor-pointer items-center underline-offset-4 ${FOCUS} ${here ? 'font-semibold text-accent underline' : 'text-ink data-hovered:underline'}`}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function Masthead({
  section,
  items,
  meta,
  metaShort,
  navLabel,
  sample = false,
}: {
  /** The current section, as named in `items`. */
  section: string;
  items: NavItem[];
  /** The full date, data time and source line. */
  meta: string;
  metaShort: string;
  /** Unique on the page, since a page may hold more than one masthead (the kit does). */
  navLabel: string;
  /** Marks the page's numbers as examples. */
  sample?: boolean;
}) {
  return (
    <header className="border-b-[3px] border-double border-ink pb-3">
      <div className="hidden @min-[64rem]:block">
        <div className="flex items-center gap-x-8">
          <p className="type-h3">Command Center</p>
          <nav aria-label={navLabel}>
            <NavList items={items} current={section} />
          </nav>
          {sample ? (
            <span className="ml-auto">
              <Chip kind="plain">Data contoh</Chip>
            </span>
          ) : null}
        </div>
        <p className="type-caption mt-1 text-text-2">{meta}</p>
      </div>
      <Disclosure className="@min-[64rem]:hidden">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="type-h3">{section}</p>
            <p className="type-caption text-text-2">{metaShort}</p>
          </div>
          <Button
            slot="trigger"
            aria-label="Menu bagian"
            className={`flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-hm border border-rule text-ink ${FOCUS}`}
          >
            <MenuIcon className="size-5" />
          </Button>
        </div>
        <DisclosurePanel>
          <nav aria-label={`${navLabel}, menu`} className="mt-2 border-t border-rule">
            <NavList items={items} current={section} column />
          </nav>
        </DisclosurePanel>
      </Disclosure>
    </header>
  );
}
