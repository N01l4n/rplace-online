import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const verSrc = fs.readFileSync(path.join(root, 'src', 'utils', 'version.ts'), 'utf8');
const verMatch = verSrc.match(/APP_BUILD_VERSION\s*=\s*['"]([^'"]+)['"]/);
const buildVer = verMatch?.[1] || '20261226v47';

// Clean dist so gh-pages only deploys lean bundled v47 assets (no orphan ESM files)
if (fs.existsSync(distDir)) {
  fs.rmSync(distDir, { recursive: true, force: true });
}
fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
fs.mkdirSync(path.join(distDir, 'workers'), { recursive: true });
fs.mkdirSync(path.join(distDir, 'styles'), { recursive: true });
fs.mkdirSync(path.join(distDir, 'utils'), { recursive: true });

// 1. Main ES2019 IIFE bundle (React 19 + App bundled locally: ZERO import maps, ZERO esm.sh, works on iOS 13-16 & old Android!)
const appResult = await build({
  entryPoints: [path.join(root, 'src', 'main.tsx')],
  outfile: path.join(distDir, 'assets', 'app.js'),
  bundle: true,
  format: 'iife',
  target: ['es2019', 'safari13', 'chrome75', 'firefox72'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  metafile: true,
});

// 2. Classic standalone Web Worker bundle (ES2019, no { type: 'module' } needed -> works on Safari 10+ & Chrome 40+!)
const workerResult = await build({
  entryPoints: [path.join(root, 'src', 'workers', 'templateWorker.ts')],
  outfile: path.join(distDir, 'workers', 'templateWorker.js'),
  bundle: true,
  format: 'iife',
  target: ['es2019', 'safari13', 'chrome75', 'firefox72'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  metafile: true,
});

// 3. Copy main.css
fs.copyFileSync(path.join(root, 'src', 'styles', 'main.css'), path.join(distDir, 'styles', 'main.css'));

// 4. Write utils/version.js (kept for lightweight monitoring & backward compatibility)
fs.writeFileSync(
  path.join(distDir, 'utils', 'version.js'),
  `export const APP_BUILD_VERSION = '${buildVer}';\n`,
  'utf8'
);

// 5. Write pure ES5 legacy browser detector & load-timeout guard (runs even on ancient Android 5 / iOS 10!)
const bootGuardJs = `(function(){
  function showFallback(title, msg) {
    var root = document.getElementById('root');
    if (!root || root.getAttribute('data-mounted') === '1') return;
    root.innerHTML =
      '<div style="width:100%;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:#0f1115;color:#f3f4f6;padding:24px;text-align:center;font-family:system-ui,-apple-system,sans-serif;box-sizing:border-box;">' +
      '<div style="width:18px;height:18px;border-radius:5px;background:#ff4500;"></div>' +
      '<strong style="font-size:18px;">' + title + '</strong>' +
      '<p style="font-size:13.5px;color:#9ca3af;max-width:360px;margin:0;line-height:1.5;">' + msg + '</p>' +
      '<button type="button" onclick="window.location.reload()" style="background:#ff4500;color:#fff;border:none;border-radius:999px;padding:11px 24px;font-weight:700;font-size:14px;cursor:pointer;">Recharger la page</button>' +
      '</div>';
  }
  var hasCanvas = false;
  try {
    var c = document.createElement('canvas');
    hasCanvas = !!(c && c.getContext && c.getContext('2d'));
  } catch (e) {}
  var hasCore = hasCanvas && typeof Promise === 'function' && typeof fetch === 'function' && typeof Uint8Array === 'function';
  if (!hasCore) {
    showFallback(
      'Navigateur trop ancien',
      'Votre navigateur ne prend pas en charge les fonctions de base requises (Canvas 2D / Fetch / ES6). Mettez à jour Chrome, Safari ou Firefox pour accéder à r/place Online.'
    );
    return;
  }
  window.addEventListener('error', function () {
    setTimeout(function () {
      var r = document.getElementById('root');
      if (r && r.getAttribute('data-mounted') !== '1') {
        showFallback(
          'Chargement interrompu',
          'Le démarrage de la toile a été interrompu (connexion lente ou navigateur ancien). Essayez de recharger ou de désactiver la traduction automatique.'
        );
      }
    }, 1500);
  });
  setTimeout(function () {
    var r = document.getElementById('root');
    if (r && r.getAttribute('data-mounted') !== '1') {
      showFallback(
        'Chargement trop long',
        'La connexion semble très lente ou bloquée. Vérifiez votre réseau puis rechargez la toile.'
      );
    }
  }, 18000);
})();
`;
fs.writeFileSync(path.join(distDir, 'assets', 'boot-guard.js'), bootGuardJs, 'utf8');

// 6. Write dist/index.html (strict CSP script-src 'self', ZERO importmap, ZERO esm.sh, 100vh + 100dvh!)
const indexHtml = `<!doctype html>
<html lang="fr" translate="no" data-theme="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
    <meta name="theme-color" content="#0f1115" />
    <meta name="color-scheme" content="dark light" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="google" content="notranslate" />
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230f1115'/%3E%3Crect x='7' y='7' width='18' height='18' rx='4' fill='%23ff4500'/%3E%3C/svg%3E" />
    <meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex" />
    <meta name="referrer" content="strict-origin-when-cross-origin" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://flagcdn.com; connect-src 'self' https://rplace-online-default-rtdb.europe-west1.firebasedatabase.app https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.country.is; object-src 'none'; base-uri 'self'; form-action 'self';"
    />
    <title>r/place Online | Toile Collaborative 3000×2000</title>
    <meta name="description" content="Toile collaborative multijoueur 3000x2000 de pixel art en temps réel avec 256 couleurs." />
    <link rel="preconnect" href="https://rplace-online-default-rtdb.europe-west1.firebasedatabase.app" crossorigin />
    <link rel="stylesheet" href="./styles/main.css?v=${buildVer}" />
  </head>
  <body class="notranslate">
    <div id="root" class="notranslate">
      <div style="width:100%;height:100vh;height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#0f1115;color:#f3f4f6;font-family:system-ui,-apple-system,sans-serif;">
        <div style="width:16px;height:16px;border-radius:4px;background:#ff4500;"></div>
        <div style="font-weight:800;font-size:16px;">r/place Online</div>
        <div style="font-size:12.5px;color:#9ca3af;">Chargement de la toile 3 000 × 2 000...</div>
      </div>
    </div>
    <script src="./assets/boot-guard.js?v=${buildVer}"></script>
    <script src="./assets/app.js?v=${buildVer}" defer></script>
  </body>
</html>
`;
fs.writeFileSync(path.join(distDir, 'index.html'), indexHtml, 'utf8');

// 7. Write dist/version.json
fs.writeFileSync(path.join(distDir, 'version.json'), `{"version":"${buildVer}"}\n`, 'utf8');

const appKb = (Object.values(appResult.metafile.outputs)[0].bytes / 1024).toFixed(1);
const wkKb = (Object.values(workerResult.metafile.outputs)[0].bytes / 1024).toFixed(1);
console.log(`Built v47 ES2019 bundle (${buildVer}): app.js=${appKb} KB, templateWorker.js=${wkKb} KB (0 import maps, 0 esm.sh)`);
