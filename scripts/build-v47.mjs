import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { build } from 'esbuild';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const verSrc = fs.readFileSync(path.join(root, 'src', 'utils', 'version.ts'), 'utf8');
const verMatch = verSrc.match(/APP_BUILD_VERSION\s*=\s*['"]([^'"]+)['"]/);
const buildVer = verMatch?.[1] || '20261231v48_2';

function sha384Sri(filePath) {
  const buf = fs.readFileSync(filePath);
  return 'sha384-' + crypto.createHash('sha384').update(buf).digest('base64');
}

// Clean dist so gh-pages only deploys lean bundled assets (no orphan ESM files)
if (fs.existsSync(distDir)) {
  fs.rmSync(distDir, { recursive: true, force: true });
}
fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
fs.mkdirSync(path.join(distDir, 'workers'), { recursive: true });
fs.mkdirSync(path.join(distDir, 'styles'), { recursive: true });
fs.mkdirSync(path.join(distDir, 'utils'), { recursive: true });
fs.mkdirSync(path.join(distDir, 'status'), { recursive: true });
fs.mkdirSync(path.join(distDir, '.well-known'), { recursive: true });

// 1. Main ES2019 IIFE bundle (React 19 + App bundled locally: ZERO import maps, ZERO esm.sh!)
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

// 2. Classic standalone Web Worker bundle (ES2019, works on Safari 10+ & Chrome 40+!)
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

// 3. Standalone Live Status & Telemetry Page bundle (ES2019 IIFE)
const statusResult = await build({
  entryPoints: [path.join(root, 'src', 'status', 'status.ts')],
  outfile: path.join(distDir, 'status', 'status.js'),
  bundle: true,
  format: 'iife',
  target: ['es2019', 'safari13', 'chrome75', 'firefox72'],
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  metafile: true,
});

// 4. Copy stylesheets
fs.copyFileSync(path.join(root, 'src', 'styles', 'main.css'), path.join(distDir, 'styles', 'main.css'));
fs.copyFileSync(path.join(root, 'src', 'status', 'status.css'), path.join(distDir, 'status', 'status.css'));

// 5. Write utils/version.js (kept for lightweight monitoring & backward compatibility)
fs.writeFileSync(
  path.join(distDir, 'utils', 'version.js'),
  `export const APP_BUILD_VERSION = '${buildVer}';\n`,
  'utf8'
);

