/**
 * v46.4 Device Compatibility & Adaptive Performance Capability Detector.
 * Safely detects low-RAM phones, older Android/iOS browsers, reduced-motion preferences,
 * and missing modern Web APIs without throwing on legacy runtimes.
 */
export interface DeviceCapabilities {
  deviceMemoryGb: number | null;
  hardwareConcurrency: number;
  isTouch: boolean;
  isOldMobile: boolean;
  prefersReducedMotion: boolean;
  hasModuleWorker: boolean;
  hasWorker: boolean;
  hasIndexedDb: boolean;
  hasEventSource: boolean;
  isSlowNetwork: boolean;
  recommendedPerfMode: 'auto' | 'eco' | 'ultra_light';
  maxSafeDpr: number;
}

export function detectDeviceCapabilities(): DeviceCapabilities {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      deviceMemoryGb: null,
      hardwareConcurrency: 4,
      isTouch: false,
      isOldMobile: false,
      prefersReducedMotion: false,
      hasModuleWorker: false,
      hasWorker: false,
      hasIndexedDb: false,
      hasEventSource: false,
      isSlowNetwork: false,
      recommendedPerfMode: 'auto',
      maxSafeDpr: 2,
    };
  }

  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  const deviceMemoryGb = typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 ? nav.deviceMemory : null;
  const hardwareConcurrency =
    typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency > 0
      ? navigator.hardwareConcurrency
      : 2;
  const ua = navigator.userAgent || '';
  const isTouch = 'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0;

  // Detect older iOS (< 15) or older Android (< 10) or Go/Lite WebViews
  let isOldMobile = false;
  const iosMatch = ua.match(/OS (\d+)_/i);
  if (iosMatch && Number(iosMatch[1]) < 15) isOldMobile = true;
  const androidMatch = ua.match(/Android (\d+)/i);
  if (androidMatch && Number(androidMatch[1]) < 10) isOldMobile = true;

  let prefersReducedMotion = false;
  try {
    prefersReducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    prefersReducedMotion = false;
  }

  const hasWorker = typeof Worker !== 'undefined';
  const hasModuleWorker = hasWorker && !isOldMobile;
  const hasIndexedDb = typeof indexedDB !== 'undefined';
  const hasEventSource = typeof EventSource !== 'undefined';
  const conn = nav.connection;
  const isSlowNetwork = Boolean(
    conn && (conn.saveData || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g')
  );

  let recommendedPerfMode: 'auto' | 'eco' | 'ultra_light' = 'auto';
  if (
    prefersReducedMotion ||
    isOldMobile ||
    (deviceMemoryGb !== null && deviceMemoryGb <= 2) ||
    hardwareConcurrency <= 2
  ) {
    recommendedPerfMode = 'ultra_light';
  } else if (
    isTouch &&
    ((deviceMemoryGb !== null && deviceMemoryGb <= 4) || hardwareConcurrency <= 4)
  ) {
    recommendedPerfMode = 'eco';
  }

  const maxSafeDpr =
    recommendedPerfMode === 'ultra_light' ? 1 : recommendedPerfMode === 'eco' ? 1.5 : 2;

  return {
    deviceMemoryGb,
    hardwareConcurrency,
    isTouch,
    isOldMobile,
    prefersReducedMotion,
    hasModuleWorker,
    hasWorker,
    hasIndexedDb,
    hasEventSource,
    isSlowNetwork,
    recommendedPerfMode,
    maxSafeDpr,
  };
}
