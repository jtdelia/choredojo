import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..');
const STATIC_DIR = resolve(REPO_ROOT, 'static');
const APP_HTML_PATH = resolve(REPO_ROOT, 'src', 'app.html');
const MANIFEST_PATH = resolve(STATIC_DIR, 'manifest.webmanifest');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface WebAppManifest {
  id: string;
  name: string;
  short_name: string;
  description: string;
  start_url: string;
  scope: string;
  display: string;
  orientation?: string;
  background_color: string;
  theme_color: string;
  icons: ManifestIcon[];
}

function readPngDimensions(filePath: string): { width: number; height: number } {
  const bytes = readFileSync(filePath);
  expect(bytes.length, `${filePath} should be a valid PNG`).toBeGreaterThanOrEqual(24);
  expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE), `${filePath} must start with PNG magic`).toBe(
    true
  );
  expect(bytes.subarray(12, 16).toString('ascii'), `${filePath} must have IHDR chunk`).toBe('IHDR');

  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20)
  };
}

describe('PWA manifest, icons, and app.html shell metadata', () => {
  it('serves a valid installable web app manifest with required fields and icon purposes', () => {
    const raw = readFileSync(MANIFEST_PATH, 'utf8');
    const manifest = JSON.parse(raw) as WebAppManifest;

    expect(manifest.id).toBe('/');
    expect(manifest.name).toBe('ChoreDojo');
    expect(manifest.short_name).toBe('ChoreDojo');
    expect(manifest.description.length).toBeGreaterThan(0);
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.background_color).toBe('#f7f6f3');
    expect(manifest.theme_color).toBe('#f7f6f3');

    const icon192 = manifest.icons.find(
      (icon) => icon.sizes === '192x192' && icon.type === 'image/png' && icon.purpose === 'any'
    );
    const icon512 = manifest.icons.find(
      (icon) => icon.sizes === '512x512' && icon.type === 'image/png' && icon.purpose === 'any'
    );
    const maskable192 = manifest.icons.find(
      (icon) => icon.sizes === '192x192' && icon.type === 'image/png' && icon.purpose === 'maskable'
    );
    const maskable512 = manifest.icons.find(
      (icon) => icon.sizes === '512x512' && icon.type === 'image/png' && icon.purpose === 'maskable'
    );

    expect(icon192).toBeDefined();
    expect(icon512).toBeDefined();
    expect(maskable192).toBeDefined();
    expect(maskable512).toBeDefined();
  });

  it('provides valid PNG icons matching every declared dimension including Apple touch icon', () => {
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as WebAppManifest;

    for (const icon of manifest.icons) {
      expect(icon.src.startsWith('/')).toBe(true);
      const filePath = resolve(STATIC_DIR, icon.src.slice(1));

      if (icon.type === 'image/png') {
        const match = /^(\d+)x(\d+)$/.exec(icon.sizes);
        expect(match, `Icon ${icon.src} should have WxH sizes`).not.toBeNull();
        const expectedWidth = Number(match![1]);
        const expectedHeight = Number(match![2]);
        expect(readPngDimensions(filePath)).toEqual({
          width: expectedWidth,
          height: expectedHeight
        });
      } else {
        expect(readFileSync(filePath, 'utf8')).toContain('<svg');
      }
    }

    const appleTouchIconPath = resolve(STATIC_DIR, 'apple-touch-icon.png');
    expect(readPngDimensions(appleTouchIconPath)).toEqual({ width: 180, height: 180 });
  });

  it('links manifest, icons, iOS standalone meta tags, and light/dark theme colors in src/app.html', () => {
    const html = readFileSync(APP_HTML_PATH, 'utf8');

    expect(html).toMatch(/<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"\s*\/>/);
    expect(html).toMatch(
      /<link\s+rel="apple-touch-icon"\s+sizes="180x180"\s+href="\/apple-touch-icon\.png"\s*\/>/
    );
    expect(html).toMatch(
      /<link\s+rel="icon"\s+type="image\/png"\s+sizes="192x192"\s+href="\/icons\/icon-192\.png"\s*\/>/
    );
    expect(html).toMatch(
      /<link\s+rel="icon"\s+type="image\/svg\+xml"\s+href="\/favicon\.svg"\s*\/>/
    );

    expect(html).toMatch(/<meta\s+name="application-name"\s+content="ChoreDojo"\s*\/>/);
    expect(html).toMatch(/<meta\s+name="mobile-web-app-capable"\s+content="yes"\s*\/>/);
    expect(html).toMatch(/<meta\s+name="apple-mobile-web-app-capable"\s+content="yes"\s*\/>/);
    expect(html).toMatch(/<meta\s+name="apple-mobile-web-app-title"\s+content="ChoreDojo"\s*\/>/);
    expect(html).toMatch(
      /<meta\s+name="apple-mobile-web-app-status-bar-style"\s+content="default"\s*\/>/
    );

    expect(html).toMatch(
      /<meta\s+name="theme-color"\s+media="\(prefers-color-scheme:\s*light\)"\s+content="#f7f6f3"\s*\/>/
    );
    expect(html).toMatch(
      /<meta\s+name="theme-color"\s+media="\(prefers-color-scheme:\s*dark\)"\s+content="#111214"\s*\/>/
    );
  });

  it('wires SvelteKit service worker entry point to $service-worker static assets and policy handlers', () => {
    const swPath = resolve(REPO_ROOT, 'src', 'service-worker.ts');
    const source = readFileSync(swPath, 'utf8');

    expect(source).toContain("from '$service-worker'");
    expect(source).toContain('createServiceWorkerHandlers');
    expect(source).toContain('...build, ...files');
    expect(source).not.toContain('indexedDB');
  });
});