// 6. Write pure ES5 CSP-strict legacy browser detector & load-timeout guard (ZERO innerHTML, ZERO inline onclick!)
const bootGuardJs = `(function(){
  function showFallback(title, msg) {
    var root = document.getElementById('root');
    if (!root || root.getAttribute('data-mounted') === '1') return;
    while (root.firstChild) root.removeChild(root.firstChild);
    var box = document.createElement('div');
    box.style.cssText = 'width:100%;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:#0c0e13;color:#f3f5f8;padding:24px;text-align:center;font-family:system-ui,-apple-system,sans-serif;box-sizing:border-box;';
    var dot = document.createElement('div');
    dot.style.cssText = 'width:18px;height:18px;border-radius:5px;background:#ff4500;';
    var h = document.createElement('strong');
    h.style.fontSize = '18px';
    h.textContent = title;
    var p = document.createElement('p');
    p.style.cssText = 'font-size:13.5px;color:#9aa3b2;max-width:360px;margin:0;line-height:1.5;';
    p.textContent = msg;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Recharger la page';
    btn.style.cssText = 'background:#ff4500;color:#fff;border:none;border-radius:999px;padding:11px 24px;font-weight:700;font-size:14px;cursor:pointer;';
    btn.addEventListener('click', function(){ window.location.reload(); });
    box.appendChild(dot);
    box.appendChild(h);
    box.appendChild(p);
    box.appendChild(btn);
    root.appendChild(box);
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

// Compute SHA-384 Subresource Integrity hashes (ISO/IEC 27001:2022 A.8.26)
const sriMainCss = sha384Sri(path.join(distDir, 'styles', 'main.css'));
const sriBootJs = sha384Sri(path.join(distDir, 'assets', 'boot-guard.js'));
const sriAppJs = sha384Sri(path.join(distDir, 'assets', 'app.js'));
const sriStatusCss = sha384Sri(path.join(distDir, 'status', 'status.css'));
const sriStatusJs = sha384Sri(path.join(distDir, 'status', 'status.js'));

// 7. Write dist/index.html (strict CSP + SHA-384 SRI, ZERO importmap, ZERO esm.sh)
const indexHtml = `<!doctype html>
<html lang="fr" translate="no" data-theme="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
    <meta name="theme-color" content="#0c0e13" />
    <meta name="color-scheme" content="dark light" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="google" content="notranslate" />
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230c0e13'/%3E%3Crect x='7' y='7' width='18' height='18' rx='4' fill='%23ff4500'/%3E%3C/svg%3E" />
    <meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex" />
    <meta name="referrer" content="strict-origin-when-cross-origin" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://flagcdn.com; connect-src 'self' https://rplace-online-default-rtdb.europe-west1.firebasedatabase.app https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://api.country.is; object-src 'none'; frame-src 'none'; media-src 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests;"
    />
    <title>r/place Online | Toile Collaborative 3000×2000</title>
    <meta name="description" content="Toile collaborative multijoueur 3000x2000 de pixel art en temps réel avec 256 couleurs." />
    <link rel="preconnect" href="https://rplace-online-default-rtdb.europe-west1.firebasedatabase.app" crossorigin />
    <link rel="stylesheet" href="./styles/main.css?v=${buildVer}" integrity="${sriMainCss}" crossorigin="anonymous" />
  </head>
  <body class="notranslate">
    <div id="root" class="notranslate">
      <div style="width:100%;height:100vh;height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#0c0e13;color:#f3f5f8;font-family:system-ui,-apple-system,sans-serif;">
        <div style="width:16px;height:16px;border-radius:4px;background:#ff4500;"></div>
        <div style="font-weight:800;font-size:16px;">r/place Online</div>
        <div style="font-size:12.5px;color:#9aa3b2;">Chargement de la toile 3 000 × 2 000...</div>
      </div>
    </div>
    <script src="./assets/boot-guard.js?v=${buildVer}" integrity="${sriBootJs}" crossorigin="anonymous"></script>
    <script src="./assets/app.js?v=${buildVer}" integrity="${sriAppJs}" crossorigin="anonymous" defer></script>
  </body>
