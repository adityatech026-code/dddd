import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  ArrowLeft,
  MousePointer2,
  Hand,
  Pen,
  Highlighter,
  Eraser,
  Square,
  Circle,
  Diamond,
  Minus,
  ArrowUpRight,
  StickyNote,
  Type,
  Image as ImageIcon,
  Undo2,
  Redo2,
  ZoomIn,
  ZoomOut,
  Download,
  Sun,
  Moon,
  UserPlus,
  Trash2,
  Wifi,
  WifiOff,
  FileText,
} from 'lucide-react';
import {
  CanvasElement,
  Notebook,
  PaperStyle,
  Participant,
  PEN_COLORS,
  Point,
  STICKY_COLORS,
  ToolType,
} from '../types';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { apiFetch, getWsUrl } from '../lib/api';
import {
  Camera,
  drawElement,
  drawPaperBackground,
  drawSmoothStroke,
  getElementBounds,
  hitTestElement,
  screenToWorld,
} from '../lib/canvasRenderer';
import { Avatar } from './Avatar';

interface CanvasWorkspaceProps {
  notebookId: string;
  onBack: () => void;
}

interface RemoteCursor {
  userId: string;
  name: string;
  color: string;
  x: number;
  y: number;
  activity: string;
  lastSeen: number;
}

interface RemoteStroke {
  strokeId: string;
  userId: string;
  elementType: 'stroke' | 'highlighter';
  points: Point[];
  style: { color: string; strokeWidth: number; opacity?: number };
}

