import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PixelTemplate, TemplateDisplayMode } from '../types';
import type { PixelCanvasEngine } from '../canvas/PixelCanvasEngine';
import {
  convertSourceToTemplate,
  convertSourceToTemplateSmart,
  decodeAndValidateImageFile,
  exportTemplateToJson,
  generateUniqueTemplateId,
  GRAYSCALE_PALETTE_INDICES,
  importTemplateFromJson,
  measureTemplateProgress,
  PRESET_DEFAULTS,
  renderTemplatePreviewDataUrl,
  transformTemplate,
  type ColorMetric,
  type DecodedTemplateSource,
  type DitherMode,
  type PaletteTier,
  type ResampleMode,
  type TemplatePreset,
  type TemplatePreviewResult,
  type TemplateVariant,
} from '../templates/TemplateProcessor';
import { CLASSIC_PALETTE_COUNT, EXTENDED_64_COUNT, PALETTE_COUNT, PALETTE_HEX, PALETTE_NAMES } from '../utils/palette';
import { APP_BUILD_VERSION } from '../utils/version';

interface TemplateModalProps {
  templates: PixelTemplate[];
  isAdmin: boolean;
  canUseBots?: boolean;
  ownerBotPower?: number;
  cooldownSeconds?: number;
  engine: PixelCanvasEngine;
  defaultX: number;
  defaultY: number;
  maxSizeKb: number;
  onAddTemplate: (tpl: PixelTemplate) => void;
  onUpdateTemplate: (id: string, patch: Partial<PixelTemplate>) => void;
  onDeleteTemplate: (id: string) => void;
  onAdminApplyTemplate: (tpl: PixelTemplate, protectAfter: boolean) => void;
  onJumpTo?: (x: number, y: number) => void;
  onSelectActiveTemplate?: (id: string) => void;
  onClose: () => void;
}

const PRESET_CARDS: Array<{ id: TemplatePreset; icon: string; label: string; desc: string }> = [
  { id: 'auto', icon: '🤖', label: 'Automatique', desc: 'Analyse l image et choisit le meilleur rendu' },
  { id: 'portrait', icon: '👤', label: 'Portrait', desc: 'Carnations naturelles, yeux et cheveux préservés' },
  { id: 'text_art', icon: '🔤', label: 'Textes & Typo', desc: 'Lettres nettes et contours propres' },
  { id: 'gold_metal', icon: '🏆', label: 'Dorures & Métaux', desc: 'Reflets métalliques et or sans rouge parasite' },
  { id: 'landscape', icon: '🌅', label: 'Paysage', desc: 'Ciels, forêts et dégradés naturels' },
  { id: 'pixel_art', icon: '👾', label: 'Pixel Art', desc: 'Pixels nets, zéro flou ni tramage' },
  { id: 'logo_flag', icon: '🏳️', label: 'Drapeaux & Logos', desc: 'Couleurs franches et contours propres' },
  { id: 'photo', icon: '📷', label: 'Photographie', desc: 'Nuances et dégradés équilibrés' },
  { id: 'grayscale', icon: '⚫', label: 'Noir & Blanc', desc: '9 gris/noir/blanc purs, zéro teinte parasite' },
  { id: 'illustration', icon: '✏️', label: 'Dessin & Illustr.', desc: 'Contours renforcés et détails nets' },
  { id: 'ultra', icon: '💎', label: 'Qualité Ultra', desc: 'Évalue 4 moteurs (OKLCH, Blue Noise, Lanczos-3)' },
  { id: 'custom', icon: '⚙️', label: 'Personnalisé', desc: 'Contrôle manuel de tous les réglages' },
];

function formatEta(
  pixels: number,
  cooldownSec: number,
  isAdmin: boolean,
  canUseBots: boolean,
  ownerBotPower = 8
): string {
  if (pixels <= 0) return 'Terminé !';
  if (isAdmin) {
    // Realistic throughput factoring slight network/batch overhead at very high cadences
    const effRate = ownerBotPower >= 500 ? ownerBotPower * 0.92 : ownerBotPower;
    const botSec = Math.max(1, Math.ceil(pixels / Math.max(1, effRate)));
    const pLabel = `bots ${ownerBotPower.toLocaleString('fr-FR')} px/s`;
    if (botSec < 60) return `~${botSec}s (${pLabel})`;
    const mins = Math.floor(botSec / 60);
    const remS = botSec % 60;
    if (mins < 60) return `~${mins}m ${String(remS).padStart(2, '0')}s (${pLabel})`;
    return `~${(botSec / 3600).toFixed(1)} h (${pLabel})`;
  }
  if (cooldownSec <= 0) {
    const sec = Math.max(1, Math.round(pixels / 8));
    return sec < 60 ? `~${sec}s (crayon 0s)` : `~${Math.round(sec / 60)} min (crayon 0s)`;
  }
  const totalMin = Math.round((pixels * Math.max(1, cooldownSec)) / 60);
  const label = canUseBots ? ' (bot lent / solo)' : ' (solo)';
  if (totalMin < 60) return `~${totalMin} min${label}`;
  const hrs = (totalMin / 60).toFixed(1);
  return `~${hrs} h${label}`;
}

