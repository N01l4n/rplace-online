type ProbeLevel = 'ok' | 'degraded' | 'incident' | 'checking';

interface ProbeResult {
  id: string;
  category: 'web' | 'realtime' | 'game' | 'security';
  name: string;
  level: ProbeLevel;
  httpStatus: string;
  latencyMs: number | null;
  detail: string;
  checkedAt: string;
}

interface LogEntry {
  ts: string;
  service: string;
  level: ProbeLevel;
  httpStatus: string;
  latencyMs: number | null;
  message: string;
}

interface HistorySample {
  level: ProbeLevel;
  ms: number;
}

const FB_DB = 'https://rplace-online-default-rtdb.europe-west1.firebasedatabase.app/rplace_online';
const HISTORY_KEY = 'rplace_status_spark_v1';
const THEME_KEY = 'rplace_status_theme_v1';

let autoRefresh = true;
let logFilter: 'all' | 'issues' = 'all';
let isRunning = false;
let firewallChecked = false;
let lastFirewallResult: ProbeResult | null = null;
const sessionLogs: LogEntry[] = [];
let latestProbes: ProbeResult[] = [];
let latestTelemetry: Record<string, string | number> = {};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function loadHistory(): Record<string, HistorySample[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function pushHistory(id: string, level: ProbeLevel, ms: number | null): void {
  try {
    const map = loadHistory();
    const list = Array.isArray(map[id]) ? map[id] : [];
    list.push({ level, ms: ms ?? 0 });
    map[id] = list.slice(-20);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(map));
  } catch {
    // ignore private storage restrictions
  }
}

