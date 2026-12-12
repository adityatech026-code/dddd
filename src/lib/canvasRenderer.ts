import { CanvasElement, PaperStyle, Point } from '../types';

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function screenToWorld(sx: number, sy: number, camera: Camera): Point {
  return {
    x: (sx - camera.x) / camera.zoom,
    y: (sy - camera.y) / camera.zoom,
  };
}

export function drawPaperBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: Camera,
  paperStyle: PaperStyle,
  isDark: boolean
) {
  ctx.fillStyle = isDark ? '#141413' : '#FAF9F6';
  ctx.fillRect(0, 0, width, height);

  if (paperStyle === 'blank') return;

  const spacing = 28;
  const scaledSpacing = spacing * camera.zoom;
  if (scaledSpacing < 6) return;

  const offsetX = ((camera.x % scaledSpacing) + scaledSpacing) % scaledSpacing;
  const offsetY = ((camera.y % scaledSpacing) + scaledSpacing) % scaledSpacing;

  if (paperStyle === 'dotted') {
    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(28,25,23,0.14)';
    const r = Math.max(0.8, Math.min(1.6, camera.zoom * 1.15));
    for (let x = offsetX; x < width; x += scaledSpacing) {
      for (let y = offsetY; y < height; y += scaledSpacing) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (paperStyle === 'grid') {
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.055)' : 'rgba(28,25,23,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = offsetX; x < width; x += scaledSpacing) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = offsetY; y < height; y += scaledSpacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  } else if (paperStyle === 'lined') {
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(61,90,128,0.11)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = offsetY; y < height; y += scaledSpacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  }
}

export function drawSmoothStroke(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  color: string,
  strokeWidth: number,
  opacity = 1
) {
  if (!points || points.length === 0) return;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, strokeWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = (text || '').split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (para === '') {
      lines.push('');
      continue;
    }
    const words = para.split(' ');
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

export function drawElement(
  ctx: CanvasRenderingContext2D,
  el: CanvasElement,
  isDark: boolean,
  imageCache: Map<string, HTMLImageElement>,
  onImageLoad?: () => void
) {
  const d = el.data;
  // Adaptive ink: if stroke is default near-black in light mode, render crisp off-white in dark mode
  let strokeColor = d.color;
  if (isDark && (strokeColor === '#1C1917' || strokeColor === '#1c1917')) {
    strokeColor = '#F5F4F0';
  }

  if (el.type === 'stroke') {
    drawSmoothStroke(ctx, d.points || [], strokeColor, d.strokeWidth || 3, 1);
    return;
  }

  if (el.type === 'highlighter') {
    drawSmoothStroke(
      ctx,
      d.points || [],
      d.color || '#FACC15',
      d.strokeWidth || 18,
      d.opacity ?? 0.35
    );
    return;
  }

  const x = d.x ?? 0;
  const y = d.y ?? 0;
  const w = d.width ?? 0;
  const h = d.height ?? 0;

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = d.strokeWidth || 2.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (el.type === 'rect') {
    const rx = Math.min(x, x + w);
    const ry = Math.min(y, y + h);
    const rw = Math.abs(w);
    const rh = Math.abs(h);
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, 10);
    if (d.fillColor) {
      ctx.fillStyle = d.fillColor;
      ctx.fill();
    }
    ctx.stroke();
  } else if (el.type === 'ellipse') {
    const cx = x + w / 2;
    const cy = y + h / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
    if (d.fillColor) {
      ctx.fillStyle = d.fillColor;
      ctx.fill();
    }
    ctx.stroke();
  } else if (el.type === 'diamond') {
    const cx = x + w / 2;
    const cy = y + h / 2;
    ctx.beginPath();
    ctx.moveTo(cx, y);
    ctx.lineTo(x + w, cy);
    ctx.lineTo(cx, y + h);
    ctx.lineTo(x, cy);
    ctx.closePath();
    if (d.fillColor) {
      ctx.fillStyle = d.fillColor;
      ctx.fill();
    }
    ctx.stroke();
  } else if (el.type === 'line' || el.type === 'arrow') {
    const x2 = d.x2 ?? x + w;
    const y2 = d.y2 ?? y + h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    if (el.type === 'arrow') {
      const angle = Math.atan2(y2 - y, x2 - x);
      const headLen = Math.max(12, (d.strokeWidth || 2.5) * 4.5);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle - Math.PI / 6),
        y2 - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle + Math.PI / 6),
        y2 - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.stroke();
    }
  } else if (el.type === 'sticky') {
    const sw = Math.max(140, Math.abs(w) || 200);
    const sh = Math.max(120, Math.abs(h) || 180);
    ctx.shadowColor = 'rgba(0,0,0,0.12)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = d.stickyColor || '#FEF3C7';
    ctx.beginPath();
    ctx.roundRect(x, y, sw, sh, 12);
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(28,25,23,0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const fontSize = d.fontSize || 16;
    ctx.fillStyle = '#1C1917';
    ctx.font = `500 ${fontSize}px 'Inter', sans-serif`;
    ctx.textBaseline = 'top';
    const lines = wrapLines(ctx, d.text || 'Double-click to write...', sw - 28);
    const lineHeight = fontSize * 1.4;
    for (let i = 0; i < lines.length; i++) {
      if (16 + (i + 1) * lineHeight > sh - 8) break;
      ctx.fillText(lines[i], x + 14, y + 16 + i * lineHeight);
    }
  } else if (el.type === 'text') {
    const fontSize = d.fontSize || 20;
    ctx.fillStyle = strokeColor;
    ctx.font = `500 ${fontSize}px 'Inter', sans-serif`;
    ctx.textBaseline = 'top';
    const lines = wrapLines(ctx, d.text || 'Text', Math.max(120, Math.abs(w) || 320));
    const lineHeight = fontSize * 1.35;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], x, y + i * lineHeight);
    }
  } else if (el.type === 'image' && d.src) {
    let img = imageCache.get(d.src);
    if (!img) {
      img = new Image();
      img.onload = () => onImageLoad?.();
      img.src = d.src;
      imageCache.set(d.src, img);
    }
    if (img.complete && img.naturalWidth > 0) {
      const iw = Math.abs(w) || 260;
      const ih = Math.abs(h) || (iw * img.naturalHeight) / img.naturalWidth;
      ctx.beginPath();
      ctx.roundRect(x, y, iw, ih, 10);
      ctx.clip();
      ctx.drawImage(img, x, y, iw, ih);
    }
  }

  ctx.restore();
}

