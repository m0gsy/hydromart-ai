'use client';

// The Akrab shell around every internal page (Desain Akrab, PDF pages 7, 8, 21). Desktop (container >= 64rem):
// a white header with the horizontal logo and the date, the seven tabs, and under the active tab a row of its
// sub-pages. Phone: a blue header (mark in a white box or a back arrow, title, subtitle, menu button), and a fixed
// bottom bar of five buttons. It brings its own `@container`. What each tab and button is, and which one is
// active, comes from lib/nav.ts; the sign-in's state (role, CRM access, the Inbox number) is asked of
// /api/nav-state once per page, unless the caller already has it.
import { useEffect, useId, useState } from 'react';
import { Button, Disclosure, DisclosurePanel, Link } from 'react-aria-components';

import { roleName } from '@/lib/role-name';
import { activeSub, barFor, hasSearch, barOf, navFor, tabOf, type IconName, type NavFlags } from '@/lib/nav';
import { tanggalHeader } from '@/lib/read/format';

import { Chip } from './data-state';
import {
  ArrowLeftIcon,
  ChatCircleTextIcon,
  FileTextIcon,
  HandshakeIcon,
  HouseIcon,
  ListIcon,
  MagnifyingGlassIcon,
  MonitorPlayIcon,
  StorefrontIcon,
  TrayIcon,
  UsersThreeIcon,
} from './icons';
import { usePathname } from './pathname';
import { FOCUS } from './ui';

export const ICON: Record<IconName, (p: { className?: string }) => React.ReactElement> = {
  house: HouseIcon,
  storefront: StorefrontIcon,
  handshake: HandshakeIcon,
  tray: TrayIcon,
  'users-three': UsersThreeIcon,
  'monitor-play': MonitorPlayIcon,
  'file-text': FileTextIcon,
  'chat-circle-text': ChatCircleTextIcon,
};


type NavState = { role: string | null; crm: 'full' | 'aggregate' | 'none' | null; inbox: number | null };
const UNKNOWN: NavState = { role: null, crm: null, inbox: null };

function useNavState(skip: boolean): NavState {
  const [state, setState] = useState<NavState>(UNKNOWN);
  useEffect(() => {
    if (skip) return;
    let gone = false;
    fetch('/api/nav-state', { credentials: 'same-origin', redirect: 'manual' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Partial<NavState> | null) => {
        if (gone || !j || typeof j !== 'object') return;
        setState({
          role: typeof j.role === 'string' ? j.role : null,
          crm: j.crm === 'full' || j.crm === 'aggregate' || j.crm === 'none' ? j.crm : null,
          inbox: typeof j.inbox === 'number' && Number.isInteger(j.inbox) && j.inbox >= 0 ? j.inbox : null,
        });
      })
      .catch(() => undefined); // not known: no number, no extra tab
    return () => {
      gone = true;
    };
  }, [skip]);
  return state;
}

/** A white box holding the mark; its padding is the logo's clear space (--hm-logo-clear). */
function MarkBox() {
  return (
    <span className="flex size-12 shrink-0 items-center justify-center rounded-control bg-paper p-(--hm-logo-clear)">
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed local PNG pair, nothing for the image optimizer to do */}
      <img src="/brand/hydromart-mark.png" srcSet="/brand/hydromart-mark.png 1x, /brand/hydromart-mark@2x.png 2x" width={30} height={38} alt="HYDROMART" className="h-8 w-auto" />
    </span>
  );
}

/** The header's search: a GET form to /cari. In a sample (the kit) it is shown but inert, like the kit's other controls. */
function SearchBox({ inert, label, className = '' }: { inert: boolean; /** Unique on the page: a landmark's name (the header and the menu each hold one, and so does each kit preview). */ label: string; className?: string }) {
  const id = useId();
  return (
    <form action="/cari" method="get" role="search" aria-label={label} className={`relative ${className}`} onSubmit={inert ? (e) => e.preventDefault() : undefined}>
      <label htmlFor={id} className="sr-only">
        Cari
      </label>
      <input
        id={id}
        type="search"
        name="q"
        minLength={2}
        maxLength={80}
        disabled={inert}
        placeholder="Cari agen, depot, atau calon mitra"
        className="min-h-12 w-full rounded-control border border-ink bg-paper pl-10 pr-3 text-ink outline-none placeholder:text-label focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-data"
      />
      <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-text-2" />
    </form>
  );
}