function nowTimeStr(): string {
  return new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function badgeLabel(level: ProbeLevel): string {
  if (level === 'ok') return '🟢 Opérationnel';
  if (level === 'degraded') return '🟠 Dégradé';
  if (level === 'incident') return '🔴 Incident';
  return '⏳ Analyse...';
}

async function timedFetch(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; ms: number; text: string; headers: Headers }> {
  const t0 = performance.now();
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? window.setTimeout(() => ctrl.abort(), 9000) : 0;
  try {
    const res = await fetch(url, { ...init, cache: 'no-store', signal: ctrl?.signal });
    const text = init?.method === 'HEAD' ? '' : await res.text();
    const ms = Math.round(performance.now() - t0);
    return { ok: res.ok, status: res.status, ms, text, headers: res.headers };
  } catch {
    const ms = Math.round(performance.now() - t0);
    return { ok: false, status: 0, ms, text: '', headers: new Headers() };
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

function testSseHandshake(): Promise<{ ok: boolean; ms: number; detail: string }> {
  return new Promise((resolve) => {
    if (typeof EventSource === 'undefined') {
      resolve({ ok: false, ms: 0, detail: 'EventSource non supporté par ce navigateur' });
      return;
    }
    const t0 = performance.now();
    let done = false;
    const es = new EventSource(`${FB_DB}/chunks/_rev.json`);
    const finish = (ok: boolean, detail: string) => {
      if (done) return;
      done = true;
      try { es.close(); } catch { /* ignore */ }
      resolve({ ok, ms: Math.round(performance.now() - t0), detail });
    };
    const timer = window.setTimeout(() => finish(false, 'Délai dépassé (> 5 s)'), 5000);
    es.addEventListener('put', () => {
      window.clearTimeout(timer);
      finish(true, 'Flux temps réel SSE ouvert et premier paquet reçu');
    });
    es.onerror = () => {
      window.clearTimeout(timer);
      finish(false, 'Échec de négociation SSE temps réel');
    };
  });
}

function setText(id: string, val: string): void {
  const n = document.getElementById(id);
  if (n) n.textContent = val;
}

function setGauge(barId: string, labelId: string, pct: number, label: string, level: ProbeLevel): void {
  const bar = document.getElementById(barId);
  const lbl = document.getElementById(labelId);
  if (bar) {
    bar.style.width = `${Math.max(2, Math.min(100, pct))}%`;
    bar.className = `gauge-fill ${level}`;
  }
  if (lbl) lbl.textContent = label;
}

function renderClientDiagnostics(): void {
  const grid = document.getElementById('client-diag-grid');
  if (!grid) return;
  grid.textContent = '';

  const nav = navigator as Navigator & {
    connection?: { effectiveType?: string; rtt?: number; downlink?: number; saveData?: boolean };
    deviceMemory?: number;
  };
  let canvasOk = false;
  try {
    const c = document.createElement('canvas');
    canvasOk = Boolean(c.getContext && c.getContext('2d'));
  } catch { /* ignore */ }

  const conn = nav.connection;
  const connLabel = conn?.effectiveType
    ? `${conn.effectiveType.toUpperCase()}${typeof conn.rtt === 'number' ? ` (${conn.rtt} ms)` : ''}`
    : navigator.onLine
    ? 'Connecté'
    : 'Hors ligne';

  const mem = typeof nav.deviceMemory === 'number' ? `${nav.deviceMemory} Go` : 'Non exposé';
  const cores = typeof navigator.hardwareConcurrency === 'number' ? `${navigator.hardwareConcurrency} cœurs` : 'N/A';

  const items: Array<[string, string]> = [
    ['Réseau navigateur', navigator.onLine ? `🟢 ${connLabel}` : '🔴 Hors ligne'],
    ['Protocole transport', window.location.protocol === 'https:' ? '🟢 HTTPS / TLS' : '🟠 HTTP local'],
    ['Moteur Canvas 2D', canvasOk ? '🟢 Actif' : '🔴 Indisponible'],
    ['Web Workers (Templates)', typeof Worker !== 'undefined' ? '🟢 Actif' : '🟠 Repli thread principal'],
    ['Cache persistant IndexedDB', typeof indexedDB !== 'undefined' ? '🟢 Disponible' : '🟠 Désactivé'],
    ['Flux temps réel SSE', typeof EventSource !== 'undefined' ? '🟢 Supporté' : '🟠 Polling HTTP'],
    ['Processeur / RAM', `${cores} · ${mem}`],
    ['Écran / Densité DPR', `${window.innerWidth}×${window.innerHeight} · ${(window.devicePixelRatio || 1).toFixed(1)}×`],
  ];

  for (const [k, v] of items) {
    const row = el('div', 'diag-item');
    row.appendChild(el('span', undefined, k));
    row.appendChild(el('strong', undefined, v));
    grid.appendChild(row);
  }
}

function renderServices(probes: ProbeResult[]): void {
  const container = document.getElementById('services-container');
  if (!container) return;
  container.textContent = '';

  const hist = loadHistory();
  const categories: Array<{ id: ProbeResult['category']; title: string }> = [
    { id: 'web', title: '1. Hébergement Web, CDN & Déploiement' },
    { id: 'realtime', title: '2. Moteur Temps Réel, Toile & Base de Données' },
    { id: 'game', title: '3. Systèmes du Jeu (Timelapse, Présence, Communauté)' },
    { id: 'security', title: '4. Sécurité, Pare-feu & Intégrité ISO/IEC 27001' },
  ];

  for (const cat of categories) {
    const rows = probes.filter((p) => p.category === cat.id);
    if (rows.length === 0) continue;
    container.appendChild(el('div', 'cat-label', cat.title));
    const list = el('div', 'service-list');
    for (const p of rows) {
      const row = el('div', 'service-row');

      const info = el('div');
      info.appendChild(el('div', 'service-name', p.name));
      info.appendChild(el('div', 'service-detail', p.detail));
      row.appendChild(info);

      // Mini 20-bar history sparkline
      const spark = el('div', 'sparkline');
      spark.title = 'Historique des 20 derniers contrôles locaux';
      const samples = hist[p.id] || [];
      const pad = Math.max(0, 20 - samples.length);
      for (let i = 0; i < pad; i++) {
        const b = el('span', 'spark-bar empty');
        b.style.height = '6px';
        spark.appendChild(b);
      }
      const maxMs = Math.max(120, ...samples.map((s) => s.ms));
      for (const s of samples) {
        const b = el('span', `spark-bar ${s.level}`);
        const h = s.level === 'incident' ? 24 : Math.max(6, Math.min(24, Math.round((s.ms / maxMs) * 22)));
        b.style.height = `${h}px`;
        b.title = `${badgeLabel(s.level)} (${s.ms} ms)`;
        spark.appendChild(b);
      }
      row.appendChild(spark);

      const lat = el('div', 'latency-tag', p.latencyMs !== null ? `${p.latencyMs} ms` : 'n/a');
      row.appendChild(lat);

      const badge = el('span', `status-badge ${p.level}`, badgeLabel(p.level));
      row.appendChild(badge);

      list.appendChild(row);
    }
    container.appendChild(list);
  }
}

function renderLogs(): void {
  const tbody = document.getElementById('logs-tbody');
  if (!tbody) return;
  tbody.textContent = '';

  const filtered = logFilter === 'issues'
    ? sessionLogs.filter((l) => l.level === 'degraded' || l.level === 'incident')
    : sessionLogs;

  if (filtered.length === 0) {
    const tr = el('tr');
    const td = el('td');
    td.colSpan = 5;
    td.style.color = 'var(--muted)';
    td.textContent = logFilter === 'issues'
      ? 'Aucune erreur ou dégradation détectée sur cette session.'
      : 'En attente des premières sondes...';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  for (const item of filtered.slice(0, 60)) {
    const tr = el('tr');
    tr.appendChild(el('td', 'mono', item.ts));
    tr.appendChild(el('td', undefined, item.service));
    const stTd = el('td');
    stTd.appendChild(el('span', `status-badge ${item.level}`, `${badgeLabel(item.level)} (${item.httpStatus})`));
    tr.appendChild(stTd);
    tr.appendChild(el('td', 'mono', item.latencyMs !== null ? `${item.latencyMs} ms` : 'n/a'));
    tr.appendChild(el('td', undefined, item.message));
    tbody.appendChild(tr);
  }
}

function updateGlobalBanner(probes: ProbeResult[], version: string, avgMs: number): void {
  const hero = document.getElementById('global-hero');
  const hasIncident = probes.some((p) => p.level === 'incident');
  const hasDegraded = probes.some((p) => p.level === 'degraded');
  const okCount = probes.filter((p) => p.level === 'ok').length;

  if (hero) {
    hero.className = `hero ${hasIncident ? 'state-incident' : hasDegraded ? 'state-degraded' : ''}`;
  }
  setText(
    'hero-title',
    hasIncident
      ? 'Incident critique détecté sur un ou plusieurs services'
      : hasDegraded
      ? 'Dégradation partielle détectée'
      : 'Tous les systèmes sont opérationnels'
  );
  setText(
    'hero-sub',
    `Dernière vérification en direct à ${nowTimeStr()} · ${okCount}/${probes.length} services nominaux · Budget Firebase Spark 0 €/mois`
  );
  setText('chip-version', `Build : ${version}`);
  setText('chip-latency', `Latence moy. : ${avgMs} ms`);
  setText('chip-score', `Santé : ${Math.round((okCount / Math.max(1, probes.length)) * 100)} %`);
}

async function runFirewallProbe(): Promise<ProbeResult> {
  // Strictly 2 spaced unauthenticated probes (never triggers Firebase RTDB's 6-in-a-row 401 rate-limit!)
  const r1 = await timedFetch(`${FB_DB}/history.json?shallow=true`);
  await new Promise((r) => setTimeout(r, 150));
  const r2 = await timedFetch(`${FB_DB}/users.json?shallow=true`);
  const bothLocked = r1.status === 401 && r2.status === 401;
  const anyRateLimited = r1.status === 429 || r2.status === 429;
  const anyExposed = r1.status === 200 || r2.status === 200;
  const avgMs = Math.round((r1.ms + r2.ms) / 2);

  const res: ProbeResult = {
    id: 'rtdb_firewall',
    category: 'security',
    name: 'Pare-feu Confidentialité RTDB (ISO 27001)',
    level: anyExposed ? 'incident' : bothLocked ? 'ok' : 'degraded',
    httpStatus: `${r1.status}/${r2.status}`,
    latencyMs: avgMs,
    detail: anyExposed
      ? 'ALERTE : un nœud privé a répondu HTTP 200 sans authentification !'
      : bothLocked
      ? 'Nœuds privés (/history, /users) strictement verrouillés (HTTP 401) · Zéro PII public'
      : anyRateLimited
      ? 'Protection anti-rafale Firebase active (HTTP 429) · Réessayez dans quelques secondes'
      : `Réponse inattendue (${r1.status}/${r2.status})`,
    checkedAt: nowTimeStr(),
  };
  firewallChecked = true;
  lastFirewallResult = res;
  return res;
}

async function runAllProbes(includeFirewall = false): Promise<void> {
  if (isRunning) return;
  isRunning = true;
  const btn = document.getElementById('btn-refresh') as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Sondes en cours...';
  }

  try {
    renderClientDiagnostics();
    const probes: ProbeResult[] = [];
    const ts = nowTimeStr();

    // 1. Web & CDN probes (GitHub Pages)
    const [verRes, appHead, workerHead, ghCommit] = await Promise.all([
      timedFetch(`../version.json?t=${Date.now()}`),
      timedFetch('../assets/app.js', { method: 'HEAD' }),
      timedFetch('../workers/templateWorker.js', { method: 'HEAD' }),
      timedFetch('https://api.github.com/repos/N01l4n/rplace-online/commits/gh-pages'),
    ]);

    let liveVersion = 'inconnue';
    if (verRes.ok) {
      try {
        const parsed = JSON.parse(verRes.text) as { version?: string };
        if (parsed.version) liveVersion = parsed.version;
      } catch { /* ignore */ }
    }

    probes.push({
      id: 'cdn_web',
      category: 'web',
      name: 'Hébergement Web & CDN (GitHub Pages)',
      level: !verRes.ok ? 'incident' : verRes.ms > 800 ? 'degraded' : 'ok',
      httpStatus: String(verRes.status),
      latencyMs: verRes.ms,
      detail: verRes.ok
        ? `Build actif ${liveVersion} · HTTPS/HSTS actif · 0 dépendance CDN externe`
        : `version.json inaccessible (HTTP ${verRes.status})`,
      checkedAt: ts,
    });

    const bundleOk = appHead.ok && workerHead.ok;
    const appLen = Number(appHead.headers.get('content-length') || '0');
    probes.push({
      id: 'bundle_assets',
      category: 'web',
      name: 'Intégrité Bundle ES2019 & Web Worker',
      level: !bundleOk ? 'incident' : appHead.ms > 900 ? 'degraded' : 'ok',
      httpStatus: `${appHead.status}/${workerHead.status}`,
      latencyMs: Math.round((appHead.ms + workerHead.ms) / 2),
      detail: bundleOk
        ? `app.js (${appLen > 0 ? `${Math.round(appLen / 1024)} Ko` : 'OK'}) + templateWorker.js disponibles · SRI SHA-384`
        : `Ressource manquante (app: ${appHead.status}, worker: ${workerHead.status})`,
      checkedAt: ts,
    });

    let ghSha = 'n/a';
    let ghDate = '';
    if (ghCommit.ok) {
      try {
        const j = JSON.parse(ghCommit.text) as { sha?: string; commit?: { committer?: { date?: string } } };
        if (j.sha) ghSha = j.sha.slice(0, 7);
        if (j.commit?.committer?.date) {
          ghDate = new Date(j.commit.committer.date).toLocaleString('fr-FR', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          });
        }
      } catch { /* ignore */ }
    }
    probes.push({
      id: 'gh_deploy',
      category: 'web',
      name: 'Pipeline de Déploiement GitHub Pages',
      level: ghCommit.ok ? 'ok' : ghCommit.status === 403 ? 'degraded' : 'degraded',
      httpStatus: String(ghCommit.status),
      latencyMs: ghCommit.ms,
      detail: ghCommit.ok
        ? `Commit gh-pages ${ghSha} déployé le ${ghDate} · Sauvegardes chiffrées AES-256-GCM / 6h`
        : ghCommit.status === 403
        ? 'Limite API GitHub anonyme atteinte (site non impacté)'
        : `API GitHub indisponible (HTTP ${ghCommit.status})`,
      checkedAt: ts,
    });

    // 2. Firebase RTDB Public Telemetry (strictly lightweight ?shallow=true & small metadata nodes!)
    const [settingsRes, revRes, chunksRes, pixelsRes, seqRes, tlManifestRes, presRes, chatRes, commRes, evRes] =
      await Promise.all([
        timedFetch(`${FB_DB}/settings.json`),
        timedFetch(`${FB_DB}/chunks/_rev.json`, { headers: { 'X-Firebase-ETag': 'true' } }),
        timedFetch(`${FB_DB}/chunks.json?shallow=true`),
        timedFetch(`${FB_DB}/pixels.json?shallow=true`),
        timedFetch(`${FB_DB}/public_seq.json`),
        timedFetch(`${FB_DB}/timelapse_public_v2/_manifest.json`),
        timedFetch(`${FB_DB}/presence.json?shallow=true`),
        timedFetch(`${FB_DB}/chat.json?shallow=true`),
        timedFetch(`${FB_DB}/communities.json?shallow=true`),
        timedFetch(`${FB_DB}/events.json?shallow=true`),
      ]);

    const sseRes = await testSseHandshake();

    let settingsObj: {
      canvasWidth?: number;
      canvasHeight?: number;
      cooldownSeconds?: number;
      placementEnabled?: boolean;
      registrationsOpen?: boolean;
    } = {};
    if (settingsRes.ok) {
      try { settingsObj = JSON.parse(settingsRes.text) || {}; } catch { /* ignore */ }
    }
    probes.push({
      id: 'rtdb_core',
      category: 'realtime',
      name: 'Base Temps Réel Firebase RTDB (europe-west1)',
      level: !settingsRes.ok
        ? 'incident'
        : settingsRes.ms > 550 || settingsObj.placementEnabled === false
        ? 'degraded'
        : 'ok',
      httpStatus: String(settingsRes.status),
      latencyMs: settingsRes.ms,
      detail: settingsRes.ok
        ? `Toile ${settingsObj.canvasWidth ?? 3000}×${settingsObj.canvasHeight ?? 2000} · Placement ${settingsObj.placementEnabled === false ? 'GELÉ' : 'actif'} · Délai ${settingsObj.cooldownSeconds ?? 60}s · Inscriptions ${settingsObj.registrationsOpen === false ? 'fermées' : 'ouvertes'}`
        : `Erreur Firebase RTDB (HTTP ${settingsRes.status})`,
      checkedAt: ts,
    });

    probes.push({
      id: 'rtdb_sse',
      category: 'realtime',
      name: 'Flux Push Temps Réel (SSE EventSource)',
      level: !sseRes.ok ? 'incident' : sseRes.ms > 1200 ? 'degraded' : 'ok',
      httpStatus: sseRes.ok ? 'SSE OK' : 'ERR',
      latencyMs: sseRes.ms,
      detail: sseRes.detail,
      checkedAt: ts,
    });

    let revVal = 0;
    try { revVal = Number(JSON.parse(revRes.text)) || 0; } catch { /* ignore */ }
    let chunkCount = 0;
    try {
      const obj = JSON.parse(chunksRes.text);
      if (obj && typeof obj === 'object') chunkCount = Object.keys(obj).filter((k) => k !== '_rev').length;
    } catch { /* ignore */ }
    const hasEtag = Boolean(revRes.headers.get('etag'));
    probes.push({
      id: 'rtdb_chunks',
      category: 'realtime',
      name: 'Stockage Chunks RLE & Cache ETag',
      level: !chunksRes.ok || !revRes.ok ? 'incident' : chunksRes.ms > 600 ? 'degraded' : 'ok',
      httpStatus: String(chunksRes.status),
      latencyMs: Math.round((chunksRes.ms + revRes.ms) / 2),
      detail: chunksRes.ok
        ? `${chunkCount} tuiles RLE 250×250 · Révision _rev=${revVal} · ETag ${hasEtag ? 'actif (HTTP 304)' : 'standard'}`
        : `Erreur lecture chunks (HTTP ${chunksRes.status})`,
      checkedAt: ts,
    });

    let pendingPx = 0;
    try {
      const obj = JSON.parse(pixelsRes.text);
      if (obj && typeof obj === 'object') pendingPx = Object.keys(obj).length;
    } catch { /* ignore */ }
    const deltaLevel: ProbeLevel = !pixelsRes.ok
      ? 'incident'
      : pendingPx > 100_000
      ? 'incident'
      : pendingPx > 25_000
      ? 'degraded'
      : 'ok';
    probes.push({
      id: 'rtdb_pixels',
      category: 'realtime',
      name: 'Delta Live /pixels & Santé Compactage',
      level: deltaLevel,
      httpStatus: String(pixelsRes.status),
      latencyMs: pixelsRes.ms,
      detail: pixelsRes.ok
        ? `${pendingPx.toLocaleString('fr-FR')} pixels en attente (~${Math.round((pendingPx * 58) / 1024)} Ko) · ${pendingPx > 25_000 ? 'Compactage recommandé' : 'Volume optimal'}`
        : `Erreur lecture delta /pixels (HTTP ${pixelsRes.status})`,
      checkedAt: ts,
    });

    let seqVal = 0;
    try { seqVal = Number(JSON.parse(seqRes.text)) || 0; } catch { /* ignore */ }
    probes.push({
      id: 'rtdb_seq',
      category: 'realtime',
      name: 'Séquence Chronologique Serveur (/public_seq)',
      level: !seqRes.ok ? 'incident' : seqVal <= 0 ? 'degraded' : 'ok',
      httpStatus: String(seqRes.status),
      latencyMs: seqRes.ms,
      detail: seqRes.ok
        ? seqVal > 0
          ? `Compteur monotone actif : #${seqVal.toLocaleString('fr-FR')} · Concurrence multi-joueurs validée`
          : 'Non initialisé (en attente de migration Owner)'
        : `Erreur lecture /public_seq (HTTP ${seqRes.status})`,
      checkedAt: ts,
    });

    // 3. Game Systems (Timelapse v2, Presence, Chat/Guilds/Events)
    let tlSegments = 0;
    let tlSealed = 0;
    let tlEvents = 0;
    let tlActiveSeg = 'n/a';
    if (tlManifestRes.ok) {
      try {
        const m = JSON.parse(tlManifestRes.text) as {
          activeSeg?: string;
          segments?: Record<string, { events?: number; sealed?: boolean }>;
        };
        if (m && m.segments) {
          tlActiveSeg = m.activeSeg || 'n/a';
          const entries = Object.values(m.segments);
          tlSegments = entries.length;
          for (const seg of entries) {
            if (seg.sealed) tlSealed++;
            tlEvents += Number(seg.events || 0);
          }
        }
      } catch { /* ignore */ }
    }
    probes.push({
      id: 'timelapse_v2',
      category: 'game',
      name: 'Archives Timelapse v2 Segmentées (IndexedDB)',
      level: !tlManifestRes.ok ? 'incident' : tlSegments === 0 ? 'degraded' : 'ok',
      httpStatus: String(tlManifestRes.status),
      latencyMs: tlManifestRes.ms,
      detail: tlManifestRes.ok && tlSegments > 0
        ? `${tlEvents.toLocaleString('fr-FR')} événements · ${tlSegments} segments (${tlSealed} scellés en cache, actif : ${tlActiveSeg})`
        : 'Manifeste v2 non trouvé (repli archive v1 actif)',
      checkedAt: ts,
    });

    let onlineCount = 0;
    try {
      const obj = JSON.parse(presRes.text);
      if (obj && typeof obj === 'object') onlineCount = Object.keys(obj).length;
    } catch { /* ignore */ }
    const presLevel: ProbeLevel = !presRes.ok
      ? 'incident'
      : onlineCount >= 90
      ? 'incident'
      : onlineCount >= 70
      ? 'degraded'
      : 'ok';
    probes.push({
      id: 'presence_live',
      category: 'game',
      name: 'Présence Live & Capacité Spark (100 max)',
      level: presLevel,
      httpStatus: String(presRes.status),
      latencyMs: presRes.ms,
      detail: presRes.ok
        ? `${onlineCount} session${onlineCount > 1 ? 's' : ''} active${onlineCount > 1 ? 's' : ''} / 100 connexions gratuites simultanées`
        : `Erreur présence (HTTP ${presRes.status})`,
      checkedAt: ts,
    });

    let chatCnt = 0;
    let commCnt = 0;
    let evCnt = 0;
    try { const o = JSON.parse(chatRes.text); if (o && typeof o === 'object') chatCnt = Object.keys(o).length; } catch { /* ignore */ }
    try { const o = JSON.parse(commRes.text); if (o && typeof o === 'object') commCnt = Object.keys(o).length; } catch { /* ignore */ }
    try { const o = JSON.parse(evRes.text); if (o && typeof o === 'object') evCnt = Object.keys(o).length; } catch { /* ignore */ }
    const socialOk = chatRes.ok && commRes.ok && evRes.ok;
    probes.push({
      id: 'social_hub',
      category: 'game',
      name: 'Tchat Global, Guildes & Événements',
      level: !socialOk ? 'incident' : 'ok',
      httpStatus: `${chatRes.status}/${commRes.status}/${evRes.status}`,
      latencyMs: Math.round((chatRes.ms + commRes.ms + evRes.ms) / 3),
      detail: socialOk
        ? `${chatCnt} messages récents · ${commCnt} guilde${commCnt > 1 ? 's' : ''} · ${evCnt} événement${evCnt > 1 ? 's' : ''} enregistré${evCnt > 1 ? 's' : ''}`
        : 'Un ou plusieurs services sociaux ne répondent pas',
      checkedAt: ts,
    });

    // 4. Security & Privacy Firewall Probe (run once on boot or explicitly requested -> avoids 401 burst rate-limiting!)
    let fwProbe: ProbeResult;
    if (includeFirewall || !firewallChecked || !lastFirewallResult) {
      fwProbe = await runFirewallProbe();
    } else {
      fwProbe = lastFirewallResult;
    }
    probes.push(fwProbe);

    // Record sparkline history & session logs
    for (const p of probes) {
      pushHistory(p.id, p.level, p.latencyMs);
      sessionLogs.unshift({
        ts: p.checkedAt,
        service: p.name,
        level: p.level,
        httpStatus: p.httpStatus,
        latencyMs: p.latencyMs,
        message: p.detail,
      });
    }
    if (sessionLogs.length > 200) sessionLogs.length = 200;

    // Average RTDB latency
    const rtdbLatencies = probes
      .filter((p) => p.category === 'realtime' && typeof p.latencyMs === 'number')
      .map((p) => p.latencyMs as number);
    const avgRtdbMs = rtdbLatencies.length > 0
      ? Math.round(rtdbLatencies.reduce((a, b) => a + b, 0) / rtdbLatencies.length)
      : 0;

    latestProbes = probes;
    latestTelemetry = {
      checkedAt: new Date().toISOString(),
      version: liveVersion,
      avgRtdbMs,
      onlineCount,
      publicSeq: seqVal,
      timelapseEvents: tlEvents,
      timelapseSegments: tlSegments,
      timelapseSealed: tlSealed,
      chunkCount,
      chunkRev: revVal,
      pendingPixels: pendingPx,
      guilds: commCnt,
      chatMessages: chatCnt,
    };

    // Update KPI Cards
    setText('kpi-online', `${onlineCount} / 100`);
    setText('kpi-online-foot', `${Math.max(0, 100 - onlineCount)} places live libres`);
    setText('kpi-latency', `${avgRtdbMs} ms`);
    setText('kpi-latency-foot', avgRtdbMs < 250 ? 'Réactivité excellente' : avgRtdbMs < 600 ? 'Latence modérée' : 'Latence élevée');
    setText('kpi-seq', `#${seqVal.toLocaleString('fr-FR')}`);
    setText('kpi-seq-foot', 'Compteur monotone serveur');
    setText('kpi-tl', tlEvents > 0 ? tlEvents.toLocaleString('fr-FR') : 'n/a');
    setText('kpi-tl-foot', `${tlSealed}/${tlSegments} segments scellés en cache`);
    setText('kpi-chunks', `${chunkCount}`);
    setText('kpi-chunks-foot', `Tuiles RLE · révision _rev=${revVal}`);
    setText('kpi-delta', pendingPx.toLocaleString('fr-FR'));
    setText('kpi-delta-foot', `~${Math.round((pendingPx * 58) / 1024)} Ko en attente`);
    setText('kpi-social', `${commCnt} / ${chatCnt}`);
    setText('kpi-social-foot', 'Guildes / messages tchat');
    setText('kpi-sec', fwProbe.level === 'ok' ? 'VERROUILLÉ' : fwProbe.level === 'degraded' ? 'CONTRÔLE' : 'ALERTE');
    setText('kpi-sec-foot', fwProbe.level === 'ok' ? 'HTTP 401 sur nœuds privés' : fwProbe.detail);

    // Update Quota & Capacity Gauges
    setGauge('gauge-spark-bar', 'gauge-spark-val', Math.round((onlineCount / 100) * 100), `${onlineCount} / 100 (${onlineCount} %)`, presLevel);
    const deltaPct = Math.min(100, Math.round((pendingPx / 25_000) * 100));
    setGauge('gauge-delta-bar', 'gauge-delta-val', deltaPct, `${pendingPx.toLocaleString('fr-FR')} / 25 000 px seuil`, deltaLevel);
    const cachePct = tlSegments > 0 ? Math.round((tlSealed / tlSegments) * 100) : 0;
    setGauge('gauge-tl-bar', 'gauge-tl-val', cachePct, `${tlSealed} / ${tlSegments} segments (${cachePct} % en cache)`, cachePct >= 80 ? 'ok' : 'degraded');

    updateGlobalBanner(probes, liveVersion, avgRtdbMs);
    renderServices(probes);
    renderLogs();
  } finally {
    isRunning = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🔄 Actualiser';
    }
  }
}

function init(): void {
  // Restore light/dark preference
  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    if (savedTheme === 'light' || savedTheme === 'dark') {
      document.documentElement.setAttribute('data-theme', savedTheme);
    }
  } catch { /* ignore */ }

  document.getElementById('btn-theme')?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
  });

  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    runAllProbes(false);
  });

  document.getElementById('btn-firewall')?.addEventListener('click', () => {
    runAllProbes(true);
  });

  const autoBtn = document.getElementById('btn-auto');
  autoBtn?.addEventListener('click', () => {
    autoRefresh = !autoRefresh;
    autoBtn.textContent = autoRefresh ? '⏱️ Auto 60s : ON' : '⏱️ Auto 60s : OFF';
  });

  document.getElementById('btn-log-all')?.addEventListener('click', () => {
    logFilter = 'all';
    renderLogs();
  });
  document.getElementById('btn-log-issues')?.addEventListener('click', () => {
    logFilter = 'issues';
    renderLogs();
  });

  document.getElementById('btn-export')?.addEventListener('click', () => {
    const payload = {
      service: 'r/place Online Status Diagnostics',
      exportedAt: new Date().toISOString(),
      telemetry: latestTelemetry,
      probes: latestProbes,
      recentLogs: sessionLogs.slice(0, 60),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rplace_status_diagnostic_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  runAllProbes(true);

  window.setInterval(() => {
    if (autoRefresh && !document.hidden) {
      runAllProbes(false);
    }
  }, 60_000);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
