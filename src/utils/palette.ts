export const CLASSIC_PALETTE_COUNT = 32;
export const EXTENDED_64_COUNT = 64;
export const PALETTE_COUNT = 256;
export const PALETTE_MASK = 255;

/**
 * 256-color perceptual palette (v45):
 * - Indices 0..31:  STRICTLY identical to historical r/place 32 colors (UNCHANGED)
 * - Indices 32..63: STRICTLY identical to v41.1 extended 64 colors (UNCHANGED)
 * - Indices 64..255: 192 perceptually curated colors across Reds (Stade Rennais / scarlet / crimson),
 *   Metallics & Golds, Natural Skin Tones, Hair & Earth Browns, Fine Neutrals, Oranges,
 *   Yellows/Limes, Forest/Teal Greens, Sky/Ocean/Navy Blues, Purples & Pinks/Pastels.
 */
export const RPLACE_PALETTE_HEX: readonly string[] = [
  // 0..31: Historical 32 colors (STRICTLY UNCHANGED)
  '#6D001A', '#BE0039', '#FF4500', '#FFA800', '#FFD635', '#FFF8B8',
  '#00A368', '#00CC78', '#7EED56', '#00756F', '#009EAA', '#00CCC0',
  '#2450A4', '#3690EA', '#51E9F4', '#493AC1', '#6A5CFF', '#94B3FF',
  '#811E9F', '#B44AC0', '#E4ABFF', '#DE107F', '#FF3881', '#FF99AA',
  '#6D482F', '#9C6926', '#FFB470', '#000000', '#515252', '#898D90',
  '#D4D7D9', '#FFFFFF',
  // 32..63: v41.1 extended 64 colors (STRICTLY UNCHANGED)
  '#262626', '#6D6F73', '#AEB2B7', '#EFEFEF',
  '#FFE5D0', '#F5C6A5', '#E0A37E', '#C6865A', '#8D5524', '#5C3317',
  '#D2B48C', '#A67B5B', '#7B4B2A', '#4A2511',
  '#FFF275', '#F4C430', '#D4A017', '#B8860B',
  '#D9F99D', '#4D7C0F', '#166534', '#0F4C3A', '#6B8E23',
  '#BAE6FD', '#38BDF8', '#1D4ED8', '#1E3A8A', '#0E7490',
  '#FDA4AF', '#C084FC', '#991B1B', '#312E81',
  // 64..81: 18 Pure Reds, Football Reds, Scarlets, Crimsons & Wine Shadows
  '#FF0000', '#E60012', '#D90416', '#C80815', '#B8000C', '#A3000B',
  '#8B0000', '#730008', '#58000A', '#FF1E26', '#FF3B30', '#F0323C',
  '#E04850', '#CC2936', '#B01E28', '#941B24', '#7A1620', '#4A040E',
  // 82..99: 18 Golds, Metallics, Champagnes, Ambers, Bronzes & Coppers
  '#FFFCE0', '#FFF3B0', '#FFE57F', '#FFD13B', '#F5BE0B', '#E5A910',
  '#D4930D', '#C27E0A', '#A66808', '#8A5206', '#6E3E05', '#522B04',
  '#FFE0A3', '#E8B86D', '#C9973E', '#B57C2A', '#9E6220', '#804914',
  // 100..123: 24 Natural Skin Tones, Lips, Cheeks & Facial Shadows
  '#FFF5EC', '#FFECE0', '#FDE0CC', '#FAD4BA', '#F3C2A4', '#EBB08D',
  '#E29D78', '#D68C67', '#C87B56', '#B86B48', '#A35B3A', '#8C4B2E',
  '#733B23', '#592C19', '#401E11', '#F2B8B5', '#E08E8A', '#C76B6B',
  '#A64B4D', '#D9A796', '#BF8A76', '#9E6C5A', '#7A4E3F', '#5E3A2E',
  // 124..141: 18 Hair Shades & Earth Browns
  '#FAF0CA', '#EED9A4', '#DFC07A', '#C9A35B', '#B08848', '#966D3B',
  '#7D5630', '#634023', '#4C2E18', '#382010', '#26150B', '#1A0E07',
  '#A84A24', '#8C3A1B', '#6E2C14', '#B89B7A', '#8B735B', '#594A3C',
  // 142..159: 18 Fine Neutrals (Cool/Warm Grays, Anthracites, Silvers, Ivories)
  '#0D0D0F', '#17171A', '#2E2F33', '#3D3F45', '#5E6168', '#7B7F87',
  '#9BA0A8', '#BCC0C7', '#DCE0E5', '#F7F8FA', '#1C1A18', '#383430',
  '#59534D', '#7A736B', '#9E968D', '#C2BBB2', '#E6E1DA', '#FAF7F0',
  // 160..173: 14 Oranges & Terracottas
  '#FF6B00', '#FF851B', '#FFA040', '#FFBF75', '#E65100', '#CC4400',
  '#B33A00', '#D95F2B', '#E87A48', '#C4501C', '#9C3812', '#FF944D',
  '#FFD2A6', '#73280C',
  // 174..185: 12 Yellows & Limes
  '#FFFF00', '#FFEA00', '#FFE066', '#FFF49C', '#E6C200', '#C4A000',
  '#9E8200', '#CCFF00', '#B2E62E', '#99CC33', '#7AA824', '#E8F5A2',
  // 186..203: 18 Natural, Forest, Emerald & Teal Greens
  '#0A2E1A', '#114226', '#1B5E34', '#267A44', '#339955', '#4BB86B',
  '#70D488', '#A3EBB1', '#D1FAE5', '#3A5A28', '#557A36', '#7A9E48',
  '#A2BD6B', '#004D40', '#00695C', '#00897B', '#26A69A', '#80CBC4',
  // 204..225: 22 Sky, Ocean, Royal, Navy & Cyan Blues
  '#0A1633', '#0F2557', '#16367A', '#1D469E', '#2563EB', '#3B82F6',
  '#60A5FA', '#93C5FD', '#DBEAFE', '#082F49', '#0C4A6E', '#0369A1',
  '#0284C7', '#0EA5E9', '#38C6F4', '#7DD3FC', '#CFFAFE', '#2C3E50',
  '#475569', '#64748B', '#94A3B8', '#006064',
  // 226..241: 16 Purples, Indigos & Violets
  '#1E1B4B', '#31236B', '#4338CA', '#5B4EE6', '#818CF8', '#C7D2FE',
  '#3B0764', '#581C87', '#7E22CE', '#9333EA', '#A855F7', '#D8B4FE',
  '#F3E8FF', '#4A1D4D', '#702963', '#9D4EDD',
  // 242..255: 14 Pinks, Magentas & Soft Pastels
  '#500724', '#831843', '#BE185D', '#DB2777', '#EC4899', '#F472B6',
  '#F9A8D4', '#FCE7F3', '#FFE4E6', '#FB7185', '#E11D48', '#9F1239',
  '#FEF3C7', '#F1F5F9',
];

