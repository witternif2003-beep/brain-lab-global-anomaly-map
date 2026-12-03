import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('3 Pillars nav label strobes below 3 flashes/s and respects reduced motion', () => {
  const nav = readFileSync(new URL('../../components/Navbar.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../../app/globals.css', import.meta.url), 'utf8');
  assert.match(nav, /href: "\/three-pillars", label: "3 Pillars", icon: Target, strobe: true/);
  assert.equal((nav.match(/nav-strobe/g) ?? []).length, 2);
  const secs = Number(/\.nav-strobe \{[^}]*animation: nav-strobe ([\d.]+)s/.exec(css)?.[1]);
  assert.ok(secs >= 1 / 3, `cycle ${secs}s must be at least 0.33 s`);
  assert.match(css, /@layer theme \{\s*@media \(prefers-reduced-motion: reduce\) \{\s*\.nav-strobe \{ animation-duration: 2\.4s !important; animation-iteration-count: infinite !important/);
  assert.match(css, /#ffff00/);
});
