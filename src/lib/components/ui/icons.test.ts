import { describe, expect, it } from 'vitest';
import { DEFAULT_CHORE_ICONS, resolveChoreIcon, type ChoreIconOption } from './icons';

describe('ui/icons', () => {
  it('resolves a known curated icon id to an svg variant', () => {
    const first = DEFAULT_CHORE_ICONS[0];
    expect(first).toBeDefined();

    const resolved = resolveChoreIcon(first.id);
    expect(resolved).toEqual({ kind: 'svg', option: first });
  });

  it('prefers caller-supplied icon options over the built-in fallback list', () => {
    const custom: readonly ChoreIconOption[] = [
      {
        id: 'vacuum',
        label: 'Vacuum',
        viewBox: '0 0 24 24',
        paths: ['M4 18h16']
      }
    ];

    expect(resolveChoreIcon('vacuum', custom)).toEqual({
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