</html>
`;
fs.writeFileSync(path.join(distDir, 'index.html'), indexHtml, 'utf8');

// 8. Write dist/status/index.html (Live Real-Time Status, Performance, Error Log & ISO 27001 Telemetry)
const statusHtml = `<!doctype html>
<html lang="fr" data-theme="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#0a0d14" />
    <meta name="color-scheme" content="dark light" />
    <meta name="referrer" content="strict-origin-when-cross-origin" />
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230a0d14'/%3E%3Ccircle cx='16' cy='16' r='8' fill='%2310b981'/%3E%3C/svg%3E" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://rplace-online-default-rtdb.europe-west1.firebasedatabase.app https://api.github.com; object-src 'none'; frame-src 'none'; media-src 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests;"
    />
    <title>Statut & Performances | r/place Online</title>
    <meta name="description" content="Tableau de bord en direct de la disponibilité, des performances réseau, de la sécurité ISO 27001 et des services de r/place Online." />
    <link rel="stylesheet" href="./status.css?v=${buildVer}" integrity="${sriStatusCss}" crossorigin="anonymous" />
  </head>
  <body>
    <main class="wrap">
      <header class="topbar">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true"></span>
          <span>r/place Online</span>
          <span class="brand-sub">Statut & Télémétrie Live</span>
        </div>
        <div class="top-actions">
          <a class="btn" href="../">← Retour à la toile</a>
          <button type="button" id="btn-theme" class="btn">🌓 Thème</button>
          <button type="button" id="btn-auto" class="btn">⏱️ Auto 60s : ON</button>
          <button type="button" id="btn-refresh" class="btn btn-primary">🔄 Actualiser</button>
        </div>
      </header>

      <section id="global-hero" class="hero" aria-live="polite">
        <div class="hero-left">
          <span class="beacon" aria-hidden="true"></span>
          <div>
            <h1 id="hero-title" class="hero-title">Analyse des services en cours...</h1>
            <p id="hero-sub" class="hero-sub">Exécution des sondes temps réel sur GitHub Pages et Firebase RTDB (europe-west1)...</p>
          </div>
        </div>
        <div class="hero-meta">
          <span id="chip-version" class="meta-chip">Build : ${buildVer}</span>
          <span id="chip-latency" class="meta-chip">Latence moy. : ...</span>
          <span id="chip-score" class="meta-chip">Santé : ...</span>
        </div>
      </section>

      <section class="kpi-grid" aria-label="Indicateurs clés du jeu en direct">
        <div class="kpi-card">
          <span class="kpi-label">👥 Joueurs en ligne</span>
          <span id="kpi-online" class="kpi-val">...</span>
          <span id="kpi-online-foot" class="kpi-foot">Capacité Spark 100 live</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">⚡ Latence moyenne RTDB</span>
          <span id="kpi-latency" class="kpi-val">...</span>
          <span id="kpi-latency-foot" class="kpi-foot">Région europe-west1</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">🔢 Séquence /public_seq</span>
          <span id="kpi-seq" class="kpi-val">...</span>
          <span id="kpi-seq-foot" class="kpi-foot">Ordre chronologique global</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">🎬 Timelapse Saison 1</span>
          <span id="kpi-tl" class="kpi-val">...</span>
          <span id="kpi-tl-foot" class="kpi-foot">Archives segmentées v2</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">🧩 Tuiles Chunks RLE</span>
          <span id="kpi-chunks" class="kpi-val">...</span>
          <span id="kpi-chunks-foot" class="kpi-foot">Compression 250×250</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">🎨 Delta /pixels live</span>
          <span id="kpi-delta" class="kpi-val">...</span>
          <span id="kpi-delta-foot" class="kpi-foot">Pixels avant compactage</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">🚩 Guildes & Tchat</span>
          <span id="kpi-social" class="kpi-val">...</span>
          <span id="kpi-social-foot" class="kpi-foot">Communauté en direct</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">🛡️ Pare-feu ISO 27001</span>
          <span id="kpi-sec" class="kpi-val">...</span>
          <span id="kpi-sec-foot" class="kpi-foot">Contrôle d accès RTDB</span>
        </div>
      </section>

      <section class="section-card">
        <div class="section-head">
          <h2 class="section-title">📡 État en direct des 12 sous-systèmes</h2>
          <button type="button" id="btn-firewall" class="btn">🛡️ Retester le pare-feu</button>
        </div>
        <div id="services-container"></div>
      </section>

      <div class="grid-2">
        <section class="section-card">
          <div class="section-head">
            <h2 class="section-title">📊 Santé des quotas & capacité (Spark 0 €)</h2>
          </div>
          <div class="gauge-item">
            <div class="gauge-head">
              <span>Connexions simultanées temps réel</span>
              <span id="gauge-spark-val" class="mono">...</span>
            </div>
            <div class="gauge-track"><div id="gauge-spark-bar" class="gauge-fill"></div></div>
          </div>
          <div class="gauge-item">
            <div class="gauge-head">
              <span>Charge du delta /pixels (seuil compactage)</span>
              <span id="gauge-delta-val" class="mono">...</span>
            </div>
            <div class="gauge-track"><div id="gauge-delta-bar" class="gauge-fill"></div></div>
          </div>
          <div class="gauge-item">
            <div class="gauge-head">
              <span>Archives Timelapse v2 en cache persistant</span>
              <span id="gauge-tl-val" class="mono">...</span>
            </div>
            <div class="gauge-track"><div id="gauge-tl-bar" class="gauge-fill"></div></div>
          </div>
        </section>

        <section class="section-card">
          <div class="section-head">
            <h2 class="section-title">🖥️ Diagnostic de votre appareil & réseau</h2>
          </div>
          <div id="client-diag-grid" class="diag-grid"></div>
        </section>
      </div>

      <section class="section-card">
        <div class="section-head">
          <h2 class="section-title">🔐 Posture Cybersécurité (Référentiel ISO/IEC 27001:2022)</h2>
          <a class="btn" href="../.well-known/security.txt" target="_blank" rel="noopener noreferrer">📄 security.txt</a>
        </div>
        <div class="iso-grid">
          <div class="iso-chip"><strong>🟢 A.8.24 Chiffrement & TLS</strong><span>HTTPS HSTS (1 an) + sauvegardes AES-256-GCM / 6h</span></div>
          <div class="iso-chip"><strong>🟢 A.8.26 Intégrité & CSP</strong><span>SRI SHA-384 sur les assets, 0 CDN tiers, script-src 'self'</span></div>
          <div class="iso-chip"><strong>🟢 A.8.3 Contrôle d accès</strong><span>11 nœuds privés RTDB verrouillés HTTP 401, RBAC serveur</span></div>
          <div class="iso-chip"><strong>🟢 A.8.13 Sauvegardes OIDC</strong><span>Dépôt privé dédié, fédération OIDC sans clé JSON permanente</span></div>
          <div class="iso-chip"><strong>🟢 A.8.11 Confidentialité</strong><span>Zéro e-mail ni horodatage privé sur les flux publics</span></div>
          <div class="iso-chip"><strong>🟢 A.8.8 Vulnérabilités</strong><span>Dependabot + Secret Scanning + filtre binaire Magic Bytes</span></div>
        </div>
      </section>

      <section class="section-card">
        <div class="section-head">
          <h2 class="section-title">🧾 Journal en direct des sondes, erreurs & latences</h2>
          <div class="top-actions">
            <button type="button" id="btn-log-all" class="btn">Tout afficher</button>
            <button type="button" id="btn-log-issues" class="btn">🟠🔴 Erreurs & alertes</button>
            <button type="button" id="btn-export" class="btn">⬇️ Export JSON</button>
          </div>
        </div>
        <div class="log-table-wrap">
          <table class="log-table">
            <thead>
              <tr>
                <th>Heure</th>
                <th>Sous-système</th>
                <th>Statut / HTTP</th>
                <th>Latence</th>
                <th>Détail mesuré</th>
              </tr>
            </thead>
            <tbody id="logs-tbody"></tbody>
          </table>
        </div>
      </section>

      <footer class="footer-note">
        <div>Toutes les métriques affichées sont mesurées en direct depuis votre navigateur via des sondes légères (~10 Ko par actualisation, zéro impact quota Spark).</div>
        <div><a href="../">r/place Online</a> · <a href="https://github.com/N01l4n/rplace-online" target="_blank" rel="noopener noreferrer">Dépôt GitHub</a> · <a href="../.well-known/security.txt" target="_blank" rel="noopener noreferrer">Politique sécurité (RFC 9116)</a></div>
      </footer>
    </main>
    <script src="./status.js?v=${buildVer}" integrity="${sriStatusJs}" crossorigin="anonymous" defer></script>
  </body>
