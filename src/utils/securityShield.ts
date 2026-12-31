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
    // Cross-origin clickjacking frame detected: neutralize embedded interaction cleanly (ISO 27001 A.8.26)
    try {
      const root = document.getElementById('root');
      if (root) {
        root.textContent = '';
        const box = document.createElement('div');
        box.style.cssText = 'width:100%;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#0c0e13;color:#f3f5f8;padding:24px;text-align:center;font-family:system-ui,sans-serif;';
        const title = document.createElement('strong');
        title.textContent = 'Protection anti-clickjacking active';
        const desc = document.createElement('p');
        desc.style.cssText = 'font-size:13px;color:#9aa3b2;max-width:360px;margin:0;';
        desc.textContent = 'r/place Online ne peut pas fonctionner dans un cadre externe. Ouvrez le site officiel directement.';
        const link = document.createElement('a');
        link.href = window.self.location.href;
        link.target = '_top';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Ouvrir r/place Online';
        link.style.cssText = 'background:#ff4500;color:#fff;text-decoration:none;padding:10px 20px;border-radius:999px;font-weight:700;font-size:13.5px;';
        box.appendChild(title);
        box.appendChild(desc);
        box.appendChild(link);
        root.appendChild(box);
      }
    } catch {
      // ignore
    }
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
