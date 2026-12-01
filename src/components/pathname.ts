// The browser's current path, for the shell's active tab. Its own module so vitest.setup.ts can stand in for it:
// page tests mock next/navigation for redirect() alone, and a page rendered there has no router to ask.
export { usePathname } from 'next/navigation';