export const PALETTE_HEX = RPLACE_PALETTE_HEX;

export const PALETTE_NAMES: readonly string[] = [
  // 0..31 (historical)
  'Bordeaux', 'Rouge foncé', 'Rouge orangé', 'Orange', 'Jaune', 'Jaune pâle',
  'Vert foncé', 'Vert', 'Vert clair', 'Sarcelle foncé', 'Sarcelle', 'Turquoise',
  'Bleu foncé', 'Bleu', 'Bleu clair', 'Indigo', 'Pervenche', 'Lavande',
  'Violet foncé', 'Violet', 'Violet pâle', 'Magenta', 'Rose', 'Rose clair',
  'Marron foncé', 'Marron', 'Beige', 'Noir', 'Gris foncé', 'Gris',
  'Gris clair', 'Blanc',
  // 32..63 (v41.1 extended)
  'Charbon', 'Gris ardoise', 'Argent', 'Blanc cassé',
  'Ivoire peau', 'Pêche clair', 'Carnation', 'Caramel peau', 'Ambre peau', 'Cacao',
  'Sable', 'Taupe', 'Châtaigne', 'Expresso',
  'Citron doux', 'Or clair', 'Or antique', 'Ocre doré',
  'Vert tilleul', 'Vert mousse', 'Vert sapin', 'Vert émeraude', 'Vert olive',
  'Bleu glacier', 'Bleu azur', 'Bleu roi', 'Bleu marine', 'Bleu pétrole',
  'Rose corail', 'Lilas', 'Rouge carmin', 'Bleu nuit',
  // 64..81: Reds
  'Rouge pur', 'Rouge Stade Rennais', 'Rouge football', 'Rouge écarlate', 'Rouge profond', 'Rouge sang',
  'Rouge très sombre', 'Rouge ombre', 'Grenat noir', 'Rouge vif', 'Rouge lumineux', 'Rouge corail vif',
  'Rouge clair', 'Rouge rubis', 'Rouge grenat', 'Rouge brique', 'Bordeaux sombre', 'Bordeaux nuit',
  // 82..99: Golds
  'Reflet or blanc', 'Or champagne clair', 'Or lumineux', 'Or brillant', 'Or métallique', 'Or royal',
  'Or profond', 'Or vieilli', 'Or bronze', 'Bronze foncé', 'Bronze ombre', 'Bronze noir',
  'Or crème', 'Or doux', 'Or satiné', 'Miel doré', 'Cuivre doré', 'Cuivre sombre',
  // 100..123: Skins
  'Porcelaine', 'Peau très claire', 'Peau claire rosée', 'Peau claire chaude', 'Pêche naturelle', 'Peau dorée claire',
  'Peau naturelle', 'Peau hâlée', 'Peau ambrée', 'Peau mate', 'Peau bronze', 'Peau foncée chaude',
  'Peau profonde', 'Peau ébène claire', 'Peau ébène', 'Joue rosée', 'Lèvre naturelle', 'Lèvre rosée',
  'Lèvre profonde', 'Ombre peau claire', 'Ombre peau moyenne', 'Ombre peau chaude', 'Ombre visage', 'Ombre barbe',
  // 124..141: Hair & Browns
  'Blond platine', 'Blond clair', 'Blond naturel', 'Blond foncé', 'Châtain doré', 'Châtain clair',
  'Châtain moyen', 'Châtain foncé', 'Brun foncé', 'Brun profond', 'Brun nuit', 'Noir chaud',
  'Roux vif', 'Auburn', 'Auburn foncé', 'Taupe clair', 'Terre douce', 'Terre ombre',
  // 142..159: Neutrals
  'Noir froid', 'Noir charbon', 'Anthracite foncé', 'Anthracite', 'Gris acier', 'Gris moyen froid',
  'Gris argenté', 'Gris perle', 'Gris nuage', 'Blanc pur froid', 'Noir chaud profond', 'Gris chaud foncé',
  'Gris taupe foncé', 'Gris chaud', 'Gris pierre', 'Gris sable', 'Ivoire clair', 'Blanc ivoire',
  // 160..173: Oranges
  'Orange vif', 'Orange mandarine', 'Orange clair', 'Abricot', 'Orange brûlé', 'Orange rouille',
  'Terracotta foncé', 'Terracotta', 'Corail orange', 'Cuivre rouge', 'Rouille sombre', 'Pêche vive',
  'Crème abricot', 'Acajou',
  // 174..185: Yellows & Limes
  'Jaune pur', 'Jaune soleil', 'Jaune poussin', 'Jaune vanille', 'Moutarde clair', 'Moutarde',
  'Olive doré', 'Vert citron vif', 'Anis', 'Pomme', 'Pistache foncé', 'Citron pastel',
  // 186..203: Greens
  'Vert forêt nuit', 'Vert sapin sombre', 'Vert forêt', 'Vert prairie', 'Vert naturel', 'Vert feuillage',
  'Vert menthe vif', 'Vert menthe clair', 'Vert pastel', 'Vert mousse foncé', 'Vert kaki', 'Vert sauge',
  'Sauge clair', 'Sarcelle nuit', 'Émeraude foncé', 'Émeraude', 'Turquoise doux', 'Eau pastel',
  // 204..225: Blues
  'Bleu abysse', 'Bleu marine foncé', 'Bleu marine vif', 'Bleu France', 'Bleu électrique', 'Bleu ciel vif',
  'Bleu clair doux', 'Bleu layette', 'Bleu glace', 'Océan nuit', 'Océan profond', 'Océan',
  'Céruléen', 'Azur', 'Cyan lumineux', 'Cyan pastel', 'Cyan glacé', 'Bleu ardoise foncé',
  'Bleu ardoise', 'Gris bleu', 'Acier clair', 'Pétrole profond',
  // 226..241: Purples
  'Indigo nuit', 'Indigo profond', 'Indigo vif', 'Bleu violet', 'Pervenche clair', 'Lavande pâle',
  'Pourpre nuit', 'Pourpre profond', 'Violet royal', 'Améthyste', 'Violet lumineux', 'Parme',
  'Lilas glacé', 'Prune foncé', 'Prune', 'Orchidée',
  // 242..255: Pinks & Pastels
  'Framboise nuit', 'Framboise foncé', 'Framboise', 'Magenta vif', 'Rose vif', 'Rose bonbon',
  'Rose pastel', 'Rose poudré', 'Rose aurore', 'Corail rosé', 'Cerise', 'Cerise sombre',
  'Crème pastel', 'Brume claire',
];

