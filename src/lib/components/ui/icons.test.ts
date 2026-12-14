import { describe, expect, it } from 'vitest';
import { CURATED_ICON_IDS } from '$lib/icons';
import { DEFAULT_CHORE_ICONS, resolveChoreIcon, type ChoreIconOption } from './icons';

describe('ui/icons', () => {
  it('exposes the full curated icon catalog with SVG paths for every icon ID', () => {
    expect(DEFAULT_CHORE_ICONS).toHaveLength(CURATED_ICON_IDS.length);
    expect(DEFAULT_CHORE_ICONS.map((icon) => icon.id)).toEqual([...CURATED_ICON_IDS]);

    for (const id of CURATED_ICON_IDS) {
      const resolved = resolveChoreIcon(id);
      expect(resolved.kind, `Expected "${id}" to resolve to an SVG icon`).toBe('svg');
      if (resolved.kind === 'svg') {
        expect(resolved.option.id).toBe(id);
        expect(resolved.option.paths.length).toBeGreaterThan(0);
      }
    }
  });

  it('prefers caller-supplied icon options over the built-in catalog', () => {
    const custom: readonly ChoreIconOption[] = [
      {
        id: 'custom-mop',
        label: 'Custom mop',
        viewBox: '0 0 24 24',
        paths: ['M4 18h16']
      }
    ];

    expect(resolveChoreIcon('custom-mop', custom)).toEqual({
      kind: 'svg',
      option: custom[0]
    });
  });

  it('falls back cleanly to an emoji variant for emoji strings and empty input', () => {
    expect(resolveChoreIcon('🧹')).toEqual({ kind: 'emoji', value: '🧹' });
    expect(resolveChoreIcon('  🐶  ')).toEqual({ kind: 'emoji', value: '🐶' });
    expect(resolveChoreIcon('   ')).toEqual({ kind: 'emoji', value: '✨' });
  });
});
