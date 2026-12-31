# Administrator & Owner Documentation

## Accessing the Admin Panel

* Click **Admin (/admin)** in the top bar (visible only to `admin` and `owner` roles), or navigate directly to `#/admin`.
* All permissions are enforced server-side via PostgreSQL RLS and `user_roles` in Supabase. Modifying localStorage or client JS cannot grant admin privileges when connected to Supabase.

## 13 Admin Categories

1. **Dashboard**: Live connection count, total pixel events, active protected zones, quick freeze/unfreeze and quick snapshot.
2. **Canvas**: Resize the canvas while preserving all existing artwork (Owner only), enable/disable any of the 32 palette colors, and Owner-only canvas reset (creates an automatic backup first).
3. **Templates**: Import PNG/JPEG/WebP images, quantize to the 32-color palette, stamp instantaneously onto the canvas with optional auto-protection and undo.
4. **Protected Areas**: Create Rectangle, Circle, Polygon or Custom protected zones (`admin_only`, `total`, `users`, `community`), toggle or delete them.
5. **VOID Engine**: Configure propagation mode (`organic`, `circular`, `irregular`, `tentacles`, `waves`, `random`, `multi`), color, origin, max pixels, speed (px/s), Start / Pause / Resume / Stop / Restore affected pixels. Respects protected regions by default (Owner can override).
6. **Users**: Search accounts, view pixel counts and roles.
7. **Moderation**: Review player reports and mark them resolved or dismissed with moderator notes.
8. **Events**: Launch special events (`whiteout`, `blackout`, `rainbow`, `pixel_rush`, `freeze`, `expansion`, `community`, `void`, `limited_palette`) with live player banners and instant restore to normal rules when ended.
9. **History**: Inspect recent placements and clear/restore any rectangular zone.
10. **Backups**: Create named snapshots of the full 3000×2000 canvas and restore them with confirmation.
11. **Settings**: Modify site name, cooldown duration, registration toggle, email verification requirement, maintenance mode, and visibility of stats/history.
12. **Permissions**: Server-enforced role matrix (`player`, `moderator`, `admin`, `owner`).
13. **Audit Logs**: Timestamped log of every administrative action.

## Inline Canvas Drawing Toolbar

Click **Draw Tools** in the top bar to paint directly on the canvas with 0s cooldown:
* Select, Pencil, Brush (adjustable size), Eraser, Line, Rect, Fill Rect, Circle, Fill Circle, Flood Fill, Pipette (Eyedropper), Area Select, Copy, Paste, Undo, Redo.
