import fs from 'node:fs';
import path from 'node:path';

const targetDir = process.argv[2] || './dist';
let cacheBust = process.argv[3] || '';
if (!cacheBust) {
  try {
    const verSrc = fs.readFileSync(path.resolve('./src/utils/version.ts'), 'utf8');
    const match = verSrc.match(/APP_BUILD_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (match?.[1]) cacheBust = match[1];
  } catch {
    // ignore
  }
}

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.name.endsWith('.js')) {
      let src = fs.readFileSync(full, 'utf8');
      src = src.replace(/(from\s+['"])(\.\.?\/[^'"]+)(['"])/g, (m, a, rel, c) => {
        if (rel.endsWith('.css')) return m;
        let out = rel;
        if (!out.endsWith('.js')) {
          const resolved = path.resolve(path.dirname(full), rel);
          out = fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()
            ? `${rel}/index.js`
            : `${rel}.js`;
        }
        return `${a}${out}${cacheBust ? `?v=${cacheBust}` : ''}${c}`;
      });
      fs.writeFileSync(full, src, 'utf8');
    }
  }
}

walk(targetDir);
const srcCss = path.resolve('./src/styles/main.css');
const dstCssDir = path.resolve(targetDir, 'styles');
if (fs.existsSync(srcCss)) {
  fs.mkdirSync(dstCssDir, { recursive: true });
  fs.copyFileSync(srcCss, path.join(dstCssDir, 'main.css'));
}
console.log(`Rewrote relative ESM imports and copied CSS in ${targetDir}${cacheBust ? ` (v=${cacheBust})` : ''}`);
