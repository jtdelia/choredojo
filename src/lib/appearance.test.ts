import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCENT_COLOR_IDS, ACCENT_PALETTE, getAccentColor } from './appearance';

const APP_CSS_PATH = path.resolve(process.cwd(), 'src/app.css');

describe('per-kid accent CSS custom properties in src/app.css', () => {
  it('defines light and dark [data-accent] blocks for every curated accent color', () => {
    const css = readFileSync(APP_CSS_PATH, 'utf8');
    const darkMediaIndex = css.indexOf('@media (prefers-color-scheme: dark)');
    expect(darkMediaIndex).toBeGreaterThan(-1);

    const lightSection = css.slice(0, darkMediaIndex);
    const darkSection = css.slice(darkMediaIndex);

    expect(ACCENT_PALETTE).toHaveLength(ACCENT_COLOR_IDS.length);

    for (const id of ACCENT_COLOR_IDS) {
      const def = getAccentColor(id);

      const lightSelector = `[data-accent='${id}']`;
      const lightStart = lightSection.indexOf(lightSelector);
      expect(lightStart, `Missing light ${lightSelector} block in src/app.css`).toBeGreaterThan(-1);
      const lightEnd = lightSection.indexOf('}', lightStart);
      const lightBlock = lightSection.slice(lightStart, lightEnd + 1);

      expect(lightBlock).toContain(`--accent: ${def.light.accent};`);
      expect(lightBlock).toContain(`--accent-strong: ${def.light.accentStrong};`);
      expect(lightBlock).toContain(`--accent-soft: ${def.light.accentSoft};`);
      expect(lightBlock).toContain(`--on-accent: ${def.light.onAccent};`);

      const darkStart = darkSection.indexOf(lightSelector);
      expect(darkStart, `Missing dark ${lightSelector} block in src/app.css`).toBeGreaterThan(-1);
      const darkEnd = darkSection.indexOf('}', darkStart);
      const darkBlock = darkSection.slice(darkStart, darkEnd + 1);

      expect(darkBlock).toContain(`--accent: ${def.dark.accent};`);
      expect(darkBlock).toContain(`--accent-strong: ${def.dark.accentStrong};`);
      expect(darkBlock).toContain(`--accent-soft: ${def.dark.accentSoft};`);
      expect(darkBlock).toContain(`--on-accent: ${def.dark.onAccent};`);
    }
  });
});
