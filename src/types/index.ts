export type AppRole = 'player' | 'owner';

export type AdminDrawTool =
  | 'select_pixel'
  | 'pencil'
  | 'brush'
  | 'eraser'
  | 'line'
  | 'rect'
  | 'fill_rect'
  | 'circle'
  | 'fill_circle'
  | 'flood_fill'
  | 'eyedropper'
  | 'rect_select';

export type VoidMode =
  | 'organic'
  | 'circular'
  | 'irregular'
  | 'tentacles'
  | 'waves'
  | 'random'
  | 'multi';

export type EventType =
  | 'whiteout'
  | 'blackout'
  | 'rainbow'
  | 'pixel_rush'
  | 'freeze'
  | 'expansion'
  | 'community'
  | 'void'
  | 'limited_palette';

export interface UserSession {
  id: string;
  email: string;
  username: string;
  role: AppRole;
  pixelsPlaced: number;
  isBanned: boolean;
  placementDisabled: boolean;
  emailVerified: boolean;
  flag?: string;
  guildId?: string;
  guildTag?: string;
  guildColor?: string;
  customCooldownSeconds?: number | null;
  seenUpdateVersion?: string;
  botAccess?: boolean;
}

export interface PixelEvent {
  id?: number;
  x: number;
  y: number;
  prevColor: number;
  newColor: number;
  seq?: number;
  userId?: string;
  username: string;
  isAdminAction?: boolean;
  createdAt: string;
}

export interface ProtectedRegion {
  id: string;
  name: string;
  description: string;
  shape: 'rect' | 'circle' | 'polygon' | 'custom';
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
  mode: 'total' | 'admin_only' | 'users' | 'community' | 'pixels';
  active: boolean;
  expiresAt?: string | null;
  createdAt: string;
}

export type TemplateDisplayMode = 'all' | 'missing' | 'errors' | 'outline';

export interface PixelTemplate {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  visible: boolean;
  pixels: Int16Array; // -1 = transparent, 0..31 = color index
  previewUrl: string;
  isPublic?: boolean;
  locked?: boolean;
  displayMode?: TemplateDisplayMode;
}

export interface Community {
  id: string;
  name: string;
  tag?: string;
  description: string;
  color: string;
  logoEmoji: string;
  refX: number;
  refY: number;
  memberCount: number;
  ownerName: string;
}

export interface PlatformEvent {
  id: string;
  name: string;
  description: string;
  eventType: EventType;
  active: boolean;
  startsAt: string;
  endsAt?: string | null;
  cooldownOverride?: number;
  allowedColors?: number[];
}

export interface UserReport {
  id: string;
  reporter: string;
  targetType: 'pixel' | 'zone' | 'drawing' | 'user' | 'username' | 'delete_account' | 'bug';
  x?: number;
  y?: number;
  reason: string;
  status: 'open' | 'in_progress' | 'resolved' | 'dismissed' | 'trash';
  moderatorNote?: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actor: string;
  role: AppRole;
  action: string;
  details: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  uid?: string;
  u: string;
  text: string;
  flag?: string;
  guildTag?: string;
  guildColor?: string;
  isOwner?: boolean;
  ownerColor?: string;
  t: number;
}

export interface GlobalSettings {
  siteName: string;
  siteDescription: string;
  canvasWidth: number;
  canvasHeight: number;
  cooldownSeconds: number;
  registrationsOpen: boolean;
  requireEmailVerification: boolean;
  maintenanceMode: boolean;
  placementEnabled: boolean;
  statsPublic: boolean;
  historyPublic: boolean;
  maxTemplateSizeKb: number;
  disabledColors: number[];
}
