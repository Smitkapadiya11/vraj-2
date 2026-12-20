/**
 * Version stamp for files in public/. Before, every file carried the build time (?v=<build>), so each deploy made every
 * returning visitor download all models and textures again. Now each folder carries a hash of its own contents
 * (vite.config.ts): a deploy that doesn't touch a folder leaves its files in the visitor's cache.
 */
declare const __ASSET_V__: Record<string, string>;
const DIRS = Object.keys(__ASSET_V__).sort((a, b) => b.length - a.length);
export const verOf = (u: string) => {
  const p = u.replace(/^\.?\//, '');
  const d = DIRS.find((x) => p.startsWith(x + '/'));
  return d ? __ASSET_V__[d] : __BUILD__;
};
export const ver = (u: string) => `${u}?v=${verOf(u)}`;
