import React, { useEffect, useRef } from 'react';
import type { PixelCanvasEngine } from '../canvas/PixelCanvasEngine';
import type { PixelTemplate } from '../types';
import { PALETTE_HEX, PALETTE_NAMES } from '../utils/palette';

interface PrecisionLoupeProps {
  engine: PixelCanvasEngine;
  x: number;
  y: number;
  anchorClientX: number;
  anchorClientY: number;
  activeTemplate: PixelTemplate | null;
  tick: number;
}

const GRID_RADIUS = 4; // 9x9 grid
const CELL_PX = 14;
const CANVAS_PX = (GRID_RADIUS * 2 + 1) * CELL_PX; // 126px

/**
 * Floating 9x9 precision magnifier for mobile touch placement & continuous drawing.
 * Strictly pointer-events: none so it NEVER intercepts any touch or mouse gesture.
 */
export const PrecisionLoupe: React.FC<PrecisionLoupeProps> = ({
  engine,
  x,
  y,
  anchorClientX,
  anchorClientY,
  activeTemplate,
  tick,
}) => {
  const cvsRef = useRef<HTMLCanvasElement | null>(null);

  const curColorIdx = engine.getPixel(x, y);
  let tplColorIdx: number | null = null;
  if (activeTemplate && activeTemplate.visible) {
    const tx = x - activeTemplate.x;
    const ty = y - activeTemplate.y;
    if (tx >= 0 && ty >= 0 && tx < activeTemplate.width && ty < activeTemplate.height) {
      const c = activeTemplate.pixels[ty * activeTemplate.width + tx];
      if (c >= 0 && c < PALETTE_HEX.length) tplColorIdx = c;
    }
  }

  useEffect(() => {
    void tick;
    const cvs = cvsRef.current;
    if (!cvs) return;
    const ctx = cvs.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);
    for (let dy = -GRID_RADIUS; dy <= GRID_RADIUS; dy++) {
      const gy = y + dy;
      for (let dx = -GRID_RADIUS; dx <= GRID_RADIUS; dx++) {
        const gx = x + dx;
        const px = (dx + GRID_RADIUS) * CELL_PX;
        const py = (dy + GRID_RADIUS) * CELL_PX;

        if (gx < 0 || gy < 0 || gx >= engine.width || gy >= engine.height) {
          ctx.fillStyle = '#090b10';
          ctx.fillRect(px, py, CELL_PX, CELL_PX);
          continue;
        }
        const c = engine.getPixel(gx, gy);
        ctx.fillStyle = PALETTE_HEX[c] ?? '#FFFFFF';
        ctx.fillRect(px, py, CELL_PX, CELL_PX);

        // Template expected color inner dot
        if (activeTemplate && activeTemplate.visible) {
          const tx = gx - activeTemplate.x;
          const ty = gy - activeTemplate.y;
          if (tx >= 0 && ty >= 0 && tx < activeTemplate.width && ty < activeTemplate.height) {
            const tc = activeTemplate.pixels[ty * activeTemplate.width + tx];
            if (tc >= 0 && tc < PALETTE_HEX.length && tc !== c) {
              ctx.fillStyle = PALETTE_HEX[tc];
              ctx.fillRect(px + 3, py + 3, CELL_PX - 6, CELL_PX - 6);
            }
          }
        }
      }
    }

    // Crisp subtle grid lines
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= GRID_RADIUS * 2 + 1; i++) {
      const p = i * CELL_PX + 0.5;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, CANVAS_PX);
      ctx.moveTo(0, p);
      ctx.lineTo(CANVAS_PX, p);
      ctx.stroke();
    }

    // Center pixel target reticle
    const cOff = GRID_RADIUS * CELL_PX;
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(cOff + 0.5, cOff + 0.5, CELL_PX - 1, CELL_PX - 1);
    ctx.strokeStyle = '#FF4500';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cOff + 1.5, cOff + 1.5, CELL_PX - 3, CELL_PX - 3);
  }, [engine, x, y, activeTemplate, tick]);

  // Auto-reposition away from viewport edges so finger never covers the loupe
  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
  const boxW = 148;
  const boxH = 176;
  let left = anchorClientX - boxW / 2;
  let top = anchorClientY - boxH - 36;
  if (top < 58) {
    top = Math.min(vh - boxH - 12, anchorClientY + 46);
  }
  if (left < 10) left = 10;
  if (left + boxW > vw - 10) left = vw - boxW - 10;

  return (
    <div
      className="precision-loupe"
      aria-hidden="true"
      style={{
        left,
        top,
      }}
    >
      <canvas ref={cvsRef} width={CANVAS_PX} height={CANVAS_PX} className="precision-loupe-canvas" />
      <div className="precision-loupe-meta">
        <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 800 }}>({x}, {y})</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10 }}>
          <span className="swatch-mini" style={{ width: 10, height: 10, background: PALETTE_HEX[curColorIdx] }} />
          <span>{PALETTE_NAMES[curColorIdx]}</span>
          {tplColorIdx !== null && (
            <>
              <span>→</span>
              <span className="swatch-mini" style={{ width: 10, height: 10, background: PALETTE_HEX[tplColorIdx], borderColor: '#ff4500' }} />
            </>
          )}
        </div>
      </div>
    </div>
  );
};
