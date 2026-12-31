import React from 'react';

export interface FlagOption {
  code: string;
  label: string;
}

export const OWNER_FLAG_OPTIONS: readonly FlagOption[] = [
  { code: 'BZH', label: 'Bretagne (Gwenn ha Du)' },
  { code: 'TRANS', label: 'Trans' },
  { code: 'GAY', label: 'Gay / Pride' },
  { code: 'IL', label: 'Israël' },
  { code: 'FR', label: 'France' },
  { code: 'PS', label: 'Palestine' },
  { code: 'US', label: 'États-Unis' },
  { code: 'GB', label: 'Royaume-Uni' },
  { code: 'JP', label: 'Japon' },
  { code: 'DE', label: 'Allemagne' },
  { code: 'ES', label: 'Espagne' },
  { code: 'IT', label: 'Italie' },
  { code: 'BE', label: 'Belgique' },
  { code: 'CH', label: 'Suisse' },
  { code: 'CA', label: 'Canada' },
  { code: 'BR', label: 'Brésil' },
  { code: 'MA', label: 'Maroc' },
  { code: 'DZ', label: 'Algérie' },
  { code: 'TN', label: 'Tunisie' },
  { code: 'TR', label: 'Turquie' },
  { code: 'UA', label: 'Ukraine' },
  { code: 'RU', label: 'Russie' },
  { code: 'CN', label: 'Chine' },
  { code: 'KR', label: 'Corée du Sud' },
  { code: 'MX', label: 'Mexique' },
  { code: 'PL', label: 'Pologne' },
  { code: 'PT', label: 'Portugal' },
  { code: 'NL', label: 'Pays-Bas' },
  { code: 'SE', label: 'Suède' },
  { code: 'NO', label: 'Norvège' },
  { code: 'IE', label: 'Irlande' },
  { code: 'GR', label: 'Grèce' },
  { code: 'AU', label: 'Australie' },
  { code: 'IN', label: 'Inde' },
  { code: 'AR', label: 'Argentine' },
  { code: 'PIRATE', label: 'Pirate' },
];

export const OWNER_COLOR_PRESETS: readonly { name: string; hex: string }[] = [
  { name: 'Crimson Overlord', hex: '#FF1E42' },
  { name: 'Imperial Gold', hex: '#FFB800' },
  { name: 'Void Violet', hex: '#B44AC0' },
  { name: 'Cyber Cyan', hex: '#00E5FF' },
  { name: 'Venom Emerald', hex: '#00E676' },
];

let cachedCountryCode: string | null = null;

export async function detectUserCountryFlag(): Promise<string> {
  if (cachedCountryCode) return cachedCountryCode;
  try {
    const hasAbort = typeof AbortController !== 'undefined';
    const ctrl = hasAbort ? new AbortController() : null;
    const timer = ctrl ? window.setTimeout(() => ctrl.abort(), 2500) : 0;
    const res = await fetch('https://api.country.is/', ctrl ? { signal: ctrl.signal } : undefined);
    if (timer) window.clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as { country?: string };
      if (data.country && /^[A-Z]{2}$/.test(data.country)) {
        cachedCountryCode = data.country;
        return cachedCountryCode;
      }
    }
  } catch {
    // fallback to browser language region
  }
  try {
    const lang = navigator.language || 'fr-FR';
    const parts = lang.split('-');
    if (parts.length >= 2 && /^[A-Za-z]{2}$/.test(parts[1])) {
      cachedCountryCode = parts[1].toUpperCase();
      return cachedCountryCode;
    }
  } catch {
    // ignore
  }
  cachedCountryCode = 'FR';
  return cachedCountryCode;
}

export const FlagBadge: React.FC<{ code?: string; size?: number }> = ({ code, size = 18 }) => {
  const c = (code || 'FR').toUpperCase();
  const h = Math.round(size * 0.68);
  const style: React.CSSProperties = {
    display: 'inline-block',
    verticalAlign: 'middle',
    width: size,
    height: h,
    borderRadius: 2,
    overflow: 'hidden',
    flexShrink: 0,
    boxShadow: '0 0 0 1px rgba(255,255,255,0.2)',
  };

  if (c === 'BZH') {
    // Crisp Breton Gwenn ha Du SVG
    return (
      <svg viewBox="0 0 27 18" style={style} aria-label="Bretagne">
        <rect width="27" height="18" fill="#FFFFFF" />
        <rect y="0" width="27" height="2" fill="#000000" />
        <rect y="4" width="27" height="2" fill="#000000" />
        <rect y="8" width="27" height="2" fill="#000000" />
        <rect y="12" width="27" height="2" fill="#000000" />
        <rect y="16" width="27" height="2" fill="#000000" />
        <rect width="11" height="8" fill="#FFFFFF" />
        <circle cx="2.2" cy="2" r="0.85" fill="#000000" />
        <circle cx="5.5" cy="2" r="0.85" fill="#000000" />
        <circle cx="8.8" cy="2" r="0.85" fill="#000000" />
        <circle cx="3.8" cy="4.2" r="0.85" fill="#000000" />
        <circle cx="7.2" cy="4.2" r="0.85" fill="#000000" />
        <circle cx="2.2" cy="6.2" r="0.85" fill="#000000" />
        <circle cx="5.5" cy="6.2" r="0.85" fill="#000000" />
        <circle cx="8.8" cy="6.2" r="0.85" fill="#000000" />
      </svg>
    );
  }

  if (c === 'TRANS') {
    return (
      <svg viewBox="0 0 25 15" style={style} aria-label="Trans">
        <rect y="0" width="25" height="3" fill="#5BCEFA" />
        <rect y="3" width="25" height="3" fill="#F5A9B8" />
        <rect y="6" width="25" height="3" fill="#FFFFFF" />
        <rect y="9" width="25" height="3" fill="#F5A9B8" />
        <rect y="12" width="25" height="3" fill="#5BCEFA" />
      </svg>
    );
  }

  if (c === 'GAY') {
    return (
      <svg viewBox="0 0 24 18" style={style} aria-label="Pride">
        <rect y="0" width="24" height="3" fill="#E40303" />
        <rect y="3" width="24" height="3" fill="#FF8C00" />
        <rect y="6" width="24" height="3" fill="#FFED00" />
        <rect y="9" width="24" height="3" fill="#008026" />
        <rect y="12" width="24" height="3" fill="#24408E" />
        <rect y="15" width="24" height="3" fill="#732982" />
      </svg>
    );
  }

  if (c === 'PIRATE') {
    return (
      <svg viewBox="0 0 24 16" style={style} aria-label="Pirate">
        <rect width="24" height="16" fill="#0b0c10" />
        <circle cx="12" cy="7" r="3.4" fill="#FFFFFF" />
        <circle cx="10.8" cy="6.8" r="0.8" fill="#0b0c10" />
        <circle cx="13.2" cy="6.8" r="0.8" fill="#0b0c10" />
        <path d="M7 13 L17 9 M7 9 L17 13" stroke="#FFFFFF" strokeWidth="1.4" />
      </svg>
    );
  }

  if (/^[A-Z]{2}$/.test(c)) {
    return (
      <img
        src={`https://flagcdn.com/w20/${c.toLowerCase()}.png`}
        alt={c}
        title={c}
        style={{ ...style, objectFit: 'cover' }}
        loading="lazy"
      />
    );
  }

  return <span style={{ fontSize: 12 }}>🌍</span>;
};