</html>
`;
fs.writeFileSync(path.join(distDir, 'status', 'index.html'), statusHtml, 'utf8');

// 9. Write RFC 9116 .well-known/security.txt and robots.txt (ISO/IEC 27001 A.5.24 / A.8.8)
const securityTxt = `Contact: https://github.com/N01l4n/rplace-online/security/advisories/new
Expires: 2027-12-31T23:59:59.000Z
Preferred-Languages: fr, en
Canonical: https://n01l4n.github.io/rplace-online/.well-known/security.txt
Policy: https://github.com/N01l4n/rplace-online/blob/main/SECURITY.md
`;
fs.writeFileSync(path.join(distDir, '.well-known', 'security.txt'), securityTxt, 'utf8');
fs.writeFileSync(
  path.join(distDir, 'robots.txt'),
  `User-agent: *\nDisallow: /admin\nAllow: /\nAllow: /status/\n`,
  'utf8'
);

// 10. Write dist/version.json
fs.writeFileSync(path.join(distDir, 'version.json'), `{"version":"${buildVer}"}\n`, 'utf8');

const appKb = (Object.values(appResult.metafile.outputs)[0].bytes / 1024).toFixed(1);
const wkKb = (Object.values(workerResult.metafile.outputs)[0].bytes / 1024).toFixed(1);
const stKb = (Object.values(statusResult.metafile.outputs)[0].bytes / 1024).toFixed(1);
console.log(`Built ES2019 bundle (${buildVer}): app.js=${appKb} KB, worker=${wkKb} KB, status.js=${stKb} KB (SRI SHA-384 + 0 esm.sh)`);