export const WHITE_INDEX = 31;
export const BLACK_INDEX = 27;

/** All pure neutral grayscale indices in the 256-color palette (sorted dark -> light) */
export const NEUTRAL_PALETTE_INDICES: readonly number[] = [
  27, 142, 143, 32, 144, 145, 28, 146, 33, 147, 29, 148, 34, 149, 30, 150, 35, 151, 31,
  152, 153, 154, 155, 156, 157, 158, 159,
];
/** Classic 5 neutral indices (32-color mode) */
export const CLASSIC_NEUTRAL_INDICES: readonly number[] = [27, 28, 29, 30, 31];

export interface PaletteFamily {
  id: string;
  icon: string;
  label: string;
  indices: readonly number[];
}

export const PALETTE_FAMILIES: readonly PaletteFamily[] = [
  { id: 'neutrals', icon: '⚫', label: 'Neutres', indices: [27, 142, 143, 32, 144, 145, 28, 146, 33, 147, 29, 148, 34, 149, 30, 150, 35, 151, 31, 152, 153, 154, 155, 156, 157, 158, 159] },
  { id: 'reds', icon: '🔴', label: 'Rouges', indices: [64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 0, 62, 1, 252, 253] },
  { id: 'oranges', icon: '🟠', label: 'Oranges', indices: [2, 160, 161, 3, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172, 173] },
  { id: 'golds', icon: '🟡', label: 'Jaunes & Ors', indices: [82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 46, 47, 48, 49, 4, 5, 174, 175, 176, 177, 178, 179, 180] },
  { id: 'skins', icon: '👤', label: 'Carnations', indices: [100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 36, 37, 26, 38, 39, 40, 41] },
  { id: 'browns', icon: '🟤', label: 'Cheveux & Marrons', indices: [124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 141, 42, 43, 25, 44, 24, 45] },
  { id: 'greens', icon: '🟢', label: 'Verts', indices: [186, 187, 188, 189, 190, 191, 192, 193, 194, 195, 196, 197, 198, 199, 200, 201, 202, 203, 53, 52, 6, 7, 8, 50, 51, 54, 9, 10, 11, 181, 182, 183, 184, 185] },
  { id: 'blues', icon: '🔵', label: 'Bleus', indices: [204, 205, 206, 207, 208, 209, 210, 211, 212, 213, 214, 215, 216, 217, 218, 219, 220, 221, 222, 223, 224, 225, 63, 58, 12, 57, 13, 56, 55, 14, 59] },
  { id: 'purples', icon: '🟣', label: 'Violets', indices: [226, 227, 228, 229, 230, 231, 232, 233, 234, 235, 236, 237, 238, 239, 240, 241, 15, 16, 17, 18, 19, 61, 20] },
  { id: 'pinks', icon: '🩷', label: 'Roses', indices: [242, 243, 244, 245, 246, 247, 248, 249, 250, 251, 21, 22, 60, 23] },
  { id: 'pastels', icon: '🌈', label: 'Pastels', indices: [254, 255, 82, 100, 172, 185, 194, 203, 212, 220, 231, 238, 248, 249, 250] },
];

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): RGB {
  const clean = hex.replace('#', '');
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

export const PALETTE_RGB: readonly RGB[] = RPLACE_PALETTE_HEX.map(hexToRgb);

/** Precomputed 32-bit little-endian ABGR values for ultra-fast Uint32Array canvas blitting */
export const PALETTE_U32: Uint32Array = (() => {
  const arr = new Uint32Array(RPLACE_PALETTE_HEX.length);
  for (let i = 0; i < PALETTE_RGB.length; i++) {
    const { r, g, b } = PALETTE_RGB[i];
    arr[i] = (255 << 24) | (b << 16) | (g << 8) | r;
  }
  return arr;
})();

/** Simple fast Euclidean RGB nearest palette color helper (kept for core unit tests) */
export function nearestPaletteIndex(r: number, g: number, b: number, disabledColors: number[] = []): number {
  let best = WHITE_INDEX;
  let bestD = Infinity;
  for (let i = 0; i < PALETTE_RGB.length; i++) {
    if (disabledColors.length > 0 && disabledColors.includes(i)) continue;
    const p = PALETTE_RGB[i];
    const dr = r - p.r;
    const dg = g - p.g;
    const db = b - p.b;
    const d = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
