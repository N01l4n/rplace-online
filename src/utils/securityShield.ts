// Cybersecurity & Anti-Bot Shield for r/place Online

const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(action: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const prev = (rateBuckets.get(action) ?? []).filter((ts) => now - ts < windowMs);
  if (prev.length >= maxRequests) {
    const oldest = prev[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    rateBuckets.set(action, prev);
    return { allowed: false, retryAfterSec };
  }
  prev.push(now);
  rateBuckets.set(action, prev);
  return { allowed: true, retryAfterSec: 0 };
}

export function sanitizeText(input: string, maxLen: number): string {
  return input
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\uFEFF]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function isValidHexColor(hex: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(hex);
}

export function enforceFrameBusting(): void {
  try {
    if (window.top && window.top !== window.self) {
      window.top.location.replace(window.self.location.href);
    }
  } catch {
    // Cross-origin frame blocked
  }
}

// Lightweight SHA-256 Proof-of-Work challenge for account creation (slows down scripted signup bots)
export async function computeSignupPow(seed: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return 'fallback';
  const enc = new TextEncoder();
  for (let nonce = 0; nonce < 50000; nonce++) {
    const buf = await crypto.subtle.digest('SHA-256', enc.encode(`${seed}:${nonce}`));
    const bytes = new Uint8Array(buf);
    // Require 10 leading zero bits (~1024 iterations, ~5-15ms for humans, costly for mass bot farms)
    if (bytes[0] === 0 && (bytes[1] & 0xc0) === 0) {
      return String(nonce);
    }
  }
  return '0';
}
