import type {
  AuditLogEntry,
  ChatMessage,
  Community,
  GlobalSettings,
  PixelEvent,
  PlatformEvent,
  ProtectedRegion,
  UserReport,
  UserSession,
} from '../types';
import type { CompressedChunk } from '../canvas/ChunkCodec';

/**
 * Modular infrastructure contracts (Lot 3).
 * Decouples React UI & PixelCanvasEngine from Firebase so a future VPS WebSocket
 * backend can be swapped in without rewriting the frontend.
 */

export interface IAuthProvider {
  getSession(): Promise<UserSession | null>;
  signUp(email: string, password: string, username: string, emailLocale?: 'fr' | 'en'): Promise<{ ok: boolean; error?: string; verificationEmailSent?: boolean }>;
  signIn(email: string, password: string): Promise<{ ok: boolean; error?: string }>;
  signOut(): Promise<boolean>;
  resetPassword(email: string): Promise<{ ok: boolean; error?: string }>;
  isDeviceLockedToAccount(): Promise<boolean>;
}

export interface ICanvasTransport {
  connectRealtime(): () => void;
  onPixelUpdate(cb: (ev: PixelEvent) => void): () => void;
  onPixelBatchLoad(cb: (pixels: Array<{ x: number; y: number; c: number; u: string; t: number }>) => void): () => void;
  onChunksUpdate(cb: (chunks: Record<string, CompressedChunk>) => void): () => void;
  onPresenceChange(cb: (count: number) => void): () => void;
  placePixel(
    x: number,
    y: number,
    colorIndex: number,
    prevColor: number,
    session: UserSession | null,
    settings: GlobalSettings,
    protectedRegions: ProtectedRegion[]
  ): Promise<{ ok: boolean; error?: string; cooldownRemaining?: number; prevColor?: number }>;
  fetchHistoryOnDemand(): Promise<PixelEvent[]>;
}

export interface IChatProvider {
  connectChatRealtime(): () => void;
  onChatUpdate(cb: (msgs: ChatMessage[]) => void): () => void;
  sendChatMessage(
    text: string,
    session: UserSession | null,
    ownerOverrides?: { name?: string; flag?: string; color?: string }
  ): Promise<{ ok: boolean; error?: string }>;
  fetchGuildChat(guildId: string): Promise<ChatMessage[]>;
  sendGuildMessage(
    guildId: string,
    text: string,
    session: UserSession | null,
    ownerOverrides?: { name?: string; flag?: string; color?: string }
  ): Promise<{ ok: boolean; error?: string }>;
  fetchDmMessages(targetUid: string): Promise<ChatMessage[]>;
  sendDmMessage(
    targetUid: string,
    text: string,
    session: UserSession | null,
    ownerOverrides?: { name?: string; flag?: string; color?: string }
  ): Promise<{ ok: boolean; error?: string }>;
}

export interface IAdminProvider {
  adminBatchPixels(
    changes: Array<{ x: number; y: number; color: number }>,
    username: string,
    canvasPixels?: Uint8Array,
    canvasWidth?: number,
    canvasHeight?: number
  ): Promise<boolean>;
  adminClearRect(
    x: number,
    y: number,
    w: number,
    h: number,
    canvasPixels: Uint8Array,
    canvasWidth: number,
    canvasHeight: number,
    username: string
  ): Promise<{ ok: boolean; chunksUpdated: number; deltaCleared: number }>;
  adminClearCanvas(): Promise<boolean>;
  saveSettings(s: GlobalSettings): Promise<boolean>;
  saveProtectedRegion(r: ProtectedRegion): Promise<boolean>;
  deleteProtectedRegion(id: string): Promise<boolean>;
  saveEvent(ev: PlatformEvent): Promise<boolean>;
  saveAuditLog(entry: AuditLogEntry): Promise<void>;
  deleteChatMessage(id: string): Promise<boolean>;
  clearAllGlobalChat(): Promise<boolean>;
}

export interface IBackendPlatform extends IAuthProvider, ICanvasTransport, IChatProvider, IAdminProvider {
  onSettingsUpdate(cb: (s: GlobalSettings) => void): () => void;
  onProtectedUpdate(cb: (regions: ProtectedRegion[]) => void): () => void;
  onEventsUpdate(cb: (events: PlatformEvent[]) => void): () => void;
  saveCommunity(c: Community): Promise<boolean>;
  submitReport(report: UserReport): Promise<boolean>;
}