export const TemplateModal: React.FC<TemplateModalProps> = ({
  templates,
  isAdmin,
  canUseBots = false,
  ownerBotPower = 8,
  cooldownSeconds = 60,
  engine,
  defaultX,
  defaultY,
  maxSizeKb,
  onAddTemplate,
  onUpdateTemplate,
  onDeleteTemplate,
  onAdminApplyTemplate,
  onJumpTo,
  onSelectActiveTemplate,
  onClose,
}) => {
  const maxW = isAdmin ? 3000 : 600;
  const [decoded, setDecoded] = useState<DecodedTemplateSource | null>(null);
  const [previewBg, setPreviewBg] = useState<'checker' | 'dark' | 'light'>('checker');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [targetWidth, setTargetWidth] = useState(80);
  const [widthDraft, setWidthDraft] = useState('80');
  const [posX, setPosX] = useState(defaultX);
  const [posY, setPosY] = useState(defaultY);

  const [preset, setPreset] = useState<TemplatePreset>('auto');
  const [variant, setVariant] = useState<TemplateVariant>('auto');
  const [resampleMode, setResampleMode] = useState<ResampleMode>('area');
  const [colorMetric, setColorMetric] = useState<ColorMetric>('oklch');
  const [ditherMode, setDitherMode] = useState<DitherMode>('ostromoukhov');
  const [ditherStrength, setDitherStrength] = useState(0.32);
  const [saturation, setSaturation] = useState(1.02);
  const [contrast, setContrast] = useState(1.02);
  const [brightness, setBrightness] = useState(0);
  const [sharpen, setSharpen] = useState(0.12);
  const [denoise, setDenoise] = useState(0);
  const [despeckle, setDespeckle] = useState(0);
  const [edgePreserve, setEdgePreserve] = useState(true);
  const [neutralLock, setNeutralLock] = useState(true);
  const [chromaticGuard, setChromaticGuard] = useState(true);
  const [paletteTier, setPaletteTier] = useState<PaletteTier>('256');
  const tierCap = paletteTier === '32' ? CLASSIC_PALETTE_COUNT : paletteTier === '64' ? EXTENDED_64_COUNT : PALETTE_COUNT;
  const classic32 = paletteTier === '32';
  const [maxQuality, setMaxQuality] = useState(false);
  const [reconvertTarget, setReconvertTarget] = useState<PixelTemplate | null>(null);
  const [previousVersions, setPreviousVersions] = useState<Record<string, PixelTemplate>>({});
  const [alphaThreshold, setAlphaThreshold] = useState(128);
  const [removeWhiteBg, setRemoveWhiteBg] = useState(false);
  const [maxColors, setMaxColors] = useState(0);
  const [allowedColors, setAllowedColors] = useState<number[]>(() => Array.from({ length: PALETTE_COUNT }, (_, i) => i));

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [compareView, setCompareView] = useState<'slider' | 'split' | 'converted' | 'original'>('slider');
  const [sliderPct, setSliderPct] = useState(50);
  const [dragOver, setDragOver] = useState(false);
  const [previewZoom, setPreviewZoom] = useState(2);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [converting, setConverting] = useState(false);
  const [preview, setPreview] = useState<TemplatePreviewResult | null>(null);
  const jobIdRef = useRef(0);
  const workerRef = useRef<Worker | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const computeTimerRef = useRef<number | null>(null);

  const terminateWorker = () => {
    if (workerRef.current) {
      try { workerRef.current.terminate(); } catch { /* ignore */ }
      workerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      terminateWorker();
    };
  }, []);

  const commitWidthDraft = (raw: string) => {
    const parsed = Math.floor(Number(raw));
    if (!Number.isFinite(parsed) || parsed < 4) return;
    const clamped = Math.max(4, Math.min(maxW, parsed));
    setTargetWidth(clamped);
    setWidthDraft(String(clamped));
  };

  const applyPresetValues = (p: TemplatePreset, detected?: Exclude<TemplatePreset, 'auto' | 'custom' | 'ultra'>, forceFullPalette = false) => {
    setPreset(p);
    if (p === 'custom') return;
    const cap = forceFullPalette ? PALETTE_COUNT : tierCap;
    if (p === 'ultra') {
      setVariant('ultra');
      setAllowedColors(Array.from({ length: cap }, (_, i) => i));
      return;
    }
    const key = p === 'auto' ? (detected ?? decoded?.detectedPreset ?? 'photo') : p;
    const d = PRESET_DEFAULTS[key];
    setResampleMode(d.resampleMode);
    setColorMetric(d.colorMetric);
    setDitherMode(d.ditherMode);
    setDitherStrength(d.ditherStrength);
    setSaturation(d.saturation);
    setContrast(d.contrast);
    setBrightness(d.brightness);
    setSharpen(d.sharpen);
    setDenoise(d.denoise);
    setEdgePreserve(d.edgePreserve);
    setNeutralLock(d.neutralLock);
    setChromaticGuard(d.chromaticGuard);
    setAlphaThreshold(d.alphaThreshold);
    setRemoveWhiteBg(d.removeWhiteBg);
    setMaxColors(d.maxColors);
    if (key === 'grayscale') {
      setAllowedColors(GRAYSCALE_PALETTE_INDICES.filter((i) => i < cap));
    } else {
      setAllowedColors(Array.from({ length: cap }, (_, i) => i));
    }
  };

  const resetParams = () => {
    setPaletteTier('256');
    setMaxQuality(false);
    setVariant('auto');
    applyPresetValues('auto', undefined, true);
    const w = decoded ? Math.min(maxW, Math.max(16, Math.min(120, decoded.naturalWidth))) : 80;
    setTargetWidth(w);
    setWidthDraft(String(w));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const loadImageFile = async (file: File) => {
    setError(null);
    setBusy(true);
    try {
      const maxBytes = (isAdmin ? 6144 : maxSizeKb) * 1024;
      const src = await decodeAndValidateImageFile(file, maxBytes);
      setDecoded(src);
      const suggestedW = src.detectedPreset === 'pixel_art'
        ? Math.min(maxW, src.naturalWidth)
        : Math.min(maxW, Math.max(24, Math.min(120, src.naturalWidth)));
      setTargetWidth(suggestedW);
      setWidthDraft(String(suggestedW));
      setPaletteTier('256');
      setDespeckle(0);
      applyPresetValues('auto', src.detectedPreset, true);
    } catch (err) {
      setError(`🛡️ ${err instanceof Error ? err.message : 'Erreur lors du chargement de l image.'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await loadImageFile(file);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError('Fichier JSON trop volumineux (limite de sécurité : 5 Mo).');
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      const imported = importTemplateFromJson(text);
      if (!imported) {
        setError('Fichier JSON de template invalide ou corrompu.');
        return;
      }
      onAddTemplate(imported);
      onSelectActiveTemplate?.(imported.id);
      setError(null);
    } catch {
      setError('Impossible de lire le fichier JSON.');
    }
    e.target.value = '';
  };

  // v44 True Multithreaded Web Worker Conversion Engine (Transferable ArrayBuffer + graceful main-thread fallback)
  useEffect(() => {
    if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current);
    if (computeTimerRef.current !== null) window.clearTimeout(computeTimerRef.current);
    if (!decoded) {
      terminateWorker();
      setPreview(null);
      setConverting(false);
      return;
    }
    const myJobId = ++jobIdRef.current;
    setConverting(true);
    const delayMs = targetWidth > 500 ? 260 : 120;

    const runOnMainThread = () => {
      if (jobIdRef.current !== myJobId) return;
      try {
        const result: TemplatePreviewResult =
          preset === 'auto' || preset === 'ultra'
            ? convertSourceToTemplateSmart(decoded, targetWidth, posX, posY, [], preset === 'ultra' ? 'ultra' : variant, {
                alphaThreshold,
                removeWhiteBg,
                maxColors,
                allowedColors,
                maxWidth: maxW,
                neutralLock,
                chromaticGuard,
                classic32,
                paletteTier,
                maxQuality,
              })
            : convertSourceToTemplate(decoded, targetWidth, posX, posY, [], {
                preset,
                resampleMode,
                colorMetric,
                ditherMode,
                ditherStrength,
                saturation,
                contrast,
                brightness,
                sharpen,
                denoise,
                despeckle,
                edgePreserve,
                neutralLock,
                chromaticGuard,
                classic32,
                paletteTier,
                maxQuality,
                alphaThreshold,
                removeWhiteBg,
                maxColors,
                allowedColors,
                maxWidth: maxW,
              });
        if (jobIdRef.current === myJobId) {
          setPreview(result);
          setConverting(false);
        }
      } catch {
        if (jobIdRef.current === myJobId) {
          setPreview(null);
          setConverting(false);
        }
      }
    };

    debounceTimerRef.current = window.setTimeout(() => {
      if (jobIdRef.current !== myJobId) return;
      // Use dedicated ES Module Web Worker so UI stays 60 FPS even during heavy 600..3000px conversions!
      if (typeof Worker !== 'undefined') {
        try {
          // Cancel any previous in-flight worker computation immediately
          terminateWorker();
          const workerUrl = new URL(`./workers/templateWorker.js?v=${encodeURIComponent(APP_BUILD_VERSION)}`, window.location.href);
          const wk = new Worker(workerUrl);
          workerRef.current = wk;

          wk.onmessage = (ev: MessageEvent) => {
            const data = ev.data;
            if (!data || data.jobId !== myJobId || jobIdRef.current !== myJobId) return;
            if (data.ok && data.pixelsBuffer instanceof ArrayBuffer) {
              const pixels = new Int16Array(data.pixelsBuffer);
              const tpl: PixelTemplate = {
                ...data.template,
                x: posX,
                y: posY,
                pixels,
                previewUrl: renderTemplatePreviewDataUrl(pixels, data.template.width, data.template.height),
              };
              setPreview({ template: tpl, stats: data.stats });
              setConverting(false);
            } else {
              runOnMainThread();
            }
          };

          wk.onerror = () => {
            terminateWorker();
            runOnMainThread();
          };

          const rgbaCopy = new Uint8ClampedArray(decoded.rgba);
          const smart = preset === 'auto' || preset === 'ultra';
          wk.postMessage(
            {
              jobId: myJobId,
              fileName: decoded.fileName,
              naturalWidth: decoded.naturalWidth,
              naturalHeight: decoded.naturalHeight,
              detectedPreset: decoded.detectedPreset,
              rgbaBuffer: rgbaCopy.buffer,
              targetWidth,
              x: posX,
              y: posY,
              disabledColors: [],
              smart,
              variant: preset === 'ultra' ? 'ultra' : variant,
              options: smart
                ? {
                    alphaThreshold,
                    removeWhiteBg,
                    maxColors,
                    allowedColors,
                    maxWidth: maxW,
                    neutralLock,
                    chromaticGuard,
                    classic32,
                    paletteTier,
                    maxQuality,
                  }
                : {
                    preset,
                    resampleMode,
                    colorMetric,
                    ditherMode,
                    ditherStrength,
                    saturation,
                    contrast,
                    brightness,
                    sharpen,
                    denoise,
                    despeckle,
                    edgePreserve,
                    neutralLock,
                    chromaticGuard,
                    classic32,
                    paletteTier,
                    maxQuality,
                    alphaThreshold,
                    removeWhiteBg,
                    maxColors,
                    allowedColors,
                    maxWidth: maxW,
                  },
            },
            [rgbaCopy.buffer]
          );
          return;
        } catch {
          terminateWorker();
        }
      }
      computeTimerRef.current = window.setTimeout(runOnMainThread, 16);
    }, delayMs);

    return () => {
      if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current);
      if (computeTimerRef.current !== null) window.clearTimeout(computeTimerRef.current);
    };
  }, [
    decoded,
    targetWidth,
    preset,
    variant,
    resampleMode,
    colorMetric,
    ditherMode,
    ditherStrength,
    saturation,
    contrast,
    brightness,
    sharpen,
    denoise,
    despeckle,
    edgePreserve,
    neutralLock,
    chromaticGuard,
    classic32,
    paletteTier,
    maxQuality,
    alphaThreshold,
    removeWhiteBg,
    maxColors,
    allowedColors,
    maxW,
  ]);

  const previewRemaining = useMemo(() => {
    if (!preview) return 0;
    const p = measureTemplateProgress({ ...preview.template, x: posX, y: posY }, engine);
    return Math.max(0, p.total - p.matched);
  }, [preview, posX, posY, engine]);

  const handleConfirmImport = () => {
    if (!preview) return;
    const outX = posX + preview.template.width > engine.width;
    const outY = posY + preview.template.height > engine.height;
    if (outX || outY) {
      const proceedOob = window.confirm(
        `Attention : ce template (${preview.template.width}×${preview.template.height} en ${posX}, ${posY}) dépasse les limites de la toile (${engine.width}×${engine.height}). Les pixels hors toile seront ignorés automatiquement. Continuer ?`
      );
      if (!proceedOob) return;
    }
    if (!reconvertTarget && preview.stats.opaquePixels > 100_000) {
      const proceedBig = window.confirm(
        `Template massif détecté (${preview.stats.opaquePixels.toLocaleString('fr-FR')} pixels opaques, ${preview.template.width}×${preview.template.height}). La sauvegarde locale utilisera IndexedDB pour éviter toute perte. Confirmer l'import ?`
      );
      if (!proceedBig) return;
    }
    if (reconvertTarget) {
      if (
        !window.confirm(
          `Remplacer la conversion de "${reconvertTarget.name}" (position ${reconvertTarget.x}, ${reconvertTarget.y} conservée) ? Les pixels déjà posés sur la toile ne seront pas modifiés.`
        )
      ) {
        return;
      }
      setPreviousVersions((prev) => ({ ...prev, [reconvertTarget.id]: reconvertTarget }));
      onUpdateTemplate(reconvertTarget.id, {
        pixels: preview.template.pixels,
        width: preview.template.width,
        height: preview.template.height,
        previewUrl: preview.template.previewUrl,
      });
      setReconvertTarget(null);
      setDecoded(null);
      return;
    }
    const freshTpl: PixelTemplate = {
      ...preview.template,
      id: generateUniqueTemplateId(),
      x: posX,
      y: posY,
      pixels: new Int16Array(preview.template.pixels),
    };
    onAddTemplate(freshTpl);
    onSelectActiveTemplate?.(freshTpl.id);
    setDecoded(null);
    onClose();
  };

  const toggleAllowedColor = (idx: number) => {
    setPreset('custom');
    setAllowedColors((prev) => {
      if (prev.includes(idx)) {
        return prev.length > 1 ? prev.filter((c) => c !== idx) : prev;
      }
      return [...prev, idx].sort((a, b) => a - b);
    });
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Gestionnaire de templates" onClick={onClose}>
      <div className="modal-card wide" style={{ height: 'auto', maxHeight: 'min(92vh, 880px)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>🖼️</span>
            <strong>Modèles Haute Fidélité ({templates.length})</strong>
          </div>
          <button type="button" className="btn btn-sm" aria-label="Fermer" onClick={onClose}>✕</button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Upload & Conversion Studio */}
          <div
            className={`stat-card tpl-drop-zone ${dragOver ? 'drag-over' : ''}`}
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
            onDragOver={(e) => {
              e.preventDefault();
              if (!dragOver) setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) loadImageFile(f);
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                Moteur perceptuel <strong>OKLCH + Ostromoukhov</strong> · {tierCap} couleurs · Glissez une image ici ou importez.
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <label className="btn btn-sm btn-primary" style={{ cursor: 'pointer' }}>
                  📁 Choisir une image
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleFileChange}
                    disabled={busy}
                    style={{ display: 'none' }}
                  />
                </label>
                <label className="btn btn-sm" style={{ cursor: 'pointer' }} title="Importer un template sauvegardé (.json)">
                  📂 Importer JSON
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={handleImportJson}
                    style={{ display: 'none' }}
                  />
                </label>
                {decoded && (
                  <button type="button" className="btn btn-sm" onClick={resetParams}>
                    ↺ Réinitialiser
                  </button>
                )}
              </div>
            </div>

            {error && <div style={{ color: '#f87171', fontSize: 12.5, fontWeight: 600 }}>{error}</div>}

            {/* 7 Visual Presets */}
            <div className="tpl-preset-grid">
              {PRESET_CARDS.map((pc) => (
                <button
                  key={pc.id}
                  type="button"
                  className={`tpl-preset-btn ${preset === pc.id ? 'active' : ''}`}
                  onClick={() => applyPresetValues(pc.id)}
                  title={pc.desc}
                >
                  <span style={{ fontSize: 15 }}>{pc.icon}</span>
                  <span style={{ fontWeight: 700, fontSize: 12 }}>{pc.label}</span>
                  {pc.id === 'auto' && decoded && (
                    <span style={{ fontSize: 10, color: '#34d399' }}>
                      ({decoded.detectedPreset.replace('_', ' ')})
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* v43 1-Click Intelligent Variants & Chromatic/Neutral Protection */}
            {(preset === 'auto' || preset === 'ultra') && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
                {([
                  { id: 'auto', label: '✨ Automatique' },
                  { id: 'fidelity', label: '🎯 Fidélité max' },
                  { id: 'details', label: '🔍 Détails' },
                  { id: 'clean', label: '🧹 Rendu propre' },
                  { id: 'ultra', label: '💎 Ultra' },
                ] as Array<{ id: TemplateVariant; label: string }>).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    className={`btn btn-sm ${(preset === 'ultra' ? 'ultra' : variant) === v.id ? 'btn-primary' : ''}`}
                    onClick={() => {
                      if (v.id === 'ultra') { setPreset('ultra'); setVariant('ultra'); }
                      else { setPreset('auto'); setVariant(v.id); }
                    }}
                  >
                    {v.label}
                  </button>
                ))}
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, marginLeft: 4, cursor: 'pointer' }}>
                  <input type="checkbox" checked={chromaticGuard} onChange={(e) => setChromaticGuard(e.target.checked)} />
                  <span>🛡️ Anti-parasites</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
                  <input type="checkbox" checked={neutralLock} onChange={(e) => setNeutralLock(e.target.checked)} />
                  <span>⚫ Gris/noirs purs</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={maxQuality}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setMaxQuality(on);
                      setResampleMode(on ? 'lanczos3' : 'area');
                    }}
                  />
                  <span>🌟 Lanczos-3</span>
                </label>
                <select
                  className="select"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                  value={paletteTier}
                  aria-label="Palette de conversion"
                  onChange={(e) => {
                    const nextTier = e.target.value as PaletteTier;
                    const cap = nextTier === '32' ? CLASSIC_PALETTE_COUNT : nextTier === '64' ? EXTENDED_64_COUNT : PALETTE_COUNT;
                    setPaletteTier(nextTier);
                    setAllowedColors(Array.from({ length: cap }, (_, i) => i));
                    setMaxColors((m) => (m > cap ? cap : m));
                  }}
                >
                  <option value="256">🎨 256 couleurs (v45 HD)</option>
                  <option value="64">🎨 64 couleurs (v41)</option>
                  <option value="32">🎨 32 couleurs (Classique)</option>
                </select>
              </div>
            )}
            {reconvertTarget && (
              <div style={{ fontSize: 12, padding: '6px 10px', borderRadius: 8, background: 'rgba(56, 189, 248, 0.14)', border: '1px solid rgba(56, 189, 248, 0.4)', marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span>🔄 Reconversion de <strong>{reconvertTarget.name}</strong> ({reconvertTarget.width}px en {reconvertTarget.x}, {reconvertTarget.y})</span>
                <button type="button" className="btn btn-sm" onClick={() => setReconvertTarget(null)}>Annuler</button>
              </div>
            )}

            {/* Dimensions & Position */}
            <div className="grid-3">
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>
                  Largeur (px, max {maxW})
                  {preview && ` · Hauteur auto : ${preview.template.height} px`}
                </label>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    className="input"
                    type="number"
                    min={4}
                    max={maxW}
                    value={widthDraft}
                    onChange={(e) => {
                      const val = e.target.value;
                      setWidthDraft(val);
                      const parsed = Math.floor(Number(val));
                      if (Number.isFinite(parsed) && parsed >= 4 && parsed <= maxW) {
                        setTargetWidth(parsed);
                      }
                    }}
                    onBlur={() => commitWidthDraft(widthDraft)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitWidthDraft(widthDraft);
                      }
                    }}
                  />
                  {converting && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      title="Annuler la conversion en cours"
                      onClick={() => {
                        jobIdRef.current++;
                        terminateWorker();
                        setConverting(false);
                      }}
                    >
                      ⏳ Annuler
                    </button>
                  )}
                </div>
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>Position X</label>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={engine.width - 1}
                  value={posX}
                  onChange={(e) => setPosX(Math.max(0, Math.min(engine.width - 1, Number(e.target.value) || 0)))}
                />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>Position Y</label>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={engine.height - 1}
                  value={posY}
                  onChange={(e) => setPosY(Math.max(0, Math.min(engine.height - 1, Number(e.target.value) || 0)))}
                />
              </div>
            </div>

            {/* Collapsible Advanced Controls */}
            <div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                {showAdvanced ? '▾ Masquer les réglages avancés' : '▸ Réglages avancés (tramage, netteté, contours, couleurs)'}
              </button>

              {showAdvanced && (
                <div style={{ marginTop: 10, padding: 11, borderRadius: 12, background: 'var(--bg-canvas)', border: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="grid-3">
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label>Rééchantillonnage</label>
                      <select
                        className="select"
                        value={resampleMode}
                        onChange={(e) => {
                          const mode = e.target.value as ResampleMode;
                          setPreset('custom');
                          setResampleMode(mode);
                          setMaxQuality(mode === 'lanczos3');
                        }}
                      >
                        <option value="area">Moyenne de surface linéaire (Recommandé)</option>
                        <option value="lanczos3">Lanczos-3 lumière linéaire (Détails HD)</option>
                        <option value="lanczos2">Lanczos-2 (Textes & Dorures)</option>
                        <option value="mitchell">Mitchell-Netravali (Portraits sans halo)</option>
                        <option value="catmull_rom">Catmull-Rom / Bicubique linéaire</option>
                        <option value="nearest">Nearest Neighbor (Pixel Art)</option>
                        <option value="smooth">Bilinéaire alpha prémultiplié</option>
                      </select>
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label>Conversion couleur</label>
                      <select className="select" value={colorMetric} onChange={(e) => { setPreset('custom'); setColorMetric(e.target.value as ColorMetric); }}>
                        <option value="oklch">OKLCH Anti-dérive (Recommandé)</option>
                        <option value="oklab">OKLab (Équilibré et fidèle)</option>
                        <option value="ciede2000">CIEDE2000 (Précision logos)</option>
                        <option value="lab">CIE Lab classique</option>
                      </select>
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label>Tramage</label>
                      <select className="select" value={ditherMode} onChange={(e) => { setPreset('custom'); setDitherMode(e.target.value as DitherMode); }}>
                        <option value="none">Aucun (Aplats & textes propres)</option>
                        <option value="ostromoukhov">Ostromoukhov adaptatif (Recommandé)</option>
                        <option value="sierra">Sierra Lite (Doux et rapide)</option>
                        <option value="sierra_full">Sierra complet (Dégradés fins)</option>
                        <option value="floyd_steinberg">Floyd Steinberg serpentin</option>
                        <option value="atkinson">Atkinson (Contours nets)</option>
                        <option value="stucki">Stucki (Photos riches)</option>
                        <option value="jjn">Jarvis-Judice-Ninke (JJN)</option>
                        <option value="burkes">Burkes serpentin (Doux)</option>
                        <option value="blue_noise">Blue Noise 16×16 (Organique)</option>
                        <option value="bayer">Bayer 4×4 ordonné (Rétro)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid-3" style={{ fontSize: 12 }}>
                    <label>
                      Intensité tramage : <strong>{Math.round(ditherStrength * 100)} %</strong>
                      <input type="range" min={0} max={1} step={0.05} value={ditherStrength} disabled={ditherMode === 'none'} onChange={(e) => { setPreset('custom'); setDitherStrength(Number(e.target.value)); }} style={{ width: '100%' }} />
                    </label>
                    <label>
                      Netteté : <strong>{Math.round(sharpen * 100)} %</strong>
                      <input type="range" min={0} max={1} step={0.05} value={sharpen} onChange={(e) => { setPreset('custom'); setSharpen(Number(e.target.value)); }} style={{ width: '100%' }} />
                    </label>
                    <label>
                      Réduction bruit bilatérale : <strong>{Math.round(denoise * 100)} %</strong>
                      <input type="range" min={0} max={1} step={0.05} value={denoise} onChange={(e) => { setPreset('custom'); setDenoise(Number(e.target.value)); }} style={{ width: '100%' }} />
                    </label>
                    <label>
                      Nettoyage pixels isolés : <strong>{Math.round(despeckle * 100)} %</strong>
                      <input type="range" min={0} max={1} step={0.05} value={despeckle} onChange={(e) => { setPreset('custom'); setDespeckle(Number(e.target.value)); }} style={{ width: '100%' }} />
                    </label>
                    <label>
                      Contraste : <strong>{Math.round(contrast * 100)} %</strong>
                      <input type="range" min={0.6} max={1.6} step={0.05} value={contrast} onChange={(e) => { setPreset('custom'); setContrast(Number(e.target.value)); }} style={{ width: '100%' }} />
                    </label>
                    <label>
                      Luminosité : <strong>{brightness > 0 ? `+${brightness}` : brightness}</strong>
                      <input type="range" min={-45} max={45} step={5} value={brightness} onChange={(e) => { setPreset('custom'); setBrightness(Number(e.target.value)); }} style={{ width: '100%' }} />
                    </label>
                    <label>
                      Saturation : <strong>{Math.round(saturation * 100)} %</strong>
                      <input type="range" min={0} max={1.8} step={0.05} value={saturation} onChange={(e) => { setPreset('custom'); setSaturation(Number(e.target.value)); }} style={{ width: '100%' }} />
                    </label>
                    <label>
                      Seuil transparence : <strong>{alphaThreshold}</strong>
                      <input type="range" min={10} max={250} step={5} value={alphaThreshold} onChange={(e) => { setPreset('custom'); setAlphaThreshold(Number(e.target.value)); }} style={{ width: '100%' }} />
                    </label>
                    <label>
                      Limite couleurs : <strong>{maxColors === 0 ? 'Toutes' : maxColors}</strong>
                      <input type="range" min={0} max={tierCap} step={1} value={Math.min(maxColors, tierCap)} onChange={(e) => { setPreset('custom'); setMaxColors(Number(e.target.value)); }} style={{ width: '100%' }} />
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, justifyContent: 'center' }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <input type="checkbox" checked={edgePreserve} onChange={(e) => { setPreset('custom'); setEdgePreserve(e.target.checked); }} />
                        Conserver les contours
                      </label>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <input type="checkbox" checked={removeWhiteBg} onChange={(e) => { setPreset('custom'); setRemoveWhiteBg(e.target.checked); }} />
                        Fond blanc → transparent
                      </label>
                    </div>
                  </div>

                  {/* Manual Allowed Palette Picker */}
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, fontSize: 11.5, flexWrap: 'wrap', gap: 6 }}>
                      <span>Couleurs autorisées ({allowedColors.length}/{tierCap}) :</span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="btn btn-sm" onClick={() => setAllowedColors(Array.from({ length: tierCap }, (_, i) => i))}>Toutes ({tierCap})</button>
                        <button type="button" className="btn btn-sm" onClick={() => { setPreset('grayscale'); setAllowedColors(GRAYSCALE_PALETTE_INDICES.filter((i) => i < tierCap)); }}>Gris purs</button>
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(16, minmax(0, 1fr))', gap: 3, maxHeight: 160, overflowY: 'auto', paddingRight: 2 }}>
                      {PALETTE_HEX.slice(0, tierCap).map((hex, i) => {
                        const on = allowedColors.includes(i);
                        return (
                          <button
                            key={`${i}_${hex}`}
                            type="button"
                            onClick={() => toggleAllowedColor(i)}
                            title={`#${i} ${PALETTE_NAMES[i]} (${hex})`}
                            style={{
                              height: 20,
                              borderRadius: 4,
                              background: hex,
                              border: on ? '2px solid #ff4500' : '1px solid var(--border)',
                              opacity: on ? 1 : 0.2,
                              cursor: 'pointer',
                            }}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Interactive Before / After Preview Panel */}
            {decoded && preview && (
              <div style={{ padding: 12, borderRadius: 12, background: 'var(--bg-canvas)', border: '1px solid rgba(255,69,0,0.4)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>
                    🔍 Aperçu exact avant importation · {preview.template.width}×{preview.template.height} px
                  </strong>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                    <button type="button" className={`btn btn-sm ${compareView === 'slider' ? 'btn-primary' : ''}`} onClick={() => setCompareView('slider')}>↔ Curseur</button>
                    <button type="button" className={`btn btn-sm ${compareView === 'split' ? 'btn-primary' : ''}`} onClick={() => setCompareView('split')}>Côte à côte</button>
                    <button type="button" className={`btn btn-sm ${compareView === 'converted' ? 'btn-primary' : ''}`} onClick={() => setCompareView('converted')}>{tierCap} couleurs</button>
                    <button type="button" className={`btn btn-sm ${compareView === 'original' ? 'btn-primary' : ''}`} onClick={() => setCompareView('original')}>Originale</button>
                    <select
                      className="select"
                      style={{ width: 'auto', padding: '3px 6px', fontSize: 11.5 }}
                      value={previewBg}
                      onChange={(e) => setPreviewBg(e.target.value as 'checker' | 'dark' | 'light')}
                      title="Fond de l aperçu"
                    >
                      <option value="checker">Fond : Damier</option>
                      <option value="dark">Fond : Noir</option>
                      <option value="light">Fond : Blanc</option>
                    </select>
                    <button type="button" className="btn btn-sm" onClick={() => setPreviewZoom((z) => Math.max(1, z - 1))}>−</button>
                    <span style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)' }}>{previewZoom}×</span>
                    <button type="button" className="btn btn-sm" onClick={() => setPreviewZoom((z) => Math.min(8, z + 1))}>+</button>
                  </div>
                </div>

                {compareView === 'slider' ? (
                  <div
                    className="tpl-preview-box tpl-slider-box"
                    style={previewBg === 'dark' ? { background: '#09090b' } : previewBg === 'light' ? { background: '#f8fafc' } : undefined}
                  >
                    <div className="tpl-slider-stage" style={{ width: `${Math.min(100, 48 + previewZoom * 11)}%` }}>
                      <img
                        src={preview.template.previewUrl}
                        alt="Aperçu converti"
                        className="tpl-slider-img tpl-slider-converted"
                      />
                      <div className="tpl-slider-orig-wrap" style={{ clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }}>
                        <img src={decoded.origPreviewUrl} alt="Image originale" className="tpl-slider-img" />
                      </div>
                      <div className="tpl-slider-divider" style={{ left: `${sliderPct}%` }}>
                        <span className="tpl-slider-knob">↔</span>
                      </div>
                      <span className="tpl-slider-badge left">Originale</span>
                      <span className="tpl-slider-badge right">{preview.stats.colorsUsed} coul.</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={sliderPct}
                        aria-label="Curseur de comparaison avant après"
                        className="tpl-slider-input"
                        onChange={(e) => setSliderPct(Number(e.target.value))}
                      />
                    </div>
                  </div>
                ) : (
                <div className={compareView === 'split' ? 'grid-2' : ''} style={{ gap: 10 }}>
                  {(compareView === 'split' || compareView === 'original') && (
                    <div
                      className="tpl-preview-box"
                      style={previewBg === 'dark' ? { background: '#09090b' } : previewBg === 'light' ? { background: '#f8fafc' } : undefined}
                    >
                      <div className="tpl-preview-tag">Originale ({decoded.naturalWidth}×{decoded.naturalHeight})</div>
                      <img
                        src={decoded.origPreviewUrl}
                        alt="Image originale"
                        style={{
                          width: `${Math.min(100, 45 + previewZoom * 12)}%`,
                          maxHeight: 220,
                          objectFit: 'contain',
                        }}
                      />
                    </div>
                  )}
                  {(compareView === 'split' || compareView === 'converted') && (
                    <div
                      className="tpl-preview-box"
                      style={previewBg === 'dark' ? { background: '#09090b' } : previewBg === 'light' ? { background: '#f8fafc' } : undefined}
                    >
                      <div className="tpl-preview-tag">Convertie ({preview.stats.colorsUsed} couleurs)</div>
                      <img
                        src={preview.template.previewUrl}
                        alt="Aperçu converti"
                        style={{
                          width: `${Math.min(100, 45 + previewZoom * 12)}%`,
                          maxHeight: 220,
                          objectFit: 'contain',
                          imageRendering: 'pixelated',
                        }}
                      />
                    </div>
                  )}
                </div>
                )}

                {preview.stats.topColors && preview.stats.topColors.length > 0 && (
                  <div className="tpl-top-colors-strip" title="Couleurs principales utilisées dans la conversion">
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 700 }}>Nuances clés :</span>
                    {preview.stats.topColors.slice(0, 12).map((tc) => (
                      <span
                        key={tc.idx}
                        className="tpl-top-color-dot"
                        style={{ background: PALETTE_HEX[tc.idx] }}
                        title={`${PALETTE_NAMES[tc.idx]} (${tc.count.toLocaleString('fr-FR')} px)`}
                      />
                    ))}
                  </div>
                )}

                {(posX + preview.template.width > engine.width || posY + preview.template.height > engine.height) && (
                  <div style={{ fontSize: 12, padding: '6px 10px', borderRadius: 8, background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.45)', color: '#fbbf24' }}>
                    ⚠️ Attention : à cette position ({posX}, {posY}), le template ({preview.template.width}×{preview.template.height}) dépasse la toile ({engine.width}×{engine.height}). Les pixels hors limites seront ignorés.
                  </div>
                )}

                {/* Live Stats & ETA Strip */}
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12, color: 'var(--text-muted)' }}>
                  <span>Pixels du dessin : <strong style={{ color: 'var(--text)' }}>{preview.stats.opaquePixels.toLocaleString('fr-FR')}</strong></span>
                  <span>Blancs du dessin : <strong style={{ color: 'var(--text)' }}>{preview.stats.whitePixels.toLocaleString('fr-FR')}</strong></span>
                  <span>Transparents ignorés : <strong style={{ color: 'var(--text)' }}>{preview.stats.transparentPixels.toLocaleString('fr-FR')}</strong></span>
                  <span>Couleurs : <strong style={{ color: 'var(--text)' }}>{preview.stats.colorsUsed}</strong></span>
                  {typeof preview.stats.qualityScore === 'number' && (
                    <span>Qualité : <strong style={{ color: '#38bdf8' }}>{preview.stats.qualityScore}/100</strong></span>
                  )}
                  {typeof preview.stats.nonWhiteQualityScore === 'number' && (
                    <span>Hors fond : <strong style={{ color: '#60a5fa' }}>{preview.stats.nonWhiteQualityScore}/100</strong></span>
                  )}
                  {typeof preview.stats.hueFidelity === 'number' && (
                    <span>Teintes : <strong style={{ color: '#f59e0b' }}>{preview.stats.hueFidelity}%</strong></span>
                  )}
                  {typeof preview.stats.ssimScore === 'number' && (
                    <span>SSIM : <strong style={{ color: '#a78bfa' }}>{preview.stats.ssimScore}</strong></span>
                  )}
                  {typeof preview.stats.psnr === 'number' && (
                    <span>PSNR : <strong style={{ color: '#e2e8f0' }}>{preview.stats.psnr} dB</strong></span>
                  )}
                  {(preview.stats.parasiticPixelsFixed ?? 0) > 0 && (
                    <span>Parasites corrigés : <strong style={{ color: '#34d399' }}>{preview.stats.parasiticPixelsFixed?.toLocaleString('fr-FR')}</strong></span>
                  )}
                  <span>Restants à poser : <strong style={{ color: '#ff4500' }}>{previewRemaining.toLocaleString('fr-FR')}</strong></span>
                  <span>Temps estimé : <strong style={{ color: '#34d399' }}>{formatEta(previewRemaining, cooldownSeconds, isAdmin, canUseBots, ownerBotPower)}</strong></span>
                </div>

                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  {preview.template.previewUrl && (
                    <a
                      className="btn btn-sm"
                      href={preview.template.previewUrl}
                      download={`${preview.template.name.replace(/[^a-z0-9_-]/gi, '_')}_${preview.template.width}x${preview.template.height}.png`}
                    >
                      ⬇️ Exporter PNG
                    </a>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => setDecoded(null)}>Annuler</button>
                  <button type="button" className="btn btn-primary" onClick={handleConfirmImport}>
                    ✅ Valider et placer ce template
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Saved Templates List */}
          {templates.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)', fontSize: 13 }}>
              Aucun template chargé. Choisissez une image ci-dessus pour obtenir un aperçu 256 couleurs instantané.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {templates.map((tpl) => {
                const rawProg = measureTemplateProgress(tpl, engine);
                const remaining = Math.max(0, rawProg.total - rawProg.matched);
                const percent = rawProg.corrupted
                  ? 0
                  : rawProg.total > 0
                  ? Math.round((rawProg.matched / rawProg.total) * 100)
                  : 0;
                return (
                  <div key={tpl.id} style={{ padding: 12, borderRadius: 12, background: 'var(--bg-canvas)', border: '1px solid var(--border)', display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
                    <img
                      src={tpl.previewUrl}
                      alt={tpl.name}
                      style={{ width: 64, height: 64, objectFit: 'contain', imageRendering: 'pixelated', background: '#111', borderRadius: 8 }}
                    />
                    <div style={{ flex: 1, minWidth: 220 }}>
                      {renamingId === tpl.id ? (
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <input
                            className="input"
                            style={{ padding: '4px 8px', fontSize: 13 }}
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && renameDraft.trim()) {
                                onUpdateTemplate(tpl.id, { name: renameDraft.trim() });
                                setRenamingId(null);
                              } else if (e.key === 'Escape') {
                                setRenamingId(null);
                              }
                            }}
                            autoFocus
                          />
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              if (renameDraft.trim()) onUpdateTemplate(tpl.id, { name: renameDraft.trim() });
                              setRenamingId(null);
                            }}
                          >
                            OK
                          </button>
                        </div>
                      ) : (
                        <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span>{tpl.locked ? '🔒 ' : ''}{tpl.name} ({tpl.width}×{tpl.height})</span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '2px 6px', fontSize: 11 }}
                            title="Renommer ce template"
                            onClick={() => {
                              setRenamingId(tpl.id);
                              setRenameDraft(tpl.name);
                            }}
                          >
                            ✏️
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '2px 6px', fontSize: 11 }}
                            title="Dupliquer ce template"
                            onClick={() => {
                              const copy: PixelTemplate = {
                                ...tpl,
                                id: generateUniqueTemplateId(),
                                name: `${tpl.name} (copie)`,
                                x: Math.min(engine.width - 1, tpl.x + 12),
                                y: Math.min(engine.height - 1, tpl.y + 12),
                                locked: false,
                                pixels: new Int16Array(tpl.pixels),
                              };
                              onAddTemplate(copy);
                            }}
                          >
                            📄
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '2px 6px', fontSize: 11 }}
                            title="Exporter ce template en JSON (sauvegarde locale)"
                            onClick={() => {
                              const blob = new Blob([exportTemplateToJson(tpl)], { type: 'application/json' });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = `${tpl.name.replace(/[^a-z0-9_-]/gi, '_')}.rplace.json`;
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                          >
                            💾
                          </button>
                        </div>
                      )}
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', margin: '4px 0' }}>
                        {rawProg.corrupted
                          ? '⚠️ Données du template incomplètes (reconvertissez-le).'
                          : `Progression : ${rawProg.matched.toLocaleString('fr-FR')} / ${rawProg.total.toLocaleString('fr-FR')} px (${percent} %) · Restants : ${remaining.toLocaleString('fr-FR')}${rawProg.outOfBounds > 0 ? ` · ${rawProg.outOfBounds.toLocaleString('fr-FR')} hors toile` : ''}`}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
                        <label style={{ fontSize: 11.5 }}>X:
                          <input className="input" disabled={Boolean(tpl.locked)} style={{ width: 70, padding: '4px 6px', marginLeft: 4 }} type="number" value={tpl.x} onChange={(e) => onUpdateTemplate(tpl.id, { x: Number(e.target.value) })} />
                        </label>
                        <label style={{ fontSize: 11.5 }}>Y:
                          <input className="input" disabled={Boolean(tpl.locked)} style={{ width: 70, padding: '4px 6px', marginLeft: 4 }} type="number" value={tpl.y} onChange={(e) => onUpdateTemplate(tpl.id, { y: Number(e.target.value) })} />
                        </label>
                        <label style={{ fontSize: 11.5 }}>Mode:
                          <select
                            className="select"
                            style={{ width: 'auto', padding: '4px 6px', marginLeft: 4, fontSize: 11.5 }}
                            value={tpl.displayMode ?? 'all'}
                            onChange={(e) => onUpdateTemplate(tpl.id, { displayMode: e.target.value as TemplateDisplayMode })}
                          >
                            <option value="all">Complet</option>
                            <option value="missing">Manquants seuls</option>
                            <option value="errors">Erreurs surlignées</option>
                            <option value="outline">Contour</option>
                          </select>
                        </label>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="btn btn-sm" onClick={() => onUpdateTemplate(tpl.id, { locked: !tpl.locked })}>
                        {tpl.locked ? '🔓 Déverrouiller' : '🔒 Verrouiller'}
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => onUpdateTemplate(tpl.id, { visible: !tpl.visible })}>
                        {tpl.visible ? 'Masquer' : 'Afficher'}
                      </button>
                      {onJumpTo && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            onJumpTo(tpl.x + Math.floor(tpl.width / 2), tpl.y + Math.floor(tpl.height / 2));
                            onSelectActiveTemplate?.(tpl.id);
                            onClose();
                          }}
                        >
                          📍 Voir sur la toile
                        </button>
                      )}
                      {!tpl.locked && (
                        <>
                          <button type="button" className="btn btn-sm" onClick={() => onUpdateTemplate(tpl.id, transformTemplate(tpl, 'rotate'))}>↻ 90°</button>
                          <button type="button" className="btn btn-sm" onClick={() => onUpdateTemplate(tpl.id, transformTemplate(tpl, 'flipH'))}>⇄</button>
                          <button type="button" className="btn btn-sm" onClick={() => onUpdateTemplate(tpl.id, transformTemplate(tpl, 'flipV'))}>⇅</button>
                        </>
                      )}
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              if (window.confirm(`Appliquer ${rawProg.total} pixels de "${tpl.name}" directement sur la toile ?`)) {
                                onAdminApplyTemplate(tpl, false);
                                onClose();
                              }
                            }}
                          >
                            ⚡ Appliquer
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            style={{ background: '#0ea5e9' }}
                            onClick={() => {
                              if (window.confirm(`Appliquer ${rawProg.total} pixels de "${tpl.name}" ET protéger sa zone ?`)) {
                                onAdminApplyTemplate(tpl, true);
                                onClose();
                              }
                            }}
                          >
                            ⚡🔒 + Protéger
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="Reconvertir ce template en conservant sa position et ses dimensions"
                        onClick={() => {
                          setReconvertTarget(tpl);
                          setTargetWidth(tpl.width);
                          setWidthDraft(String(tpl.width));
                          setPosX(tpl.x);
                          setPosY(tpl.y);
                          setPreset('auto');
                        }}
                      >
                        🔄 Reconvertir
                      </button>
                      {previousVersions[tpl.id] && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Revenir à l'ancienne conversion de ce template"
                          onClick={() => {
                            const old = previousVersions[tpl.id];
                            onUpdateTemplate(tpl.id, {
                              pixels: old.pixels,
                              width: old.width,
                              height: old.height,
                              previewUrl: old.previewUrl,
                            });
                            setPreviousVersions((p) => {
                              const next = { ...p };
                              delete next[tpl.id];
                              return next;
                            });
                          }}
                        >
                          ↩️ Ancienne
                        </button>
                      )}
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => onDeleteTemplate(tpl.id)}>Suppr</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
