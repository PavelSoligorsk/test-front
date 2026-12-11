import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MAX_ZOOM, MIN_ZOOM, cameraAtZoom1, fitCamera, loadLocalCamera, saveLocalCamera } from './camera';
import { cullingRect } from './culling';
import { clamp } from './geometry';
import { DEFAULT_SURFACE } from './meta';

const DEFAULT_CAMERA = { x: 64, y: 72, zoom: 1 };
const COMMIT_MS = 120;

function gridLine(color) {
  return color === '#2c2c2e' ? 'rgba(255,255,255,0.28)' : 'rgba(120, 132, 148, 0.45)';
}

/**
 * Камера холста. Во время жеста она живёт в ref и красится раз в кадр:
 * у мира меняется только transform, у сетки — размер и позиция готового узора.
 * В React камера попадает после паузы или когда экран вышел из полосы отсечения.
 */
export function useBoardCamera({ boardId, viewportRef, worldRef, gridRef, zoomLabelRef, surfaceRef, isDragging, onPaint }) {
  const [saved] = useState(() => {
    const loaded = loadLocalCamera(boardId);
    if (!loaded) return null;
    const next = cameraAtZoom1(loaded);
    if (loaded.zoom !== 1) saveLocalCamera(boardId, next);
    return next;
  });
  const cameraRef = useRef(saved || DEFAULT_CAMERA);
  const [camera, setCamera] = useState(saved || DEFAULT_CAMERA);
  const [viewSize, setViewSize] = useState({ w: 0, h: 0 });
  const hooksRef = useRef({ isDragging, onPaint });
  const rectRef = useRef(null);
  const stateRef = useRef({
    frame: 0,
    commit: 0,
    surfaceKey: '',
    rendered: null,
    following: false,
    gesturing: false,
    zoomBoost: false,
  });

  useLayoutEffect(() => {
    hooksRef.current = { isDragging, onPaint };
  });

  const api = useMemo(() => {
    const state = stateRef.current;

    function readViewportRect() {
      const viewport = viewportRef.current;
      if (!viewport) return rectRef.current;
      const rect = viewport.getBoundingClientRect();
      const next = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      rectRef.current = next;
      return next;
    }

    function syncViewportBox() {
      const next = readViewportRect();
      if (!next) return;
      const w = Math.round(next.width);
      const h = Math.round(next.height);
      setViewSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    }

    function viewportRect() {
      return rectRef.current || readViewportRect();
    }

    // Один замер на жест. Пока жест идёт, прямоугольник не перечитываем.
    function beginGesture() {
      if (state.gesturing) return;
      state.gesturing = true;
      readViewportRect();
    }

    function armZoom() {
      state.zoomBoost = true;
    }

    function releaseZoom() {
      state.zoomBoost = false;
      const world = worldRef.current;
      if (world) world.style.willChange = '';
    }

    // Картинку градиента собираем при смене цвета или типа. Масштаб её не трогает.
    function paintGridImage(look) {
      const viewport = viewportRef.current;
      const grid = gridRef.current;
      if (!viewport || !grid) return;
      const key = `${look.color}|${look.grid}`;
      const missing = look.grid !== 'empty' && !grid.style.backgroundImage;
      if (state.surfaceKey === key && !missing) return;
      state.surfaceKey = key;
      viewport.style.backgroundColor = look.color;
      viewport.style.backgroundImage = 'none';
      const line = gridLine(look.color);
      grid.style.backgroundRepeat = 'repeat';
      if (look.grid === 'empty') {
        grid.style.backgroundImage = 'none';
      } else if (look.grid === 'rule') {
        // Линия сверху тайла, на одной фазе с клеткой. Строка не зависит от масштаба.
        grid.style.backgroundImage = `linear-gradient(to bottom, ${line} 0px 1px, transparent 1px)`;
      } else {
        grid.style.backgroundImage = `linear-gradient(to right, ${line} 1px, transparent 1px), linear-gradient(to bottom, ${line} 1px, transparent 1px)`;
      }
    }

    function paintSurface(cam) {
      const look = surfaceRef.current || DEFAULT_SURFACE;
      paintGridImage(look);
      const grid = gridRef.current;
      if (!grid || look.grid === 'empty') return;
      const step = 28 * (cam?.zoom || 1);
      if (look.grid === 'rule') {
        grid.style.backgroundSize = `100% ${step}px`;
        grid.style.backgroundPosition = `0px ${cam.y}px`;
      } else {
        grid.style.backgroundSize = `${step}px ${step}px`;
        grid.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
      }
    }

    // Отрисована полоса вокруг экрана. Пока вид внутри, React не трогаем.
    function followCulling(cam) {
      const rendered = state.rendered;
      const box = rectRef.current;
      if (!rendered || state.following || !box?.width || !box?.height) return;
      const w = box.width / cam.zoom;
      const h = box.height / cam.zoom;
      const x = -cam.x / cam.zoom;
      const y = -cam.y / cam.zoom;
      const inside = x >= rendered.x && y >= rendered.y && x + w <= rendered.x + rendered.w && y + h <= rendered.y + rendered.h;
      if (inside) return;
      state.following = true;
      setCamera({ ...cam });
    }

    function paintNow() {
      if (state.frame) {
        cancelAnimationFrame(state.frame);
        state.frame = 0;
      }
      const cam = cameraRef.current;
      const world = worldRef.current;
      if (world) world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})`;
      paintSurface(cam);
      if (zoomLabelRef.current) zoomLabelRef.current.textContent = `${Math.round(cam.zoom * 100)}%`;
      hooksRef.current.onPaint?.();
      followCulling(cam);
    }

    // Камера меняется на каждое событие колеса и указателя, а красится раз в кадр.
    function paint(cam) {
      cameraRef.current = cam;
      if (state.frame) return;
      state.frame = requestAnimationFrame(() => {
        state.frame = 0;
        paintNow();
      });
    }

    function publish() {
      const cam = cameraRef.current;
      state.gesturing = false;
      releaseZoom();
      setCamera((prev) => (prev.x === cam.x && prev.y === cam.y && prev.zoom === cam.zoom ? prev : cam));
      saveLocalCamera(boardId, cam);
    }

    function cancelCommit() {
      window.clearTimeout(state.commit);
      state.commit = 0;
    }

    function scheduleCommit() {
      cancelCommit();
      state.commit = window.setTimeout(() => {
        if (hooksRef.current.isDragging?.()) {
          scheduleCommit();
          return;
        }
        publish();
      }, COMMIT_MS);
    }

    function clientToWorld(clientX, clientY) {
      const rect = rectRef.current || readViewportRect();
      if (!rect) return null;
      const cam = cameraRef.current;
      return { x: (clientX - rect.left - cam.x) / cam.zoom, y: (clientY - rect.top - cam.y) / cam.zoom };
    }

    function centerWorld() {
      const rect = viewportRect();
      if (!rect) return null;
      return clientToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
    }

    function zoomAt(nextZoom, clientX, clientY) {
      beginGesture();
      armZoom();
      const rect = rectRef.current;
      if (!rect) return;
      const cam = cameraRef.current;
      const zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const worldX = (px - cam.x) / cam.zoom;
      const worldY = (py - cam.y) / cam.zoom;
      paint({ zoom, x: px - worldX * zoom, y: py - worldY * zoom });
      scheduleCommit();
    }

    function zoomBy(factor) {
      beginGesture();
      const rect = rectRef.current;
      if (!rect) return;
      zoomAt(cameraRef.current.zoom * factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
    }

    /** Показать рамку целиком (или середину пустой доски). */
    function fit(bounds, maxZoom = 2) {
      beginGesture();
      armZoom();
      const rect = rectRef.current;
      if (!rect) return;
      const cam = bounds
        ? fitCamera(bounds, rect.width, rect.height, { padding: 96, maxZoom })
        : { x: Math.round(rect.width / 2), y: Math.round(rect.height / 2), zoom: 1 };
      paint(cam);
      scheduleCommit();
    }

    /** Чужой «притянуть к моему виду»: сразу, без жеста. */
    function jumpTo(cam) {
      const next = { x: Number(cam.x) || 0, y: Number(cam.y) || 0, zoom: clamp(Number(cam.zoom) || 1, MIN_ZOOM, MAX_ZOOM) };
      state.gesturing = false;
      releaseZoom();
      paint(next);
      cameraRef.current = next;
      setCamera(next);
      saveLocalCamera(boardId, next);
    }

    function wheel(event) {
      if (!event.isTrusted) return;
      if (event.target instanceof Element && event.target.closest('[data-geo-live]')) return;
      event.preventDefault();
      beginGesture();
      const cam = cameraRef.current;
      const scale = event.deltaMode === 1 ? 16 : 1;
      if (event.ctrlKey || event.metaKey) {
        const delta = clamp(event.deltaY * scale, -60, 60);
        zoomAt(cam.zoom * Math.exp(-delta * 0.006), event.clientX, event.clientY);
        return;
      }
      paint({ ...cam, x: cam.x - event.deltaX * scale, y: cam.y - event.deltaY * scale });
      scheduleCommit();
    }

    return {
      paint,
      paintNow,
      paintSurface,
      publish,
      scheduleCommit,
      cancelCommit,
      beginGesture,
      armZoom,
      viewportRect,
      syncViewportBox,
      clientToWorld,
      centerWorld,
      zoomAt,
      zoomBy,
      zoomTo: (zoom) => zoomBy(zoom / cameraRef.current.zoom),
      fit,
      jumpTo,
      wheel,
    };
  }, [boardId, viewportRef, worldRef, gridRef, zoomLabelRef, surfaceRef]);

  useLayoutEffect(() => {
    stateRef.current.rendered = cullingRect(camera, viewSize);
    stateRef.current.following = false;
  }, [camera, viewSize]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const onWheel = (event) => api.wheel(event);
    const onResize = () => api.syncViewportBox();
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);
    api.syncViewportBox();
    let observer = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => api.syncViewportBox());
      observer.observe(el);
    }
    const state = stateRef.current;
    return () => {
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      cancelAnimationFrame(state.frame);
      window.clearTimeout(state.commit);
    };
  }, [api, viewportRef]);

  // api — стабильный набор методов (для модулей вне React), остальное — для рендера.
  return { camera, viewSize, cameraRef, saved, api, ...api };
}
