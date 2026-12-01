import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PALETTE } from '../../src/render/models/palette.ts';

// UI may not import render, so the HUD's gold is a CSS twin of PALETTE.gold (#209). This keeps the two from drifting.
describe('gold colour', () => {
  it('matches between the HUD (--ui-gold) and the world bounty text (PALETTE.gold)', () => {
    const css = readFileSync(join(import.meta.dirname, '../../src/ui/styles.css'), 'utf8');
    const match = /--ui-gold:\s*#([0-9a-f]{6})\s*;/i.exec(css);
    expect(match, '--ui-gold as a 6-digit hex in src/ui/styles.css').not.toBeNull();
    expect(Number.parseInt(match?.[1] ?? '', 16)).toBe(PALETTE.gold);
  });
});