export function getElementBounds(el: CanvasElement): Bounds {
  const d = el.data;
  if (el.type === 'stroke' || el.type === 'highlighter') {
    const pts = d.points || [];
    if (pts.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const pad = (d.strokeWidth || 4) / 2;
    return {
      x: minX - pad,
      y: minY - pad,
      width: Math.max(8, maxX - minX + pad * 2),
      height: Math.max(8, maxY - minY + pad * 2),
    };
  }

  if (el.type === 'line' || el.type === 'arrow') {
    const x1 = d.x ?? 0;
    const y1 = d.y ?? 0;
    const x2 = d.x2 ?? x1;
    const y2 = d.y2 ?? y1;
    return {
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      width: Math.max(8, Math.abs(x2 - x1)),
      height: Math.max(8, Math.abs(y2 - y1)),
    };
  }

  if (el.type === 'sticky') {
    return {
      x: d.x ?? 0,
      y: d.y ?? 0,
      width: Math.max(140, Math.abs(d.width ?? 200)),
      height: Math.max(120, Math.abs(d.height ?? 180)),
    };
  }

  if (el.type === 'text') {
    const lines = (d.text || 'Text').split('\n');
    const fs = d.fontSize || 20;
    return {
      x: d.x ?? 0,
      y: d.y ?? 0,
      width: Math.max(100, d.width ?? 200),
      height: Math.max(fs * 1.4, lines.length * fs * 1.35),
    };
  }

  const x = d.x ?? 0;
  const y = d.y ?? 0;
  const w = d.width ?? 0;
  const h = d.height ?? 0;
  return {
    x: Math.min(x, x + w),
    y: Math.min(y, y + h),
    width: Math.abs(w),
    height: Math.abs(h),
  };
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestElement(el: CanvasElement, wx: number, wy: number, tolerance = 10): boolean {
  if (el.type === 'stroke' || el.type === 'highlighter') {
    const pts = el.data.points || [];
    const tol = tolerance + (el.data.strokeWidth || 4) / 2;
    if (pts.length === 1) {
      return Math.hypot(wx - pts[0].x, wy - pts[0].y) <= tol;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      if (distToSegment(wx, wy, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= tol) {
        return true;
      }
    }
    return false;
  }

  if (el.type === 'line' || el.type === 'arrow') {
    const x1 = el.data.x ?? 0;
    const y1 = el.data.y ?? 0;
    const x2 = el.data.x2 ?? x1;
    const y2 = el.data.y2 ?? y1;
    return distToSegment(wx, wy, x1, y1, x2, y2) <= tolerance + (el.data.strokeWidth || 2);
  }

  const b = getElementBounds(el);
  return (
    wx >= b.x - tolerance &&
    wx <= b.x + b.width + tolerance &&
    wy >= b.y - tolerance &&
    wy <= b.y + b.height + tolerance
  );
}
