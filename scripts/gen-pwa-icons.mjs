// Renders the app icons from SVG sources, so they can be regenerated on
// demand. Run: npm run icons:pwa
//
// - public/icons/icon-{192,512}.png are referenced by public/manifest.json and
//   match the browser-tab favicon (src/app/icon.svg): a </> glyph in brand
//   colors, with rounded corners for Android/PWA use.
// - src/app/apple-icon.png is picked up by Next.js's apple-icon file
//   convention, which emits <link rel="apple-touch-icon">. iOS uses it for the
//   Home Screen icon when you add the site to Home Screen in Safari.
import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "public", "icons");
const appDir = join(root, "src", "app");

// 512x512 source. The glyph (32-space, centered at 16,16) is scaled up and
// centered, leaving ~25% margin on each side for the maskable safe zone.
// Colors follow the app tokens: --bark (#2563eb) square, white + --sun (#fbbf24)
// glyph — same mark as the browser-tab favicon (src/app/icon.svg).
const svg = `<svg width="512" height="512" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
  <rect width="512" height="512" rx="96" fill="#2563eb"/>
  <g transform="translate(256 256) scale(12) translate(-16 -16)" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 10.5 7 16l5 5.5" stroke="#fff" stroke-width="2.4"/>
    <path d="M20 10.5 25 16l-5 5.5" stroke="#fff" stroke-width="2.4"/>
    <path d="M18.5 10.5 13.5 21.5" stroke="#fbbf24" stroke-width="2.4"/>
  </g>
</svg>`;

// Apple touch icon: 180x180 (iPhone Home Screen @3x). Full-bleed square with
// no rounded corners or alpha — iOS applies its own squircle mask and would
// otherwise fill transparent corners with black. The glyph is slightly larger
// than the PWA version because iOS does not crop to a maskable safe zone.
const appleSvg = `<svg width="180" height="180" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
  <rect width="512" height="512" fill="#2563eb"/>
  <g transform="translate(256 256) scale(13.5) translate(-16 -16)" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 10.5 7 16l5 5.5" stroke="#fff" stroke-width="2.4"/>
    <path d="M20 10.5 25 16l-5 5.5" stroke="#fff" stroke-width="2.4"/>
    <path d="M18.5 10.5 13.5 21.5" stroke="#fbbf24" stroke-width="2.4"/>
  </g>
</svg>`;

await mkdir(outDir, { recursive: true });
for (const size of [192, 512]) {
  const out = join(outDir, `icon-${size}.png`);
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(out);
  console.log(`✓ ${out}`);
}

const appleOut = join(appDir, "apple-icon.png");
await sharp(Buffer.from(appleSvg))
  .flatten({ background: "#2563eb" })
  .removeAlpha()
  .png()
  .toFile(appleOut);
console.log(`✓ ${appleOut}`);
console.log("PWA and Apple touch icons generated.");