function TabIcon({ name, className }: { name: IconName; className: string }) {
  const Icon = ICON[name];
  return <Icon className={className} />;
}

export function Shell({
  title,
  subtitle,
  now,
  back,
  showRole = false,
  role,
  sample = false,
  flags,
  crm,
  inbox,
  path,
  embedded = false,
  navLabel = 'Bagian',
  children,
}: {
  /** The phone header's title: the page or section. */
  title: string;
  /** Under the title; default the date. */
  subtitle?: string;
  /** The page's time, from the server (never Date.now() here: server and client must print the same date). */
  now: number;
  /** A detail page: the phone header shows an arrow to here instead of the mark. */
  back?: { href: string; label: string };
  /** Show "Dilihat sebagai <peran>". */
  showRole?: boolean;
  /** The signed-in role, when the page already has it; else it is asked of /api/nav-state. */
  role?: string;
  /** Marks the page's numbers as examples (only /kit). */
  sample?: boolean;
  /** What the env switches on (navEnv()). */
  flags: Omit<NavFlags, 'crm'>;
  /** CRM access when the page already has it; else /api/nav-state says. */
  crm?: NavFlags['crm'];
  /** The Inbox number when the caller knows it; `null` = unknown. */
  inbox?: number | null;
  /** The path to treat as current (the kit's previews); default the browser's. */
  path?: string;
  /** In a framed preview: the bottom bar sits in the frame instead of the window's edge, and nothing is fetched. */
  embedded?: boolean;
  /** Unique on the page, since a page may hold more than one shell (the kit does). */
  navLabel?: string;
  children: React.ReactNode;
}) {
  const here = usePathname();
  const current = path ?? here ?? '';
  const known = useNavState(embedded || sample === true || (crm !== undefined && role !== undefined && inbox !== undefined));
  const all: NavFlags = { ...flags, crm: crm ?? known.crm ?? 'full' };
  const tabs = navFor(all);
  const bar = barFor(all);
  const tab = tabs.find((t) => t.id === tabOf(current));
  const barNow = barOf(current);
  const subs = tab && tab.subs.length > 1 ? tab.subs : [];
  const sub = tab ? activeSub(tab, current) : null;
  const count = inbox !== undefined ? inbox : known.inbox;
  const who = role ?? known.role;
  const search = hasSearch(current);
  const inert = sample === true;
  const Main = embedded ? 'div' : 'main'; // a framed preview is not the page's main landmark

  const bottom = (
    <nav
      aria-label={`${navLabel}, menu bawah`}
      className={`flex h-16 border-t border-rule bg-paper ${embedded ? '@min-[64rem]:hidden' : 'fixed inset-x-0 bottom-0 z-10 min-[64rem]:hidden'}`}
    >
      {bar.map((b) => {
        const on = b.id === barNow;
        return (
          <Link
            key={b.id}
            href={b.href}
            aria-current={on ? 'page' : undefined}
            className={`flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 ${FOCUS} ${on ? 'font-bold text-accent' : 'font-semibold text-ink'}`}
          >
            <TabIcon name={b.icon} className="size-6" />
            <span className="type-label block w-full truncate text-center tabular-nums">{b.id === 'inbox' && count !== null && count !== undefined ? `Inbox (${count})` : b.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  // overflow-x-clip: a stray few-pixel overflow (a nowrap chart label) must never widen the page; on a
  // phone it widens the layout viewport, and the fixed bottom bar with it (measured: 394 px body -> a 770 px bar).
  return (
    <>
      <div className={`@container overflow-x-clip bg-surface ${embedded ? '' : 'min-h-screen'}`}>
        <header>
          <div className="hidden border-b border-rule bg-paper @min-[64rem]:block">
            <div className="flex items-center justify-between px-8 pt-3">
              <Link href="/" className={`inline-flex cursor-pointer rounded-control ${FOCUS}`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- see MarkBox */}
                <img src="/brand/hydromart-horizontal.png" srcSet="/brand/hydromart-horizontal.png 1x, /brand/hydromart-horizontal@2x.png 2x" width={234} height={40} alt="HYDROMART" />
              </Link>
              {search ? <SearchBox inert={inert} label={`${navLabel}, cari`} className="mx-6 max-w-md flex-1" /> : null}
              <p className="type-caption text-text-2">{tanggalHeader(now)}</p>
            </div>
            <nav aria-label={navLabel} className="mt-1 px-8">
              <ul className="flex flex-wrap gap-x-6">
                {tabs.map((t) => {
                  const on = t.id === tab?.id;
                  return (
                    <li key={t.id}>
                      <Link
                        href={t.href}
                        aria-current={on ? 'page' : undefined}
                        className={`inline-flex min-h-12 cursor-pointer items-center gap-2 border-b-[3px] px-1 ${FOCUS} ${on ? 'border-accent font-bold text-accent' : 'border-transparent font-semibold text-ink data-hovered:text-accent'}`}
                      >
                        <TabIcon name={t.icon} className="size-5" />
                        {t.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
            {subs.length > 0 ? (
              <nav aria-label={navLabel === "Bagian" ? `${tab?.label}, halaman` : `${navLabel}, halaman`} className="border-t border-rule bg-surface px-8">
                <ul className="flex flex-wrap gap-x-5">
                  {subs.map((s) => (
                    <li key={s.href}>
                      <Link
                        href={s.href}
                        aria-current={s.href === sub ? 'page' : undefined}
                        className={`type-caption inline-flex min-h-12 cursor-pointer items-center ${FOCUS} ${s.href === sub ? 'font-bold text-accent underline underline-offset-4' : 'text-ink data-hovered:underline'}`}
                      >
                        {s.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ) : null}
          </div>

          <Disclosure className="bg-data text-paper @min-[64rem]:hidden">
            <div className="flex items-center gap-3 px-4 py-3">
              {back ? (
                <Link
                  href={back.href}
                  aria-label={back.label}
                  className={`flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-control border border-paper text-paper ${FOCUS}`}
                >
                  <ArrowLeftIcon className="size-6" />
                </Link>
              ) : (
                <MarkBox />
              )}
              <div className="min-w-0 flex-1">
                <p className="type-h3 truncate [font-weight:800]">{title}</p>
                <p className="type-caption truncate">{subtitle ?? tanggalHeader(now)}</p>
              </div>
              <Button
                slot="trigger"
                aria-label="Menu"
                className={`flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-control border border-paper text-paper ${FOCUS}`}
              >
                <ListIcon className="size-6" />
              </Button>
            </div>
            <DisclosurePanel>
              <nav aria-label={`${navLabel}, menu`} className="bg-paper px-4 pb-2 text-ink">
                {search ? <SearchBox inert={inert} label={`${navLabel}, cari di menu`} className="py-2" /> : null}
                <ul>
                  {tabs.map((t) => {
                    const on = t.id === tab?.id;
                    return (
                      <li key={t.id} className="border-b border-rule last:border-b-0">
                        <Link href={t.href} aria-current={on ? 'page' : undefined} className={`flex min-h-12 cursor-pointer items-center gap-3 font-bold ${FOCUS} ${on ? 'text-accent' : ''}`}>
                          <TabIcon name={t.icon} className="size-5" />
                          {t.label}
                        </Link>
                        {t.subs.length > 1 ? (
                          <ul className="mb-2 ml-8">
                            {t.subs.map((s) => {
                              const here = on && s.href === sub;
                              return (
                                <li key={s.href}>
                                  <Link href={s.href} aria-current={here ? 'page' : undefined} className={`flex min-h-12 cursor-pointer items-center ${FOCUS} ${here ? 'font-bold text-accent' : 'font-medium'}`}>
                                    {s.label}
                                  </Link>
                                </li>
                              );
                            })}
                          </ul>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </nav>
            </DisclosurePanel>
          </Disclosure>
        </header>

        <Main className={`min-w-0 max-w-full px-4 pt-4 @min-[64rem]:px-8 @min-[64rem]:pb-4 ${embedded ? 'pb-4' : 'pb-24'}`}>
          {(showRole && who) || sample ? (
            <div className="flex flex-wrap justify-end gap-2">
              {showRole && who ? <Chip kind="plain">Dilihat sebagai {roleName(who)}</Chip> : null}
              {sample ? <Chip kind="plain">Data contoh</Chip> : null}
            </div>
          ) : null}
          {children}
        </Main>
        {embedded ? bottom : null}
      </div>
      {embedded ? null : bottom}
    </>
  );
}