function makeId(prefix = 'el') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function CanvasWorkspace({ notebookId, onBack }: CanvasWorkspaceProps) {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';

  const [notebook, setNotebook] = useState<Notebook | null>(null);
  const [elements, setElements] = useState<CanvasElement[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Tool & Style states
  const [tool, setTool] = useState<ToolType>('pen');
  const [color, setColor] = useState<string>('#1C1917');
  const [strokeWidth, setStrokeWidth] = useState<number>(3);
  const [stickyColor, setStickyColor] = useState<string>(STICKY_COLORS[0]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [editingTextValue, setEditingTextValue] = useState('');
  const [showPaperMenu, setShowPaperMenu] = useState(false);
  const [showShapeMenu, setShowShapeMenu] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  // Camera & zoom
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<CanvasElement[][]>([]);
  const [redoStack, setRedoStack] = useState<CanvasElement[][]>([]);

  // Remote collaboration state
  const [remoteCursors, setRemoteCursors] = useState<Record<string, RemoteCursor>>({});
  const remoteStrokesRef = useRef<Record<string, RemoteStroke>>({});

  // Refs for canvas & interaction
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const elementsRef = useRef<CanvasElement[]>([]);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const interactionRef = useRef<{
    mode: 'none' | 'pan' | 'draw' | 'shape' | 'move' | 'erase';
    startScreen: Point;
    startWorld: Point;
    lastScreen: Point;
    activeElementId: string | null;
    currentPoints: Point[];
    dragOffset: Point;
    originalElement: CanvasElement | null;
    spacePressed: boolean;
  }>({
    mode: 'none',
    startScreen: { x: 0, y: 0 },
    startWorld: { x: 0, y: 0 },
    lastScreen: { x: 0, y: 0 },
    activeElementId: null,
    currentPoints: [],
    dragOffset: { x: 0, y: 0 },
    originalElement: null,
    spacePressed: false,
  });

  const lastCursorSentRef = useRef<number>(0);
  const lastStreamSentRef = useRef<number>(0);

  useEffect(() => {
    elementsRef.current = elements;
  }, [elements]);

  useEffect(() => {
    cameraRef.current = camera;
  }, [camera]);

  // Load notebook & elements
  useEffect(() => {
    let active = true;
    apiFetch<{ notebook: Notebook; elements: CanvasElement[] }>(`/api/notebooks/${notebookId}`)
      .then((res) => {
        if (!active) return;
        setNotebook(res.notebook);
        setTitleDraft(res.notebook.title);
        setElements(res.elements);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err.message || 'Could not open notebook');
      });
    return () => {
      active = false;
    };
  }, [notebookId]);

  // WebSocket connection & real-time sync
  useEffect(() => {
    const ws = new WebSocket(getWsUrl());
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
      ws.send(JSON.stringify({ type: 'notebook:join', notebookId }));
    };

    ws.onclose = () => {
      setWsConnected(false);
    };

    ws.onmessage = (event) => {
      let msg: any;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'notebook:participants' && msg.notebookId === notebookId) {
        setParticipants(msg.participants || []);
      } else if (msg.type === 'notebook:user_joined' && msg.notebookId === notebookId) {
        setParticipants((prev) => {
          if (prev.some((p) => p.id === msg.user.id)) return prev;
          return [...prev, msg.user];
        });
      } else if (msg.type === 'notebook:user_left' && msg.notebookId === notebookId) {
        setParticipants((prev) => prev.filter((p) => p.id !== msg.userId));
        setRemoteCursors((prev) => {
          const next = { ...prev };
          delete next[msg.userId];
          return next;
        });
      } else if (msg.type === 'cursor:move' && msg.notebookId === notebookId) {
        setRemoteCursors((prev) => ({
          ...prev,
          [msg.userId]: {
            userId: msg.userId,
            name: msg.name,
            color: msg.avatar_color,
            x: msg.x,
            y: msg.y,
            activity: msg.activity || 'idle',
            lastSeen: Date.now(),
          },
        }));
      } else if (msg.type === 'stroke:stream' && msg.notebookId === notebookId) {
        remoteStrokesRef.current[msg.strokeId] = {
          strokeId: msg.strokeId,
          userId: msg.userId,
          elementType: msg.elementType,
          points: msg.points,
          style: msg.style,
        };
        requestRender();
      } else if (msg.type === 'element:added' && msg.notebookId === notebookId) {
        // Clear any temporary streamed stroke for this ID
        delete remoteStrokesRef.current[msg.element.id];
        setElements((prev) => {
          if (prev.some((e) => e.id === msg.element.id)) return prev;
          return [...prev, msg.element];
        });
      } else if (msg.type === 'element:updated' && msg.notebookId === notebookId) {
        setElements((prev) =>
          prev.map((e) => (e.id === msg.element.id ? msg.element : e))
        );
      } else if (msg.type === 'element:deleted' && msg.notebookId === notebookId) {
        const delSet = new Set(msg.elementIds as string[]);
        setElements((prev) => prev.filter((e) => !delSet.has(e.id)));
        setSelectedId((cur) => (cur && delSet.has(cur) ? null : cur));
      } else if (msg.type === 'notebook:meta_updated' && msg.notebookId === notebookId) {
        setNotebook((prev) =>
          prev
            ? {
                ...prev,
                title: msg.title ?? prev.title,
                cover_color: msg.cover_color ?? prev.cover_color,
                paper_style: msg.paper_style ?? prev.paper_style,
              }
            : prev
        );
        if (msg.title !== undefined) setTitleDraft(msg.title);
      }
    };

    return () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'notebook:leave', notebookId }));
      }
      ws.close();
    };
  }, [notebookId]);

  const sendWs = useCallback((payload: Record<string, any>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ ...payload, notebookId }));
    }
  }, [notebookId]);

  // Render loop
  const rafRef = useRef<number | null>(null);
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (canvas.width !== Math.floor(rect.width * dpr) || canvas.height !== Math.floor(rect.height * dpr)) {
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    const cam = cameraRef.current;
    drawPaperBackground(
      ctx,
      rect.width,
      rect.height,
      cam,
      notebook?.paper_style || 'dotted',
      isDark
    );

    ctx.translate(cam.x, cam.y);
    ctx.scale(cam.zoom, cam.zoom);

    for (const el of elementsRef.current) {
      if (el.id === editingTextId) continue;
      drawElement(ctx, el, isDark, imageCacheRef.current, () => requestRender());
    }

    // Draw live remote in-progress strokes
    for (const rs of Object.values(remoteStrokesRef.current)) {
      let sc = rs.style.color;
      if (isDark && (sc === '#1C1917' || sc === '#1c1917')) sc = '#F5F4F0';
      drawSmoothStroke(
        ctx,
        rs.points,
        sc,
        rs.style.strokeWidth,
        rs.elementType === 'highlighter' ? rs.style.opacity ?? 0.35 : 1
      );
    }

    // Draw local in-progress stroke
    if (interactionRef.current.mode === 'draw' && interactionRef.current.currentPoints.length > 0) {
      let sc = color;
      if (isDark && (sc === '#1C1917' || sc === '#1c1917')) sc = '#F5F4F0';
      drawSmoothStroke(
        ctx,
        interactionRef.current.currentPoints,
        tool === 'highlighter' ? (color === '#1C1917' ? '#FACC15' : color) : sc,
        tool === 'highlighter' ? Math.max(16, strokeWidth * 4) : strokeWidth,
        tool === 'highlighter' ? 0.35 : 1
      );
    }

    // Draw selection outline
    if (selectedId) {
      const sel = elementsRef.current.find((e) => e.id === selectedId);
      if (sel) {
        const b = getElementBounds(sel);
        ctx.save();
        ctx.strokeStyle = '#3B82F6';
        ctx.lineWidth = 1.5 / cam.zoom;
        ctx.setLineDash([5 / cam.zoom, 4 / cam.zoom]);
        ctx.strokeRect(b.x - 6, b.y - 6, b.width + 12, b.height + 12);
        ctx.restore();
      }
    }

    ctx.restore();
  }, [notebook?.paper_style, isDark, color, strokeWidth, tool, selectedId, editingTextId]);

  const requestRender = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(renderCanvas);
  }, [renderCanvas]);

  useEffect(() => {
    requestRender();
  }, [elements, camera, isDark, selectedId, editingTextId, notebook?.paper_style, requestRender]);

  useEffect(() => {
    if (editingTextId) {
      const timer = setTimeout(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
      }, 20);
      return () => clearTimeout(timer);
    }
  }, [editingTextId]);

  useEffect(() => {
    const onResize = () => requestRender();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [requestRender]);

  const pushUndo = useCallback((snapshot: CanvasElement[]) => {
    setUndoStack((prev) => [...prev.slice(-29), snapshot]);
    setRedoStack([]);
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      const current = elementsRef.current;
      setRedoStack((r) => [...r, current]);

      // Sync diff over WS
      const prevIds = new Set(previous.map((e) => e.id));
      const curIds = new Set(current.map((e) => e.id));
      const deleted = current.filter((e) => !prevIds.has(e.id)).map((e) => e.id);
      if (deleted.length > 0) sendWs({ type: 'element:delete', elementIds: deleted });
      for (const el of previous) {
        if (!curIds.has(el.id)) {
          sendWs({ type: 'element:add', element: el });
        } else {
          const curEl = current.find((c) => c.id === el.id);
          if (curEl && curEl.updated_at !== el.updated_at) {
            sendWs({ type: 'element:update', element: el });
          }
        }
      }

      setElements(previous);
      return prev.slice(0, -1);
    });
  }, [sendWs]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const nextState = prev[prev.length - 1];
      const current = elementsRef.current;
      setUndoStack((u) => [...u, current]);

      const nextIds = new Set(nextState.map((e) => e.id));
      const curIds = new Set(current.map((e) => e.id));
      const deleted = current.filter((e) => !nextIds.has(e.id)).map((e) => e.id);
      if (deleted.length > 0) sendWs({ type: 'element:delete', elementIds: deleted });
      for (const el of nextState) {
        if (!curIds.has(el.id)) {
          sendWs({ type: 'element:add', element: el });
        } else {
          const curEl = current.find((c) => c.id === el.id);
          if (curEl && curEl.updated_at !== el.updated_at) {
            sendWs({ type: 'element:update', element: el });
          }
        }
      }

      setElements(nextState);
      return prev.slice(0, -1);
    });
  }, [sendWs]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (editingTextId || editingTitle) return;
      if (e.code === 'Space') {
        interactionRef.current.spacePressed = true;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        pushUndo(elementsRef.current);
        setElements((prev) => prev.filter((el) => el.id !== selectedId));
        sendWs({ type: 'element:delete', elementIds: [selectedId] });
        setSelectedId(null);
      }
      if (e.key === 'v') setTool('select');
      if (e.key === 'h') setTool('hand');
      if (e.key === 'p') setTool('pen');
      if (e.key === 'm') setTool('highlighter');
      if (e.key === 'e') setTool('eraser');
      if (e.key === 'r') setTool('rect');
      if (e.key === 'o') setTool('ellipse');
      if (e.key === 's') setTool('sticky');
      if (e.key === 't') setTool('text');
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        interactionRef.current.spacePressed = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [editingTextId, editingTitle, selectedId, handleUndo, handleRedo, pushUndo, sendWs]);

  // Image paste support
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (editingTextId || editingTitle) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (!file) continue;
          const reader = new FileReader();
          reader.onload = () => {
            const src = reader.result as string;
            const center = screenToWorld(
              window.innerWidth / 2 - 130,
              window.innerHeight / 2 - 100,
              cameraRef.current
            );
            const newEl: CanvasElement = {
              id: makeId('img'),
              notebook_id: notebookId,
              type: 'image',
              data: { x: center.x, y: center.y, width: 260, height: 200, src, color, strokeWidth: 0 },
              z_index: elementsRef.current.length,
              created_by: user?.id || '',
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            };
            pushUndo(elementsRef.current);
            setElements((prev) => [...prev, newEl]);
            sendWs({ type: 'element:add', element: newEl });
          };
          reader.readAsDataURL(file);
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [editingTextId, editingTitle, notebookId, user?.id, color, pushUndo, sendWs]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const src = reader.result as string;
      const center = screenToWorld(
        window.innerWidth / 2 - 140,
        window.innerHeight / 2 - 100,
        cameraRef.current
      );
      const newEl: CanvasElement = {
        id: makeId('img'),
        notebook_id: notebookId,
        type: 'image',
        data: { x: center.x, y: center.y, width: 280, height: 210, src, color, strokeWidth: 0 },
        z_index: elementsRef.current.length,
        created_by: user?.id || '',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      pushUndo(elementsRef.current);
      setElements((prev) => [...prev, newEl]);
      sendWs({ type: 'element:add', element: newEl });
      setTool('select');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  // Pointer handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (editingTextId) {
      commitTextEdit();
      return;
    }
    setShowPaperMenu(false);
    setShowShapeMenu(false);

    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy, cameraRef.current);

    if (tool === 'sticky' || tool === 'text') {
      const id = makeId(tool);
      const now = new Date().toISOString();
      const newEl: CanvasElement = {
        id,
        notebook_id: notebookId,
        type: tool,
        data:
          tool === 'sticky'
            ? {
                x: world.x - 100,
                y: world.y - 90,
                width: 200,
                height: 180,
                color: '#1C1917',
                stickyColor,
                strokeWidth: 1,
                fontSize: 16,
                text: '',
              }
            : {
                x: world.x,
                y: world.y - 12,
                width: 280,
                height: 80,
                color,
                strokeWidth: 1,
                fontSize: 20,
                text: '',
              },
        z_index: elementsRef.current.length,
        created_by: user?.id || '',
        created_at: now,
        updated_at: now,
      };
      pushUndo(elementsRef.current);
      setElements((prev) => [...prev, newEl]);
      sendWs({ type: 'element:add', element: newEl });
      setSelectedId(id);
      setEditingTextId(id);
      setEditingTextValue('');
      setTool('select');
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const inter = interactionRef.current;
    inter.startScreen = { x: sx, y: sy };
    inter.lastScreen = { x: sx, y: sy };
    inter.startWorld = world;

    // Pan with Hand tool, Spacebar, or Middle mouse button
    if (tool === 'hand' || inter.spacePressed || e.button === 1) {
      inter.mode = 'pan';
      return;
    }

    if (tool === 'select') {
      const hit = [...elementsRef.current]
        .reverse()
        .find((el) => hitTestElement(el, world.x, world.y, 10 / cameraRef.current.zoom));
      if (hit) {
        setSelectedId(hit.id);
        inter.mode = 'move';
        inter.activeElementId = hit.id;
        inter.originalElement = JSON.parse(JSON.stringify(hit));
        inter.dragOffset = { x: world.x, y: world.y };
        pushUndo(elementsRef.current);
      } else {
        setSelectedId(null);
      }
      return;
    }

    if (tool === 'eraser') {
      inter.mode = 'erase';
      const hit = [...elementsRef.current]
        .reverse()
        .find((el) => hitTestElement(el, world.x, world.y, 12 / cameraRef.current.zoom));
      if (hit) {
        pushUndo(elementsRef.current);
        setElements((prev) => prev.filter((el) => el.id !== hit.id));
        sendWs({ type: 'element:delete', elementIds: [hit.id] });
      }
      return;
    }

    if (tool === 'pen' || tool === 'highlighter') {
      inter.mode = 'draw';
      inter.activeElementId = makeId(tool === 'pen' ? 'str' : 'hl');
      inter.currentPoints = [world];
      requestRender();
      return;
    }

    if (['rect', 'ellipse', 'diamond', 'line', 'arrow'].includes(tool)) {
      inter.mode = 'shape';
      const id = makeId('shp');
      inter.activeElementId = id;
      const now = new Date().toISOString();
      const newEl: CanvasElement = {
        id,
        notebook_id: notebookId,
        type: tool as any,
        data: {
          x: world.x,
          y: world.y,
          width: 0,
          height: 0,
          x2: world.x,
          y2: world.y,
          color,
          strokeWidth,
        },
        z_index: elementsRef.current.length,
        created_by: user?.id || '',
        created_at: now,
        updated_at: now,
      };
      pushUndo(elementsRef.current);
      setElements((prev) => [...prev, newEl]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = screenToWorld(sx, sy, cameraRef.current);
    const inter = interactionRef.current;

    // Throttled cursor broadcast (~30fps)
    const nowMs = Date.now();
    if (nowMs - lastCursorSentRef.current > 33) {
      lastCursorSentRef.current = nowMs;
      sendWs({
        type: 'cursor:move',
        x: world.x,
        y: world.y,
        activity:
          inter.mode === 'draw' || inter.mode === 'shape'
            ? 'drawing'
            : editingTextId
            ? 'typing'
            : 'idle',
      });
    }

    if (inter.mode === 'pan') {
      const dx = sx - inter.lastScreen.x;
      const dy = sy - inter.lastScreen.y;
      inter.lastScreen = { x: sx, y: sy };
      setCamera((prev) => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
      return;
    }

    if (inter.mode === 'draw') {
      inter.currentPoints.push(world);
      requestRender();
      if (nowMs - lastStreamSentRef.current > 28 && inter.activeElementId) {
        lastStreamSentRef.current = nowMs;
        sendWs({
          type: 'stroke:stream',
          strokeId: inter.activeElementId,
          elementType: tool === 'highlighter' ? 'highlighter' : 'stroke',
          points: inter.currentPoints,
          style: {
            color: tool === 'highlighter' ? (color === '#1C1917' ? '#FACC15' : color) : color,
            strokeWidth: tool === 'highlighter' ? Math.max(16, strokeWidth * 4) : strokeWidth,
            opacity: tool === 'highlighter' ? 0.35 : 1,
          },
        });
      }
      return;
    }

    if (inter.mode === 'shape' && inter.activeElementId) {
      setElements((prev) =>
        prev.map((el) => {
          if (el.id !== inter.activeElementId) return el;
          return {
            ...el,
            data: {
              ...el.data,
              width: world.x - inter.startWorld.x,
              height: world.y - inter.startWorld.y,
              x2: world.x,
              y2: world.y,
            },
          };
        })
      );
      return;
    }

    if (inter.mode === 'move' && inter.activeElementId && inter.originalElement) {
      const dx = world.x - inter.dragOffset.x;
      const dy = world.y - inter.dragOffset.y;
      const orig = inter.originalElement;

      setElements((prev) =>
        prev.map((el) => {
          if (el.id !== inter.activeElementId) return el;
          if (orig.type === 'stroke' || orig.type === 'highlighter') {
            return {
              ...el,
              data: {
                ...orig.data,
                points: (orig.data.points || []).map((p) => ({ x: p.x + dx, y: p.y + dy })),
              },
            };
          }
          if (orig.type === 'line' || orig.type === 'arrow') {
            return {
              ...el,
              data: {
                ...orig.data,
                x: (orig.data.x ?? 0) + dx,
                y: (orig.data.y ?? 0) + dy,
                x2: (orig.data.x2 ?? 0) + dx,
                y2: (orig.data.y2 ?? 0) + dy,
              },
            };
          }
          return {
            ...el,
            data: {
              ...orig.data,
              x: (orig.data.x ?? 0) + dx,
              y: (orig.data.y ?? 0) + dy,
            },
          };
        })
      );
      return;
    }

    if (inter.mode === 'erase') {
      const hit = [...elementsRef.current]
        .reverse()
        .find((el) => hitTestElement(el, world.x, world.y, 12 / cameraRef.current.zoom));
      if (hit) {
        setElements((prev) => prev.filter((el) => el.id !== hit.id));
        sendWs({ type: 'element:delete', elementIds: [hit.id] });
      }
    }
  };

  const handlePointerUp = () => {
    const inter = interactionRef.current;
    if (inter.mode === 'draw' && inter.activeElementId && inter.currentPoints.length > 0) {
      const now = new Date().toISOString();
      const newEl: CanvasElement = {
        id: inter.activeElementId,
        notebook_id: notebookId,
        type: tool === 'highlighter' ? 'highlighter' : 'stroke',
        data: {
          points: [...inter.currentPoints],
          color: tool === 'highlighter' ? (color === '#1C1917' ? '#FACC15' : color) : color,
          strokeWidth: tool === 'highlighter' ? Math.max(16, strokeWidth * 4) : strokeWidth,
          opacity: tool === 'highlighter' ? 0.35 : 1,
        },
        z_index: elementsRef.current.length,
        created_by: user?.id || '',
        created_at: now,
        updated_at: now,
      };
      pushUndo(elementsRef.current);
      setElements((prev) => [...prev, newEl]);
      sendWs({ type: 'element:add', element: newEl });
    } else if (inter.mode === 'shape' && inter.activeElementId) {
      const created = elementsRef.current.find((e) => e.id === inter.activeElementId);
      if (created) {
        sendWs({ type: 'element:add', element: created });
      }
    } else if (inter.mode === 'move' && inter.activeElementId) {
      const moved = elementsRef.current.find((e) => e.id === inter.activeElementId);
      if (moved) {
        sendWs({ type: 'element:update', element: moved });
      }
    }

    inter.mode = 'none';
    inter.activeElementId = null;
    inter.currentPoints = [];
    inter.originalElement = null;
    requestRender();
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const world = screenToWorld(
      e.clientX - rect.left,
      e.clientY - rect.top,
      cameraRef.current
    );
    const hit = [...elementsRef.current]
      .reverse()
      .find(
        (el) =>
          (el.type === 'sticky' || el.type === 'text') &&
          hitTestElement(el, world.x, world.y, 6)
      );
    if (hit) {
      setSelectedId(hit.id);
      setEditingTextId(hit.id);
      setEditingTextValue(hit.data.text || '');
    }
  };

  const commitTextEdit = () => {
    if (!editingTextId) return;
    const target = elementsRef.current.find((e) => e.id === editingTextId);
    if (target) {
      if (target.type === 'text' && editingTextValue.trim() === '') {
        setElements((prev) => prev.filter((e) => e.id !== target.id));
        sendWs({ type: 'element:delete', elementIds: [target.id] });
        setSelectedId(null);
      } else {
        const updated: CanvasElement = {
          ...target,
          data: { ...target.data, text: editingTextValue },
          updated_at: new Date().toISOString(),
        };
        setElements((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
        sendWs({ type: 'element:update', element: updated });
      }
    }
    setEditingTextId(null);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      setCamera((prev) => {
        const nextZoom = Math.max(0.25, Math.min(3, prev.zoom * factor));
        const wx = (sx - prev.x) / prev.zoom;
        const wy = (sy - prev.y) / prev.zoom;
        return {
          zoom: nextZoom,
          x: sx - wx * nextZoom,
          y: sy - wy * nextZoom,
        };
      });
    } else {
      setCamera((prev) => ({
        ...prev,
        x: prev.x - e.deltaX,
        y: prev.y - e.deltaY,
      }));
    }
  };

  const adjustZoom = (delta: number) => {
    setCamera((prev) => {
      const nextZoom = Math.max(0.25, Math.min(3, +(prev.zoom + delta).toFixed(2)));
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      const wx = (cx - prev.x) / prev.zoom;
      const wy = (cy - prev.y) / prev.zoom;
      return {
        zoom: nextZoom,
        x: cx - wx * nextZoom,
        y: cy - wy * nextZoom,
      };
    });
  };

  const handlePaperChange = async (style: PaperStyle) => {
    setShowPaperMenu(false);
    setNotebook((prev) => (prev ? { ...prev, paper_style: style } : prev));
    sendWs({ type: 'notebook:meta', paper_style: style });
    await apiFetch(`/api/notebooks/${notebookId}`, {
      method: 'PATCH',
      body: JSON.stringify({ paper_style: style }),
    }).catch(() => {});
  };

  const handleTitleSave = async () => {
    setEditingTitle(false);
    const clean = titleDraft.trim() || notebook?.title || 'Untitled Notebook';
    setTitleDraft(clean);
    if (clean === notebook?.title) return;
    setNotebook((prev) => (prev ? { ...prev, title: clean } : prev));
    sendWs({ type: 'notebook:meta', title: clean });
    await apiFetch(`/api/notebooks/${notebookId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title: clean }),
    }).catch(() => {});
  };

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `${(notebook?.title || 'notebook').replace(/\s+/g, '-').toLowerCase()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  if (loadError) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <p className="font-display text-lg font-semibold mb-2">{loadError}</p>
        <button
          onClick={onBack}
          className="px-4 py-2 rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-sm font-medium"
        >
          Back to Dashboard
        </button>
      </div>
    );
  }

  const partner = participants.find((p) => p.id !== user?.id);
  const editingEl = editingTextId ? elements.find((e) => e.id === editingTextId) : null;
  const cursorStyle =
    tool === 'hand' || interactionRef.current.spacePressed
      ? 'grab'
      : tool === 'select'
      ? 'default'
      : tool === 'text'
      ? 'text'
      : 'crosshair';

  return (
    <div className="relative w-screen h-screen overflow-hidden select-none bg-[#faf9f6] dark:bg-[#141413]">
      {/* Infinite Canvas */}
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        onWheel={handleWheel}
        style={{ cursor: cursorStyle, touchAction: 'none' }}
        className="w-full h-full block"
      />

      {/* Inline Text / Sticky Note Editor Overlay */}
      {editingEl && (
        <textarea
          ref={textareaRef}
          autoFocus
          value={editingTextValue}
          onChange={(e) => setEditingTextValue(e.target.value)}
          onBlur={commitTextEdit}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
              e.preventDefault();
              commitTextEdit();
            }
          }}
          placeholder={editingEl.type === 'sticky' ? 'Write a note...' : 'Type something...'}
          style={{
            left: (editingEl.data.x ?? 0) * camera.zoom + camera.x + (editingEl.type === 'sticky' ? 12 * camera.zoom : 0),
            top: (editingEl.data.y ?? 0) * camera.zoom + camera.y + (editingEl.type === 'sticky' ? 14 * camera.zoom : 0),
            width: Math.max(160, ((editingEl.data.width || 240) - (editingEl.type === 'sticky' ? 24 : 0)) * camera.zoom),
            height: Math.max(64, ((editingEl.data.height || 160) - (editingEl.type === 'sticky' ? 24 : 0)) * camera.zoom),
            fontSize: (editingEl.data.fontSize || (editingEl.type === 'sticky' ? 16 : 20)) * camera.zoom,
            backgroundColor: editingEl.type === 'sticky' ? editingEl.data.stickyColor || '#FEF3C7' : (isDark ? 'rgba(30,30,28,0.85)' : 'rgba(255,255,255,0.85)'),
            color: editingEl.type === 'sticky' ? '#1C1917' : isDark && editingEl.data.color === '#1C1917' ? '#F5F4F0' : editingEl.data.color,
          }}
          className="fixed z-40 resize-none outline-none rounded-xl px-2.5 py-1.5 font-medium leading-snug border-2 border-blue-500/70 shadow-sm select-text"
        />
      )}

      {/* Remote Collaborator Cursors */}
      {Object.values(remoteCursors).map((rc) => {
        if (Date.now() - rc.lastSeen > 15000) return null;
        const sx = rc.x * camera.zoom + camera.x;
        const sy = rc.y * camera.zoom + camera.y;
        return (
          <div
            key={rc.userId}
            style={{ transform: `translate(${sx}px, ${sy}px)` }}
            className="pointer-events-none fixed top-0 left-0 z-30 transition-transform duration-75"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M5 3L19 10L12 13L9 20L5 3Z"
                fill={rc.color}
                stroke="white"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
            <div
              style={{ backgroundColor: rc.color }}
              className="ml-3 -mt-1 px-2 py-0.5 rounded-full text-[11px] font-medium text-white shadow-sm whitespace-nowrap flex items-center gap-1"
            >
              <span>{rc.name.split(' ')[0]}</span>
              {rc.activity === 'drawing' && <span className="opacity-80">· drawing</span>}
              {rc.activity === 'typing' && <span className="opacity-80">· typing</span>}
            </div>
          </div>
        );
      })}

      {/* Floating Top Bar */}
      <header className="fixed top-4 left-4 right-4 z-30 flex items-center justify-between pointer-events-none gap-3">
        {/* Left: Back + Title + Sync */}
        <div className="pointer-events-auto flex items-center gap-2 bg-white/90 dark:bg-[#1e1e1c]/90 backdrop-blur-xl border border-stone-200/80 dark:border-stone-800 rounded-2xl px-2.5 py-1.5 shadow-sm">
          <button
            onClick={onBack}
            className="p-1.5 rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition"
            title="Back to Dashboard"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="h-4 w-px bg-stone-200 dark:bg-stone-800" />

          {notebook && (
            <div
              className="w-3 h-3 rounded-full shrink-0 ml-1"
              style={{ backgroundColor: notebook.cover_color }}
            />
          )}

          {editingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={handleTitleSave}
              onKeyDown={(e) => e.key === 'Enter' && handleTitleSave()}
              className="px-2 py-0.5 rounded-lg bg-stone-100 dark:bg-stone-800 text-sm font-display font-semibold outline-none w-44"
            />
          ) : (
            <button
              onClick={() => setEditingTitle(true)}
              className="px-1.5 py-0.5 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 text-sm font-display font-semibold truncate max-w-[180px] sm:max-w-[260px]"
              title="Click to rename"
            >
              {notebook?.title || 'Loading...'}
            </button>
          )}

          <div
            className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
              wsConnected
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400'
            }`}
          >
            {wsConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            <span className="hidden sm:inline">{wsConnected ? 'Live' : 'Reconnecting'}</span>
          </div>
        </div>

        {/* Right: Collaborator Presence + Paper + Export + Theme */}
        <div className="pointer-events-auto flex items-center gap-2 bg-white/90 dark:bg-[#1e1e1c]/90 backdrop-blur-xl border border-stone-200/80 dark:border-stone-800 rounded-2xl px-2.5 py-1.5 shadow-sm">
          {partner ? (
            <div className="flex items-center gap-2 pr-2 border-r border-stone-200 dark:border-stone-800">
              <Avatar name={partner.name} color={partner.avatar_color} size="xs" isOnline={true} />
              <span className="text-xs font-medium hidden md:inline">{partner.name}</span>
            </div>
          ) : (
            <button
              onClick={onBack}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition"
              title="Invite a collaborator from the dashboard"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">2-Person Space</span>
            </button>
          )}

          {/* Paper Style Menu */}
          <div className="relative">
            <button
              onClick={() => setShowPaperMenu((v) => !v)}
              className="p-1.5 rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition flex items-center gap-1 text-xs"
              title="Paper style"
            >
              <FileText className="w-4 h-4" />
              <span className="hidden md:inline capitalize">{notebook?.paper_style || 'dotted'}</span>
            </button>
            {showPaperMenu && (
              <div className="absolute right-0 mt-2 w-32 bg-white dark:bg-[#1e1e1c] border border-stone-200 dark:border-stone-800 rounded-2xl shadow-xl p-1.5 space-y-0.5">
                {(['dotted', 'lined', 'grid', 'blank'] as PaperStyle[]).map((style) => (
                  <button
                    key={style}
                    onClick={() => handlePaperChange(style)}
                    className={`w-full text-left px-3 py-1.5 rounded-xl text-xs capitalize transition ${
                      notebook?.paper_style === style
                        ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-medium'
                        : 'hover:bg-stone-100 dark:hover:bg-stone-800'
                    }`}
                  >
                    {style}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            onClick={handleExportPng}
            className="p-1.5 rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition"
            title="Export as PNG"
          >
            <Download className="w-4 h-4" />
          </button>

          <button
            onClick={toggleTheme}
            className="p-1.5 rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition"
            title="Toggle light/dark mode"
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Contextual Style Bar (above bottom dock) */}
      {(['pen', 'highlighter', 'rect', 'ellipse', 'diamond', 'line', 'arrow', 'text', 'sticky'].includes(tool) ||
        selectedId) && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-30 bg-white/95 dark:bg-[#1e1e1c]/95 backdrop-blur-xl border border-stone-200/80 dark:border-stone-800 rounded-2xl px-3 py-2 shadow-lg flex items-center gap-3">
          {tool === 'sticky' ? (
            <div className="flex items-center gap-1.5">
              {STICKY_COLORS.map((sc) => (
                <button
                  key={sc}
                  onClick={() => setStickyColor(sc)}
                  style={{ backgroundColor: sc }}
                  className={`w-5 h-5 rounded-full border border-stone-300/60 transition ${
                    stickyColor === sc ? 'scale-115 ring-2 ring-stone-900 dark:ring-stone-100' : ''
                  }`}
                />
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              {PEN_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  style={{ backgroundColor: isDark && c === '#1C1917' ? '#F5F4F0' : c }}
                  className={`w-5 h-5 rounded-full transition ${
                    color === c
                      ? 'scale-115 ring-2 ring-offset-1 ring-stone-900 dark:ring-stone-100 dark:ring-offset-[#1e1e1c]'
                      : 'hover:scale-105'
                  }`}
                />
              ))}
            </div>
          )}

          {['pen', 'highlighter', 'rect', 'ellipse', 'diamond', 'line', 'arrow'].includes(tool) && (
            <>
              <div className="h-4 w-px bg-stone-200 dark:bg-stone-800" />
              <div className="flex items-center gap-1">
                {[2, 4, 7, 11].map((w) => (
                  <button
                    key={w}
                    onClick={() => setStrokeWidth(w)}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center transition ${
                      strokeWidth === w
                        ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                        : 'hover:bg-stone-100 dark:hover:bg-stone-800'
                    }`}
                    title={`Stroke ${w}px`}
                  >
                    <span
                      className="rounded-full bg-current"
                      style={{ width: Math.min(14, w + 3), height: Math.min(14, w + 3) }}
                    />
                  </button>
                ))}
              </div>
            </>
          )}

          {selectedId && (
            <>
              <div className="h-4 w-px bg-stone-200 dark:bg-stone-800" />
              <button
                onClick={() => {
                  pushUndo(elementsRef.current);
                  setElements((prev) => prev.filter((e) => e.id !== selectedId));
                  sendWs({ type: 'element:delete', elementIds: [selectedId] });
                  setSelectedId(null);
                }}
                className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition"
                title="Delete selected"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      )}

      {/* Floating Bottom-Center Tool Dock */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 bg-white/95 dark:bg-[#1e1e1c]/95 backdrop-blur-xl border border-stone-200/80 dark:border-stone-800 rounded-2xl p-1.5 shadow-xl flex items-center gap-1 max-w-[95vw] overflow-x-auto">
        {(
          [
            { id: 'select', icon: MousePointer2, label: 'Select (V)' },
            { id: 'hand', icon: Hand, label: 'Pan (H)' },
            { id: 'pen', icon: Pen, label: 'Pen (P)' },
            { id: 'highlighter', icon: Highlighter, label: 'Highlighter (M)' },
            { id: 'eraser', icon: Eraser, label: 'Eraser (E)' },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tool === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTool(item.id)}
              title={item.label}
              className={`p-2.5 rounded-xl transition shrink-0 ${
                active
                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 shadow-xs'
                  : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
              }`}
            >
              <Icon className="w-4 h-4" />
            </button>
          );
        })}

        <div className="h-5 w-px bg-stone-200 dark:bg-stone-800 mx-0.5 shrink-0" />

        {/* Shapes */}
        <div className="relative shrink-0">
          <button
            onClick={() => setShowShapeMenu((v) => !v)}
            title="Shapes"
            className={`p-2.5 rounded-xl transition ${
              ['rect', 'ellipse', 'diamond', 'line', 'arrow'].includes(tool)
                ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 shadow-xs'
                : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
            }`}
          >
            {tool === 'ellipse' ? (
              <Circle className="w-4 h-4" />
            ) : tool === 'diamond' ? (
              <Diamond className="w-4 h-4" />
            ) : tool === 'line' ? (
              <Minus className="w-4 h-4" />
            ) : tool === 'arrow' ? (
              <ArrowUpRight className="w-4 h-4" />
            ) : (
              <Square className="w-4 h-4" />
            )}
          </button>

          {showShapeMenu && (
            <div className="fixed bottom-20 left-1/2 -translate-x-1/2 bg-white dark:bg-[#1e1e1c] border border-stone-200 dark:border-stone-800 rounded-2xl shadow-xl p-1.5 flex items-center gap-1 z-40">
              {(
                [
                  { id: 'rect', icon: Square, label: 'Rectangle (R)' },
                  { id: 'ellipse', icon: Circle, label: 'Circle (O)' },
                  { id: 'diamond', icon: Diamond, label: 'Diamond' },
                  { id: 'line', icon: Minus, label: 'Line' },
                  { id: 'arrow', icon: ArrowUpRight, label: 'Arrow' },
                ] as const
              ).map((s) => {
                const SIcon = s.icon;
                return (
                  <button
                    key={s.id}
                    onClick={() => {
                      setTool(s.id);
                      setShowShapeMenu(false);
                    }}
                    title={s.label}
                    className={`p-2 rounded-xl transition ${
                      tool === s.id
                        ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                        : 'hover:bg-stone-100 dark:hover:bg-stone-800'
                    }`}
                  >
                    <SIcon className="w-4 h-4" />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          onClick={() => setTool('sticky')}
          title="Sticky Note (S)"
          className={`p-2.5 rounded-xl transition shrink-0 ${
            tool === 'sticky'
              ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 shadow-xs'
              : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
          }`}
        >
          <StickyNote className="w-4 h-4" />
        </button>

        <button
          onClick={() => setTool('text')}
          title="Text (T)"
          className={`p-2.5 rounded-xl transition shrink-0 ${
            tool === 'text'
              ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 shadow-xs'
              : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800'
          }`}
        >
          <Type className="w-4 h-4" />
        </button>

        <button
          onClick={() => fileInputRef.current?.click()}
          title="Add Image"
          className="p-2.5 rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition shrink-0"
        >
          <ImageIcon className="w-4 h-4" />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleImageUpload}
          className="hidden"
        />

        <div className="h-5 w-px bg-stone-200 dark:bg-stone-800 mx-0.5 shrink-0" />

        <button
          onClick={handleUndo}
          disabled={undoStack.length === 0}
          title="Undo (Cmd+Z)"
          className="p-2.5 rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition disabled:opacity-30 shrink-0"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          onClick={handleRedo}
          disabled={redoStack.length === 0}
          title="Redo (Cmd+Shift+Z)"
          className="p-2.5 rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition disabled:opacity-30 shrink-0"
        >
          <Redo2 className="w-4 h-4" />
        </button>
      </div>

      {/* Floating Bottom-Right Zoom Controls */}
      <div className="fixed bottom-4 right-4 z-30 hidden sm:flex items-center gap-1 bg-white/90 dark:bg-[#1e1e1c]/90 backdrop-blur-xl border border-stone-200/80 dark:border-stone-800 rounded-2xl p-1 shadow-sm">
        <button
          onClick={() => adjustZoom(-0.15)}
          className="p-1.5 rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
          title="Zoom out"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          onClick={() => setCamera({ x: 0, y: 0, zoom: 1 })}
          className="px-2 py-1 text-xs font-mono-code text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 rounded-lg min-w-[48px]"
          title="Reset view to 100%"
        >
          {Math.round(camera.zoom * 100)}%
        </button>
        <button
          onClick={() => adjustZoom(0.15)}
          className="p-1.5 rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800"
          title="Zoom in"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
