import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Eye,
  EyeOff,
  Hand,
  Image,
  LocateFixed,
  Maximize2,
  Grid3x3,
  Menu,
  Minus,
  Circle,
  MousePointer2,
  Pencil,
  Pi,
  Pointer,
  Plus,
  Redo2,
  Square,
  StickyNote,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import ObjectLayer from './ObjectLayer';
import { useBoardCamera } from './useBoardCamera';
import { POINTER_ACTIONS, createPointerInput, forwardActions } from './input/pointer';
import { createEarliestTimer, createRepeatGate } from './timers';
import { createBoardStore, useStoreSelector } from './store';
import { createMotion } from './motion';
import {
  boardErrorMessage,
  createTeacherBoard,
  updateTeacherBoardShare,
  deleteTeacherBoard,
  cachedCollectionPages,
  forgetBoardPage,
  listStudentCollections,
  listTeacherCollections,
  rememberBoardPage,
  uploadStudentBoardImage,
  uploadTeacherBoardImage,
  deleteTeacherBoardImage,
} from './api';
import { elementStates, graphStructure, readGeoGebraBase64, readGeoGebraView, readGeoGebraXml, readMenuValue, sameGeoGebraView, stripCamera } from './geogebraApi';
import { theoryAppKind } from '../../shared/geogebra/setup';
import { connectBoard, setRemoteTitle } from './live';
import { getCurrentUser } from '../../shared/lib/session';
import { setPenActive } from './penLock';
import { applyOp, diffOps, keepLongerStrokes, reorder } from './ops';
import { applyHistory, createdOnly, historyEntry } from './history';
import {
  boundsOf,
  clamp,
} from './geometry';
import { cloneObjects, parseObjects, serializeObjects } from './clipboard';
import {
  PEN_COLORS,
  SELECTION_COLOR,
  SHAPE_FILLS,
  STICKY_COLORS,
  createObject,
  TASK_FONT,
  uid,
} from './model';
import { boardImageSrc, imageFiles, unusedImageIds } from './images';
import {
  bindFromHit,
  dropBindsTo,
  extendStraight,
  polylineFrame,
  joinArrows,
  labelPlace,
  labelVertices,
  nearestPoint,
  nearestVertex,
  plantPoint,
  releaseMissingBinds,
  separateShape,
  setArrowSide,
  setVertexName,
  settleSnap,
  snapFigurePoint,
} from './shapes';
import { SURFACE_MARK, isHiddenBoardObject, isSurfaceMeta, readSurface } from './meta';
import { deleteBoard } from './storage';
import { taskOptions } from './taskBankApi';
import { answersMatch } from './studentsApi';
import { clearPracticePatch, isPracticeKey, practiceKey } from './practiceAnswers';
import { LASER_COLOR, LASER_FADE_MS, LASER_WIDTH, MAX_OBJECTS, SEND_MS } from './constants';
import BoardSidePanes from './ui/BoardSidePanes';
import { renderDraft, renderPenScreen } from './paint/draft';
import { paintGuides as renderGuides } from './paint/guides';
import { paintInvZoom } from './invZoom';
import { ink } from './paint/ink';
import { playLaser } from './paint/laser';
import IconButton from './ui/IconButton';
import LinkStatus from './ui/LinkStatus';
import PeerList from './ui/PeerList';
import SelectionBar from './ui/SelectionBar';
import ShareButton from './ui/ShareButton';
import StyleTray from './ui/StyleTray';
import SurfacePanel from './ui/SurfacePanel';
import { peerColor, peerName } from './ui/peers';
import { followMoved } from './tools/gestures';


function selfName() {
  const user = getCurrentUser();
  const full = [user?.first_name, user?.last_name].filter(Boolean).join(' ');
  return full || user?.username || '';
}

function hasNoCanvasObjects(objects) {
  return !objects.some((obj) => !isHiddenBoardObject(obj));
}

function isMeasured(obj) {
  return obj?.type === 'task'
    || (obj?.type === 'text' && (obj.props?.format === 'theory' || obj.props?.format === 'markdown'));
}


const EMPTY_STUDENTS = [];

const TOOLS = [
  { id: 'select', label: 'Выбор', hint: 'V', icon: MousePointer2 },
  { id: 'hand', label: 'Рука', hint: 'H', icon: Hand },
  { id: 'sticky', label: 'Стикер', hint: 'N', icon: StickyNote },
  { id: 'text', label: 'Текст', hint: 'T', icon: Type },
  { id: 'shape', label: 'Фигура', hint: 'R', icon: Square },
  { id: 'arrow', label: 'Отрезок', hint: 'L', icon: Minus },
  { id: 'point', label: 'Точка', hint: '.', icon: Circle },
  { id: 'pen', label: 'Кисть', hint: 'P', icon: Pencil },
  { id: 'laser', label: 'Указка', hint: 'U', icon: Pointer },
  { id: 'eraser', label: 'Ластик', hint: 'E', icon: Eraser },
  { id: 'image', label: 'Изображение', hint: 'I', icon: Image },
  { id: 'geogebra', label: 'GeoGebra', hint: 'G', icon: Pi },
];

const INITIAL_STYLE = {
  sticky: STICKY_COLORS[0].bg,
  pen: PEN_COLORS[0],
  penWidth: 2,
  laserColor: LASER_COLOR,
  laserWidth: LASER_WIDTH,
  shape: 'cube',
  fill: SHAPE_FILLS[0],
  arrow: PEN_COLORS[0],
  textSize: 22,
  textColor: '#18181b',
  appName: 'geometry',
};

const TOOL_CODES = {
  KeyV: 'select',
  KeyH: 'hand',
  KeyN: 'sticky',
  KeyT: 'text',
  KeyR: 'shape',
  KeyO: 'shape',
  KeyL: 'arrow',
  KeyP: 'pen',
  KeyU: 'laser',
  KeyE: 'eraser',
  KeyI: 'image',
  KeyG: 'geogebra',
};

const DRAG_HIDES_BAR = new Set(['move', 'resize', 'arrow-end', 'depth', 'shape-knob', 'poly-point', 'apex', 'base-point', 'marquee', 'pinch', 'zoom']);
const GEO_XML_MS = 200;
const GEO_XML_MOVING_MS = 1000;
const GEO_SAVE_MS = 4000;
const TASK_CARD_W = 560;
const TASK_CARD_GAP = 32;

function boardTitle(value) {
  return (value || '').trim() || 'Доска';
}

async function imageSize(file) {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(file);
    const size = { w: bitmap.width, h: bitmap.height };
    bitmap.close?.();
    return size;
  } catch {
    return null;
  }
}

function freshPageTitle(pages) {
  const taken = new Set(pages.map((page) => boardTitle(page.title)));
  const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'numeric' }).format(new Date());
  if (!taken.has(date)) return date;
  let index = 2;
  while (taken.has(`${date} (${index})`)) index += 1;
  return `${date} (${index})`;
}

function isTypingTarget(target) {
  return target instanceof Element && Boolean(target.closest('input, textarea, [contenteditable="true"], [data-geo-live]'));
}

export default function BoardEditor({
  initialBoard,
  readOnly = false,
  audience = 'student',
  backTo = '/student/board',
  backLabel = 'Доски',
  shareToken = null,
}) {
  const navigate = useNavigate();

  const viewportRef = useRef(null);
  const worldRef = useRef(null);
  const gridRef = useRef(null);
  const draftHostRef = useRef(null);
  const penHostRef = useRef(null);
  const laserHostRef = useRef(null);
  const ownLaserRef = useRef({ at: 0, key: '' });
  const guideHostRef = useRef(null);
  const groupBoxRef = useRef(null);
  const barRef = useRef(null);
  const barSizeRef = useRef({ w: 0, h: 0 });
  const zoomLabelRef = useRef(null);
  const hintRef = useRef(null);
  const [store] = useState(() => createBoardStore(initialBoard.objects || []));
  const [motion] = useState(() => createMotion());
  const titleRef = useRef(boardTitle(initialBoard.title));
  const boardIdRef = useRef(initialBoard.id);
  const sentRef = useRef(initialBoard.objects || []);
  const sentTitleRef = useRef(boardTitle(initialBoard.title));
  const socketRef = useRef(null);
  const geoCamInRef = useRef(new Map());
  const geoInputInRef = useRef(new Map());
  const geoMoveInRef = useRef(new Map());
  const geoCamLastRef = useRef(new Map());
  const geoSeqRef = useRef(new Map());
  const geoCamFromRef = useRef(new Map());
  const sendTimerRef = useRef(0);
  const cursorNodesRef = useRef(new Map());
  const peerCursorsRef = useRef(new Map());
  const cursorsOnRef = useRef(true);
  const gestureIdsRef = useRef(new Set());
  const clientIdRef = useRef(null);
  const [opErrorGate] = useState(() => createRepeatGate(4000));
  const apiMap = useRef(new Map());
  const pastRef = useRef([]);
  const futureRef = useRef([]);
  const dragRef = useRef(null);
  const chainRef = useRef(null);
  const draftRef = useRef(null);
  const linkHoldRef = useRef(null);
  const dragCleanupRef = useRef(null);
  const touchesRef = useRef(new Map());
  const pointerClientRef = useRef(null);
  const labelArmRef = useRef(null);
  const editOriginRef = useRef(null);
  const editingIdRef = useRef(null);
  const selectedIdsRef = useRef([]);
  const toolRef = useRef('select');
  const styleRef = useRef(INITIAL_STYLE);
  const actionsRef = useRef({});
  const liveRef = useRef({});
  const mountedRef = useRef(true);
  const spaceRef = useRef(false);
  const ctrlRef = useRef(false);
  const geoTimerRef = useRef(null);
  const [geoXmlTimer] = useState(createEarliestTimer);
  const geoLayoutTimerRef = useRef(0);
  const pendingTaskHeightsRef = useRef(new Map());
  const taskMeasureRafRef = useRef(0);
  const stackRef = useRef(null);
  const geoDirtyRef = useRef(new Set());
  const readOnlyRef = useRef(readOnly);
  const audienceRef = useRef(audience);
  const fileRef = useRef(null);
  const imagePointRef = useRef(null);
  const noticeTimerRef = useRef(0);

  const [title, setTitle] = useState(boardTitle(initialBoard.title));
  const [tool, setTool] = useState('select');
  const [selectedIds, setSelectedIds] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [link, setLink] = useState({ state: 'connecting', pending: 0 });
  const [peers, setPeers] = useState([]);
  const peersRef = useRef([]);
  const [selfId, setSelfId] = useState(null);
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });
  const [style, setStyle] = useState(INITIAL_STYLE);
  const [notice, setNotice] = useState('');
  const [pagesOpen, setPagesOpen] = useState(false);
  const [surfaceOpen, setSurfaceOpen] = useState(false);
  const [sidePane, setSidePane] = useState(null);
  const [keptPanes, setKeptPanes] = useState({ theory: false, tasks: false, students: false });
  const [sideStudents] = useState(() => initialBoard.studentIds || EMPTY_STUDENTS);
  const [cursorsOn, setCursorsOn] = useState(true);
  const [shareAccess, setShareAccess] = useState(initialBoard.shareAccess || 'off');
  const [shareTokenState, setShareTokenState] = useState(initialBoard.shareToken || null);
  const [shareOpen, setShareOpen] = useState(false);
  const theoryOpen = sidePane !== null;
  const [surface, setSurface] = useState(() => readSurface(initialBoard.objects));
  const surfaceRef = useRef(surface);
  const isDragging = useCallback(() => Boolean(dragRef.current), []);
  const paintCameraOverlays = useCallback(() => {
    liveRef.current.paintSelectionUi?.();
    liveRef.current.paintPeerCursors?.();
  }, []);
  const cam = useBoardCamera({
    boardId: initialBoard.id,
    viewportRef,
    worldRef,
    gridRef,
    zoomLabelRef,
    surfaceRef,
    isDragging,
    onPaint: paintCameraOverlays,
  });
  const { camera, viewSize, cameraRef } = cam;
  const [series, setSeries] = useState(() => cachedCollectionPages(audience, initialBoard) || []);
  const [editingPageId, setEditingPageId] = useState(null);
  const [editingPageTitle, setEditingPageTitle] = useState('');
  const pageClickRef = useRef(0);
  const boardMetaRef = useRef({
    id: initialBoard.id,
    title: boardTitle(initialBoard.title),
    groupId: initialBoard.groupId ?? null,
    studentIds: initialBoard.studentIds || [],
    seriesId: initialBoard.seriesId || null,
    pageNumber: initialBoard.pageNumber ?? null,
    collectionTitle: initialBoard.collectionTitle ?? null,
    createdAt: initialBoard.createdAt || '',
  });

  const canvasEmpty = useStoreSelector(store, hasNoCanvasObjects);
  const canUndo = historyCounts.undo > 0;
  const canRedo = historyCounts.redo > 0;

  function notify(text) {
    if (!mountedRef.current) return;
    window.clearTimeout(noticeTimerRef.current);
    setNotice(text);
    if (text) noticeTimerRef.current = window.setTimeout(() => setNotice(''), 6000);
  }

  function noteHistory() {
    setHistoryCounts({ undo: pastRef.current.length, redo: futureRef.current.length });
  }

  function pushHistory(before, after = store.get()) {
    const entry = historyEntry(before, after);
    if (!entry) return;
    pastRef.current.push(entry);
    if (pastRef.current.length > 80) pastRef.current.shift();
    futureRef.current = [];
    noteHistory();
  }

  function applySurface(next) {
    surfaceRef.current = next;
    setSurface(next);
    cam.paintSurface(cameraRef.current);
    if (readOnlyRef.current) return;
    const props = { system: SURFACE_MARK, text: '', color: next.color, grid: next.grid };
    const existing = store.get().find(isSurfaceMeta);
    if (!existing) {
      commit([...store.get(), createObject('text', { x: -10000, y: -10000, w: 1, h: 1, props })]);
      return;
    }
    commit(store.get().map((obj) => (obj.id === existing.id ? { ...obj, props } : obj)));
  }

  function commit(next) {
    pushHistory(store.get(), next);
    store.set(next);
    scheduleSend();
  }

  function send(op) {
    if (readOnlyRef.current) return;
    socketRef.current?.send(op);
  }

  function flushOps() {
    window.clearTimeout(sendTimerRef.current);
    sendTimerRef.current = 0;
    if (readOnlyRef.current) {
      sentRef.current = store.get();
      return;
    }
    const before = sentRef.current;
    const after = store.get();
    if (before !== after) {
      sentRef.current = after;
      diffOps(before, after).forEach(send);
    }
    const nextTitle = boardTitle(titleRef.current);
    if (nextTitle !== sentTitleRef.current) {
      sentTitleRef.current = nextTitle;
      send({ type: 'title', title: nextTitle });
    }
  }

  function scheduleSend() {
    if (sendTimerRef.current) return;
    sendTimerRef.current = window.setTimeout(() => liveRef.current.flushOps(), SEND_MS);
  }

  function movePeerToStroke(clientId, id) {
    const obj = store.get().find((item) => item.id === id);
    const points = obj?.type === 'draw' ? obj.props?.points : null;
    if (!clientId || !points?.length) return;
    const last = points[points.length - 1];
    peerCursorsRef.current.set(clientId, { x: obj.x + last.x, y: obj.y + last.y });
    paintPeerCursors();
  }

  function applyIncoming(op) {
    const before = store.get();
    sentRef.current = applyOp(sentRef.current, op);
    const next = applyOp(before, op);
    if (next === before) return;
    const id = op.type === 'patch' ? op.id : op.type === 'upsert' ? op.object?.id : null;
    const prev = id ? store.getById(id) : null;
    store.set(next);
    // Чужой сдвиг и размер доезжают плавно; свой жест над тем же объектом важнее.
    if (prev && !gestureIdsRef.current.has(id)) motion.note(prev, store.getById(id));
      pruneSelection();
    // Чертёж взял другой участник (гонка нажатий) — уступаем ему, не трогая его замок.
    const editing = editingIdRef.current && store.getById(editingIdRef.current);
    const holder = editing?.type === 'geogebra' ? geoEditor(editing) : null;
    if (holder) {
      editingIdRef.current = null;
      setEditingId(null);
      notify(`Чертёж взял ${holder.name || 'другой участник'}`);
    }
  }

  function onSnapshot(message, readPending) {
    flushOps();
    const pendingOps = readPending();
    let next = keepLongerStrokes(store.get(), Array.isArray(message.board?.objects) ? message.board.objects : []);
    pendingOps.forEach((op) => {
      next = applyOp(next, op);
    });
    const remoteBoard = message.board || {};
    boardMetaRef.current = {
      ...boardMetaRef.current,
      groupId: remoteBoard.groupId ?? boardMetaRef.current.groupId,
      studentIds: remoteBoard.studentIds || boardMetaRef.current.studentIds,
      seriesId: remoteBoard.seriesId || boardMetaRef.current.seriesId,
      pageNumber: remoteBoard.pageNumber ?? boardMetaRef.current.pageNumber,
      collectionTitle: remoteBoard.collectionTitle ?? boardMetaRef.current.collectionTitle,
    };
    const remoteTitle = boardTitle(remoteBoard.title);
    const pendingTitle = [...pendingOps].reverse().find((op) => op.type === 'title');
    sentRef.current = next;
    store.set(next);
    sentTitleRef.current = pendingTitle ? pendingTitle.title : remoteTitle;
    titleRef.current = sentTitleRef.current;
    clientIdRef.current = message.clientId || null;
    setSelfId(clientIdRef.current);
    if (typeof message.cursors === 'boolean') {
      cursorsOnRef.current = message.cursors;
      setCursorsOn(message.cursors);
    }
    if (Array.isArray(message.geocams)) {
      message.geocams.forEach((cam) => {
        if (cam?.id) geoCamLastRef.current.set(cam.id, cam);
      });
    }
    const roster = (message.peers || []).filter((peer) => peer.clientId !== message.clientId);
    peerCursorsRef.current = new Map([...peerCursorsRef.current].filter(([id]) => roster.some((peer) => peer.clientId === id)));
    if (!mountedRef.current) return;
    setTitle(titleRef.current);
    setPeers(roster);
    peersRef.current = roster;
    pruneSelection();
    // После переподключения у нас новый clientId: замок на свой чертёж переписываем.
    const editing = editingIdRef.current && store.getById(editingIdRef.current);
    if (editing?.type === 'geogebra' && editing.props?.editor?.clientId !== clientIdRef.current) {
      if (geoEditor(editing)) {
        editingIdRef.current = null;
        setEditingId(null);
      } else if (!readOnlyRef.current) setGeoLock(editing.id, true);
    }
  }

  function laserKey(points) {
    const list = Array.isArray(points) ? points : [];
    const n = list.length;
    if (!n) return '';
    const a = list[0];
    const b = list[n - 1];
    return `${n}:${a?.x}:${a?.y}:${b?.x}:${b?.y}`;
  }

  function showLaser(message) {
    if (message?.clientId && message.clientId === clientIdRef.current) return;
    const key = laserKey(message?.points);
    const own = ownLaserRef.current;
    if (!message?.local && key && key === own.key && performance.now() - own.at < 4000) return;
    playLaser(laserHostRef.current, message);
  }

  function onAckObject(obj) {
    if (!obj?.id) return;
    applyIncoming({ type: 'upsert', object: obj });
  }

  function onOpError(detail) {
    const text = typeof detail === 'string' && detail ? detail : 'Сервер не принял изменение';
    if (opErrorGate(text)) notify(text);
  }

  function onClosed(code) {
    if (code === 4404) {
      deleteBoard(boardIdRef.current).catch(() => {});
      if (mountedRef.current) navigate(backTo, { replace: true });
      return;
    }
    if (!mountedRef.current) return;
    setLink({ state: 'denied', pending: 0 });
    notify(code === 4401 ? 'Сессия истекла. Войдите заново, чтобы продолжить.' : 'Нет доступа к этой доске.');
  }

  function paintPeerCursors() {
    if (!cursorsOnRef.current) {
      cursorNodesRef.current.forEach((node) => { node.style.display = 'none'; });
      return;
    }
    const cam = cameraRef.current;
    cursorNodesRef.current.forEach((node, clientId) => {
      const point = peerCursorsRef.current.get(clientId);
      if (!point) {
        node.style.display = 'none';
        return;
      }
      node.style.display = '';
      node.style.transform = `translate(${Math.round(cam.x + point.x * cam.zoom)}px, ${Math.round(cam.y + point.y * cam.zoom)}px)`;
    });
  }

  function cursorAllowed() {
    if (!socketRef.current || !viewportRef.current || !cursorsOnRef.current) return false;
    return store.getById(editingIdRef.current)?.type !== 'geogebra';
  }

  function broadcastCursor(clientX, clientY) {
    const world = cam.clientToWorld(clientX, clientY);
    if (world) socketRef.current?.cursor(Math.round(world.x), Math.round(world.y));
  }

  // Готовый штрих уходит в сеть одним upsert и сразу ложится в документ и историю.
  function addStroke(stroke) {
    flushOps();
    const upsert = { type: 'upsert', object: stroke };
    send(upsert);
    const next = applyOp(store.get(), upsert);
    sentRef.current = applyOp(sentRef.current, upsert);
    pushHistory(store.get(), next);
    flushSync(() => store.set(next));
  }

  function sendLaser(points, color, width, ms) {
    ownLaserRef.current = { at: performance.now(), key: laserKey(points) };
    socketRef.current?.laser(points, color, width, ms);
    showLaser({ points, color, width, ms, fadeMs: LASER_FADE_MS, local: true });
  }

  function canvasList() {
    return store.get().filter((obj) => !isHiddenBoardObject(obj));
  }

  function addObjects(list) {
    if (!list.length) return false;
    if (store.get().length + list.length > MAX_OBJECTS) {
      notify(`На доске может быть не больше ${MAX_OBJECTS} объектов`);
      return false;
    }
    commit([...store.get(), ...list]);
    return true;
  }

  function placeTheoryBlock(payload) {
    const point = cam.centerWorld();
    if (!point) return;
    if (payload?.kind === 'geogebra') {
      const height = Math.max(220, parseInt(payload.height, 10) || 400);
      const obj = createObject('geogebra', {
        x: point.x - 220,
        y: point.y - height / 2,
        w: 440,
        h: height + 160,
        props: {
          appName: theoryAppKind(payload.setup),
          theory: true,
          setup: payload.setup || '',
          ...(payload.materialId ? { materialId: payload.materialId } : {}),
          controls: payload.controls || [],
          texts: payload.texts || [],
          height: String(height),
        },
      });
      if (addObjects([obj])) selectIds([obj.id]);
      return;
    }
    if (payload?.kind === 'theory' && payload.block) {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      const origin = cam.clientToWorld(rect.left + 16, rect.top + 96);
      const obj = createObject('text', {
        x: origin.x,
        y: origin.y,
        w: 768,
        h: 320,
        props: { format: 'theory', theoryBlock: payload.block, text: '' },
      });
      if (addObjects([obj])) selectIds([obj.id]);
      return;
    }
    const text = String(payload?.text || '').trim();
    if (!text) return;
    const obj = createObject('text', {
      x: point.x - 180,
      y: point.y - 80,
      w: 360,
      h: 220,
      props: { text, format: 'markdown' },
    });
    if (addObjects([obj])) selectIds([obj.id]);
  }

  function estimateTaskHeight(props) {
    const text = `${props.content}\n${props.options.join('\n')}`;
    const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 42)), 0);
    const images = (text.match(/!\[[^\]]*\]\([^)]+\)/g) || []).length;
    const answers = props.options.length || props.openAnswer ? 40 + props.options.length * 24 : 0;
    return 90 + lines * 30 + images * 430 + answers + (props.openAnswer ? 52 : 0);
  }

  function placeTasks(items, source) {
    if (!Array.isArray(items) || !items.length) return;
    const point = cam.centerWorld();
    let y = point.y - 160;
    const list = items.map(({ task, number }) => {
      const teacherOnly = {};
      if (task.answer != null && String(task.answer).trim()) teacherOnly.answer = String(task.answer);
      if (task.solution && String(task.solution).trim()) teacherOnly.solution = String(task.solution);
      if (Array.isArray(task.studentAnswers) && task.studentAnswers.length) {
        teacherOnly.studentAnswers = task.studentAnswers.map(({ name, answer, correct }) => ({
          name: String(name || ''),
          answer: String(answer ?? ''),
          ...(correct === 'right' || correct === 'wrong' || correct === 'empty' ? { correct } : {}),
        }));
      }
      const props = {
        taskId: task.id,
        number,
        source: source?.title || '',
        content: task.content || task.statement || '',
        options: task.is_open_answer ? [] : taskOptions(task),
        openAnswer: Boolean(task.is_open_answer),
        ...(Array.isArray(task.imageIds) && task.imageIds.length ? { imageIds: task.imageIds } : {}),
        ...(Object.keys(teacherOnly).length ? { teacherOnly } : {}),
      };
      const h = estimateTaskHeight(props);
      const obj = createObject('task', { x: point.x - TASK_CARD_W / 2, y, w: TASK_CARD_W, h, props });
      y += h + TASK_CARD_GAP;
      return obj;
    });
    if (!addObjects(list)) return;
    const ids = list.map((obj) => obj.id);
    selectIds(ids);
    const stack = { ids };
    stackRef.current = stack;
    window.setTimeout(() => {
      if (stackRef.current === stack) stackRef.current = null;
    }, 4000);
  }

  function showTaskSolution(id, show) {
    const obj = store.getById(id);
    const text = String(obj?.props?.teacherOnly?.solution || '').trim();
    patchTask(id, {
      showSolution: Boolean(show),
      revealedSolution: show ? text : '',
    });
  }

  function patchTask(id, propsPatch) {
    const next = store.get().map((obj) => (
      obj.id === id && obj.type === 'task' ? { ...obj, props: { ...obj.props, ...propsPatch } } : obj
    ));
    store.set(next);
    if (readOnlyRef.current) {
      sentRef.current = next;
      socketRef.current?.send({ type: 'patch', id, set: { props: propsPatch } });
      return;
    }
    scheduleSend();
  }

  function publishPractice(id, answer, checked) {
    const obj = store.getById(id);
    const who = clientIdRef.current;
    const text = String(answer ?? '').trim();
    if (!obj || obj.type !== 'task' || !who) return;
    const key = practiceKey(who);
    if (!text) {
      if (obj.props?.[key]) patchTask(id, { [key]: null });
      return;
    }
    const correct = obj.props.teacherOnly?.answer;
    const known = correct != null && String(correct).trim();
    const options = Array.isArray(obj.props.options) ? obj.props.options : [];
    const verdict = known ? (answersMatch(text, correct, options) ? 'right' : 'wrong') : '';
    const prev = obj.props?.[key];
    const same = prev
      && prev.answer === text
      && (prev.verdict || '') === verdict
      && Boolean(prev.checked) === Boolean(checked);
    if (same) return verdict || 'pending';
    const name = selfName() || (audienceRef.current === 'teacher' ? 'Учитель' : 'Ученик');
    patchTask(id, {
      [key]: {
        who,
        name,
        answer: text,
        ...(verdict ? { verdict } : {}),
        at: Date.now(),
        ...(checked ? { checked: true } : {}),
      },
    });
    return verdict || 'pending';
  }

  function submitPractice(id, answer) {
    return publishPractice(id, answer, true);
  }

  function draftPractice(id, answer) {
    publishPractice(id, answer, false);
  }

  function gradePractice(id) {
    if (audienceRef.current !== 'teacher') return;
    const obj = store.getById(id);
    const correct = obj?.props?.teacherOnly?.answer;
    if (!obj || correct == null || !String(correct).trim()) return;
    const options = Array.isArray(obj.props.options) ? obj.props.options : [];
    const patch = {};
    const grade = (item) => (
      item?.verdict === 'right' || item?.verdict === 'wrong'
        ? item
        : { ...item, verdict: answersMatch(item.answer, correct, options) ? 'right' : 'wrong' }
    );
    Object.keys(obj.props || {}).forEach((key) => {
      if (!isPracticeKey(key)) return;
      const item = obj.props[key];
      if (!item?.answer || item.verdict === 'right' || item.verdict === 'wrong') return;
      patch[key] = grade(item);
    });
    const list = Array.isArray(obj.props.practiceAnswers) ? obj.props.practiceAnswers : [];
    if (list.some((item) => item?.answer && item.verdict !== 'right' && item.verdict !== 'wrong')) {
      patch.practiceAnswers = list.map((item) => (item?.answer ? grade(item) : item));
    }
    if (Object.keys(patch).length) patchTask(id, patch);
  }

  function resetPractice(id) {
    if (audienceRef.current !== 'teacher') return;
    const obj = store.getById(id);
    if (!obj) return;
    patchTask(id, clearPracticePatch(obj.props));
  }

  // Высоту карточки задания, блока теории и markdown знает только DOM (формулы,
  // картинки), поэтому её меряет сам блок, а в модель пишет учитель — один писатель
  // на всех. Свежий столбик заданий заодно перекладывается без зазоров.
  function measureObject(id, height) {
    if (audienceRef.current !== 'teacher' || readOnlyRef.current || dragRef.current) return;
    const h = Math.max(80, Math.round(height));
    const obj = store.get().find((item) => item.id === id);
    if (!obj || !isMeasured(obj) || Math.abs(obj.h - h) <= 2) return;
    pendingTaskHeightsRef.current.set(id, h);
    if (taskMeasureRafRef.current) return;
    taskMeasureRafRef.current = requestAnimationFrame(() => {
      taskMeasureRafRef.current = 0;
      liveRef.current.restackTasks?.();
    });
  }

  function restackTasks() {
    if (!mountedRef.current) return;
    const heights = pendingTaskHeightsRef.current;
    pendingTaskHeightsRef.current = new Map();
    const updates = new Map();
    heights.forEach((h, id) => updates.set(id, { h }));
    const stack = stackRef.current;
    if (stack) {
      const placed = stack.ids.map((id) => store.get().find((obj) => obj.id === id)).filter(Boolean);
      if (placed.length && placed.every((obj) => obj.x === placed[0].x)) {
        let y = placed[0].y;
        placed.forEach((obj) => {
          const h = updates.get(obj.id)?.h ?? obj.h;
          if (Math.abs(obj.y - y) > 1) updates.set(obj.id, { ...updates.get(obj.id), y });
          y += h + TASK_CARD_GAP;
        });
      }
    }
    if (!updates.size) return;
    live(store.get().map((obj) => (updates.has(obj.id) ? { ...obj, ...updates.get(obj.id) } : obj)));
  }

  function boardPath(id) {
    return audienceRef.current === 'teacher' ? `/teacher/board/${id}` : `/student/board/${id}`;
  }

  function switchPage(id) {
    if (!id || id === boardMetaRef.current.id) return;
    navigate(boardPath(id));
  }

  async function addPage() {
    if (audienceRef.current !== 'teacher') return;
    const meta = boardMetaRef.current;
    const title = freshPageTitle(series.length ? series : [meta]);
    const body = { title, seriesId: meta.seriesId || meta.id };
    try {
      const created = await createTeacherBoard(body);
      rememberBoardPage('teacher', created);
      navigate(boardPath(created.id));
    } catch (error) {
      notify(boardErrorMessage(error, 'Не удалось создать страницу'));
    }
  }

  function beginPageRename(page) {
    if (readOnlyRef.current) return;
    setEditingPageId(page.id);
    setEditingPageTitle(page.id === boardMetaRef.current.id ? titleRef.current : (page.title || ''));
  }

  async function commitPageTitle(id) {
    const next = boardTitle(editingPageTitle);
    setEditingPageId(null);
    if (!next) return;
    if (id === boardMetaRef.current.id) {
      titleRef.current = next;
      setTitle(next);
      setSeries((prev) => prev.map((item) => (item.id === id ? { ...item, title: next } : item)));
      return;
    }
    try {
      await setRemoteTitle({ audience: audienceRef.current, boardId: id, title: next });
      setSeries((prev) => prev.map((item) => (item.id === id ? { ...item, title: next } : item)));
    } catch (error) {
      notify(error?.message || 'Не удалось переименовать страницу');
    }
  }

  async function removePage(id) {
    if (audienceRef.current !== 'teacher') return;
    try {
      await deleteTeacherBoard(id);
      forgetBoardPage(audienceRef.current, id);
      const rest = series.filter((item) => item.id !== id);
      setSeries(rest);
      if (id !== boardMetaRef.current.id) return;
      if (rest.length) navigate(boardPath(rest[0].id));
      else navigate(backTo);
    } catch (error) {
      notify(boardErrorMessage(error, 'Не удалось удалить страницу'));
    }
  }

  function selectIds(ids) {
    selectedIdsRef.current = ids;
    setSelectedIds(ids);
  }

  function pruneSelection() {
    const alive = new Set(store.get().map((obj) => obj.id));
    const ids = selectedIdsRef.current.filter((id) => alive.has(id));
    if (ids.length !== selectedIdsRef.current.length) selectIds(ids);
    if (editingIdRef.current && !alive.has(editingIdRef.current)) {
      editingIdRef.current = null;
      editOriginRef.current = null;
      setEditingId(null);
    }
  }

  function canSelect(obj) {
    return audienceRef.current === 'teacher' || !obj.props?.locked;
  }

  function canEdit(obj) {
    return !readOnlyRef.current && !obj.props?.locked;
  }

  function selectedList() {
    const set = new Set(selectedIdsRef.current);
    return store.get().filter((obj) => set.has(obj.id));
  }

  function paintSelectionUi(measure = false) {
    const list = selectedList();
    const bounds = boundsOf(list);
    const view = cameraRef.current;
    const group = groupBoxRef.current;
    const groupOn = Boolean(list.length > 1 && bounds && group);
    if (group) {
      if (groupOn) {
        const left = `${bounds.x}px`;
        const top = `${bounds.y}px`;
        const width = `${bounds.w}px`;
        const height = `${bounds.h}px`;
        if (group.style.display !== 'block') group.style.display = 'block';
        if (group.style.left !== left) group.style.left = left;
        if (group.style.top !== top) group.style.top = top;
        if (group.style.width !== width) group.style.width = width;
        if (group.style.height !== height) group.style.height = height;
        if (!group.style.outline) {
          group.style.outline = `calc(1.5px * var(--inv-zoom, 1)) solid ${SELECTION_COLOR}`;
        }
      } else if (group.style.display !== 'none') {
        group.style.display = 'none';
      }
    }
    paintInvZoom(view.zoom, selectedIdsRef.current, groupOn ? group : null);
    const bar = barRef.current;
    if (!bar) return;
    const drag = dragRef.current;
    const hidden = !bounds || (drag && DRAG_HIDES_BAR.has(drag.kind) && drag.dirty !== false);
    if (hidden || !bar.firstElementChild) {
      bar.style.visibility = 'hidden';
      return;
    }
    const box = cam.viewportRect();
    const width = box?.width || 0;
    const height = box?.height || 0;
    if (measure || barSizeRef.current.w <= 0) {
      const w = bar.offsetWidth;
      const h = bar.offsetHeight;
      if (w > 0 && h > 0) barSizeRef.current = { w, h };
    }
    const barW = barSizeRef.current.w;
    const barH = barSizeRef.current.h;
    if (barW <= 0 || barH <= 0) return;
    let left = view.x + (bounds.x + bounds.w / 2) * view.zoom - barW / 2;
    let top = view.y + bounds.y * view.zoom - barH - 16;
    if (top < 60) top = view.y + (bounds.y + bounds.h) * view.zoom + 16;
    const phone = width < 720;
    const topLimit = phone ? 72 : 60;
    const bottomLimit = phone ? 76 : 8;
    left = clamp(left, 8, Math.max(8, width - barW - 8));
    top = clamp(top, topLimit, Math.max(topLimit, height - barH - bottomLimit));
    bar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    bar.style.visibility = 'visible';
  }

  function live(next) {
    store.set(next);
    scheduleSend();
  }

  // Жест пишет модель на каждое движение указателя, а перерисовывает только
  // затронутые объекты и не чаще кадра.
  function gesture(next, changed) {
    const list = changed.filter(Boolean);
    list.forEach((obj) => {
      gestureIdsRef.current.add(obj.id);
      motion.cancel(obj.id);
    });
    store.set(next, { changed: list, defer: true });
    paintSelectionUi();
    scheduleSend();
  }

  function eraseTo(next) {
    store.set(next, { defer: true });
    scheduleSend();
  }

  function releaseGesture() {
    gestureIdsRef.current.clear();
  }

  function publishGesture() {
    store.flush();
    cam.publish();
  }

  function paintCursor() {
    const el = viewportRef.current;
    if (!el) return;
    const current = toolRef.current;
    const kind = dragRef.current?.kind;
    el.style.cursor = kind === 'pan' || kind === 'pinch'
      ? 'grabbing'
      : kind === 'zoom'
        ? 'ns-resize'
      : (spaceRef.current || current === 'hand')
        ? 'grab'
        : (current === 'pen' || current === 'laser' || current === 'eraser' || current === 'shape' || current === 'arrow' || current === 'sticky')
          ? 'crosshair'
          : current === 'text'
            ? 'text'
            : 'default';
  }

  function paintGuides(guides) {
    renderGuides(guideHostRef.current, guides, cameraRef.current.zoom);
  }

  function flushHeldLink() {
    const held = linkHoldRef.current;
    if (!held) return;
    linkHoldRef.current = null;
    setLink((prev) => (prev.state === 'denied' ? prev : held));
  }

  function paintDraft(draft) {
    draftRef.current = draft;
    const camState = cameraRef.current;
    if (draft?.kind === 'pen') {
      renderPenScreen(penHostRef.current, draft, camState);
      if (draftHostRef.current?.childElementCount) renderDraft(draftHostRef.current, null, camState.zoom);
      return;
    }
    if (penHostRef.current?.childElementCount) renderPenScreen(penHostRef.current, null, camState);
    renderDraft(draftHostRef.current, draft, camState.zoom);
  }

  function pasteTarget() {
    const client = pointerClientRef.current;
    return client ? cam.clientToWorld(client.x, client.y) : cam.centerWorld();
  }

  function fitAll() {
    cam.fit(boundsOf(canvasList()), 2);
  }

  function changedGeoBase64(obj, base64) {
    const stored = obj.props.ggbBase64 || '';
    return Boolean(base64) && base64 !== stored;
  }

  async function collectGeoBase64() {
    const updates = new Map();
    const ids = [...geoDirtyRef.current];
    for (const id of ids) {
      geoDirtyRef.current.delete(id);
      const obj = store.get().find((item) => item.id === id);
      const api = apiMap.current.get(id);
      if (!obj || obj.type !== 'geogebra' || !api) continue;
      const base64 = await readGeoGebraBase64(api);
      if (changedGeoBase64(obj, base64)) updates.set(id, base64);
    }
    return updates;
  }

  async function saveGeoChanges() {
    const updates = await collectGeoBase64();
    if (!updates.size || !mountedRef.current) return;
    const next = store.get().map((obj) => (
      updates.has(obj.id) ? { ...obj, props: { ...obj.props, ggbBase64: updates.get(obj.id) } } : obj
    ));
    live(next);
  }

  function sameElementStates(prevXml, nextXml) {
    const prev = elementStates(prevXml);
    const next = elementStates(nextXml);
    if (prev.size !== next.size) return false;
    for (const [label, state] of next) {
      if (prev.get(label) !== state) return false;
    }
    return true;
  }

  function sameGeoView(prev, next) {
    return sameGeoGebraView(prev, next);
  }

  async function saveGeoXml() {
    const ids = new Set(geoDirtyRef.current);
    if (editingIdRef.current) ids.add(editingIdRef.current);
    const pending = [];
    ids.forEach((id) => {
      const obj = store.get().find((item) => item.id === id);
      const api = apiMap.current.get(id);
      if (!obj || obj.type !== 'geogebra' || !api) return;
      const xml = readGeoGebraXml(api);
      const prevXml = obj.props.ggbXml || '';
      const nextXml = xml || prevXml;
      const is3d = obj.props.appName === '3d';
      if (is3d && stripCamera(nextXml) === stripCamera(prevXml)) return;
      const view = is3d ? null : readGeoGebraView(api);
      const prevView = obj.props.ggbView || null;
      if (is3d && graphStructure(nextXml) === graphStructure(prevXml) && sameElementStates(prevXml, nextXml)) return;
      const viewChanged = !is3d && Boolean(view) && !sameGeoView(prevView, view);
      if (nextXml === prevXml && !viewChanged) return;
      pending.push({
        id,
        ggbXml: nextXml,
        ggbView: is3d ? prevView : (view || prevView),
      });
    });
    if (!pending.length) return;
    if (!mountedRef.current) return;
    const byId = new Map(pending.map((item) => [item.id, item]));
    const current = store.get();
    let changed = false;
    const next = current.map((obj) => {
      const update = byId.get(obj.id);
      if (!update) return obj;
      if ((obj.props.ggbXml || '') === update.ggbXml && sameGeoView(obj.props.ggbView, update.ggbView)) return obj;
      changed = true;
      const props = { ...obj.props, ggbXml: update.ggbXml };
      if (update.ggbView) props.ggbView = update.ggbView;
      return { ...obj, props };
    });
    if (changed) live(next);
  }

  function changeGeoControls(id, controls) {
    if (readOnlyRef.current || !Array.isArray(controls)) return;
    const current = store.get();
    const index = current.findIndex((obj) => obj.id === id);
    if (index < 0) return;
    const obj = current[index];
    if (obj.type !== 'geogebra' || obj.props?.locked) return;
    const prev = obj.props.controls || [];
    const same = prev.length === controls.length && prev.every((item, itemIndex) => (
      item?.name === controls[itemIndex]?.name && Object.is(item?.value, controls[itemIndex]?.value)
    ));
    if (same) return;
    const next = current.slice();
    next[index] = { ...obj, props: { ...obj.props, controls } };
    live(next);
    scheduleGeoSave(id);
  }

  // Меню живёт в файле апплета. Графики и планиметрия уходят сразу после отпускания,
  // 3D — с короткой паузой. Отдельный setPerspective затирает чертёж до белого.
  function geoLayoutChanged(id) {
    if (editingIdRef.current !== id || readOnlyRef.current) return;
    const current = store.get().find((item) => item.id === id);
    if (!current || current.type !== 'geogebra') return;
    window.clearTimeout(geoLayoutTimerRef.current);
    const delay = current.props.appName === '3d' ? 400 : 0;
    geoLayoutTimerRef.current = window.setTimeout(async () => {
      const api = apiMap.current.get(id);
      if (!api || !mountedRef.current || editingIdRef.current !== id) return;
      const is3d = current.props.appName === '3d';
      const menu = is3d ? '' : readMenuValue(api);
      const view = is3d ? null : readGeoGebraView(api);
      const xml = readGeoGebraXml(api);
      const base64 = await readGeoGebraBase64(api);
      if (!base64 || !mountedRef.current || editingIdRef.current !== id) return;
      const next = store.get().map((obj) => (
        obj.id === id && obj.type === 'geogebra'
          ? {
            ...obj,
            props: {
              ...obj.props,
              ggbBase64: base64,
              ggbLayout: uid(),
              ggbPerspective: '',
              ...(xml ? { ggbXml: xml } : {}),
              ...(menu ? { ggbMenu: menu } : {}),
              ...(view ? { ggbView: view } : {}),
            },
          }
          : obj
      ));
      live(next);
    }, delay);
  }

  // Снимок построения (XML). Пока чертящий тянет точку, зрители получают дельты,
  // поэтому полный XML можно слать реже; отпустил — уходит сразу.
  function scheduleGeoSave(id, delay = GEO_XML_MS) {
    geoDirtyRef.current.add(id);
    geoXmlTimer.schedule(delay, () => liveRef.current.saveGeoXml?.());
    if (!geoTimerRef.current) {
      geoTimerRef.current = window.setTimeout(() => {
        geoTimerRef.current = 0;
        liveRef.current.saveGeoChanges?.();
      }, GEO_SAVE_MS);
    }
  }

  useEffect(() => {
    const boardId = initialBoard?.id;
    if (!boardId) return undefined;
    const call = (name) => (...args) => liveRef.current[name]?.(...args);
    const socket = connectBoard({
      audience,
      boardId,
      shareToken,
      handlers: {
        onStatus: (state, pending) => {
          if (!mountedRef.current) return;
          if (state !== 'offline' && state !== 'denied') {
            setLink((prev) => (prev.state === 'live' ? prev : { state: 'live', pending: 0 }));
            return;
          }
          setLink((prev) => (
            prev.state === state && prev.pending === pending ? prev : { state, pending }
          ));
        },
        onSnapshot: call('onSnapshot'),
        onAckObject: call('onAckObject'),
        onOpError: call('onOpError'),
        onOp: call('applyRemote'),
        onCursor: (message) => {
          if (!message?.clientId || message.clientId === clientIdRef.current) return;
          if (message.hidden) peerCursorsRef.current.delete(message.clientId);
          else peerCursorsRef.current.set(message.clientId, { x: Number(message.x) || 0, y: Number(message.y) || 0 });
          liveRef.current.paintPeerCursors?.();
        },
        onLaser: call('showLaser'),
        onCursors: (enabled) => {
          cursorsOnRef.current = enabled;
          if (!enabled) peerCursorsRef.current.clear();
          setCursorsOn(enabled);
          liveRef.current.paintPeerCursors?.();
        },
        onGeoMove: (message) => {
          if (!message?.id || message.clientId === clientIdRef.current) return;
          geoMoveInRef.current.get(message.id)?.(message);
        },
        onGeoInput: (message) => {
          if (!message?.id || message.clientId === clientIdRef.current) return;
          geoInputInRef.current.get(message.id)?.(message);
        },
        onGeocam: (message) => {
          if (!message?.id || !Number.isFinite(message.seq)) return;
          const prevFrom = geoCamFromRef.current.get(message.id);
          if (prevFrom && prevFrom !== message.clientId) geoSeqRef.current.delete(message.id);
          geoCamFromRef.current.set(message.id, message.clientId);
          if ((geoSeqRef.current.get(message.id) ?? -1) >= message.seq) return;
          geoSeqRef.current.set(message.id, message.seq);
          geoCamLastRef.current.set(message.id, message);
          if (message.clientId === clientIdRef.current) return;
          liveRef.current.onGeocam?.(message);
        },
        onPull: (message) => {
          if (!message?.camera || message.clientId === clientIdRef.current) return;
          liveRef.current.pullCamera?.(message.camera);
          notify(`${message.name || 'Участник'} притянул вас к своему виду`);
        },
        onJoin: (peer) => {
          if (!peer?.clientId || peer.clientId === clientIdRef.current) return;
          peersRef.current = [...peersRef.current.filter((item) => item.clientId !== peer.clientId), peer];
          setPeers(peersRef.current);
        },
        onLeave: (clientId) => {
          peerCursorsRef.current.delete(clientId);
          peersRef.current = peersRef.current.filter((item) => item.clientId !== clientId);
          setPeers(peersRef.current);
        },
        onClosed: call('onClosed'),
      },
    });
    socketRef.current = socket;
    const onBeforeUnload = () => {
      liveRef.current.flushOps?.();
    };
    const onPageHide = () => liveRef.current.flushOps?.();
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
      liveRef.current.flushOps?.();
      socket.close();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [initialBoard.id, audience, shareToken]);

  useEffect(() => store.subscribe(() => {
    const next = readSurface(store.get());
    const current = surfaceRef.current;
    if (next.color === current.color && next.grid === current.grid) return;
    surfaceRef.current = next;
    setSurface(next);
    liveRef.current.paintSurface?.(cameraRef.current);
  }), [store, cameraRef]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearTimeout(noticeTimerRef.current);
      window.clearTimeout(geoTimerRef.current);
      geoXmlTimer.cancel();
      setPenActive(false);
      motion.dispose();
      store.dispose();
    };
  }, [geoXmlTimer, motion, store]);

  // Любая правка документа (своя или после отмены) уходит в сеть через общий diff.
  useEffect(() => store.subscribe(() => liveRef.current.scheduleSend?.()), [store]);

  useEffect(() => {
    scheduleSend();
  }, [title]);

  // Первый кадр всегда на 100%. Если своего вида ещё не было, содержимое ставится в центр.
  const fitOnOpen = useEffectEvent(() => {
    if (cam.saved) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const bounds = boundsOf(canvasList());
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    const next = bounds
      ? {
          zoom: 1,
          x: width / 2 - (bounds.x + bounds.w / 2),
          y: height / 2 - (bounds.y + bounds.h / 2),
        }
      : { x: Math.round(width / 2) || 64, y: Math.round(height / 2) || 72, zoom: 1 };
    cam.paint(next);
    cam.scheduleCommit();
  });
  useLayoutEffect(() => fitOnOpen(), []);

  function stepHistory(direction) {
    if (readOnlyRef.current) return;
    const from = direction === 'undo' ? pastRef.current : futureRef.current;
    const to = direction === 'undo' ? futureRef.current : pastRef.current;
    const entry = from.pop();
    if (!entry) return;
    to.push(entry);
    const before = store.get();
    const next = applyHistory(before, entry, direction);
    editOriginRef.current = null;
    editingIdRef.current = null;
    setEditingId(null);
    live(next);
    noteHistory();
    pruneSelection();
  }

  function undo() {
    stepHistory('undo');
  }

  function redo() {
    stepHistory('redo');
  }

  function applyRemote(op, message) {
    if (op.type === 'title') {
      const nextTitle = boardTitle(op.title);
      sentTitleRef.current = nextTitle;
      titleRef.current = nextTitle;
      setTitle(nextTitle);
      return;
    }
    if (op.type === 'camera') return;
    if (op.type === 'upsert' && op.object?.type === 'draw') {
      movePeerToStroke(message?.clientId, op.object.id);
      if (!store.get().some((item) => item.id === op.object.id)) ink.start(op.object.id);
    }
    applyIncoming(op);
  }

  function deleteSelected() {
    if (readOnlyRef.current) return;
    const set = new Set(selectedList().filter(canEdit).map((obj) => obj.id));
    if (!set.size) return;
    const before = store.get();
    const removed = before.filter((obj) => set.has(obj.id));
    const next = releaseMissingBinds(before.filter((obj) => !set.has(obj.id)));
    commit(next);
    selectIds(selectedIdsRef.current.filter((id) => !set.has(id)));
    setEditingId(null);
    if (audienceRef.current !== 'teacher') return;
    // Известное: файла на сервере после этого может не стать, а Ctrl+Z вернёт объект со ссылкой на него.
    unusedImageIds(removed, next).forEach((fileId) => {
      deleteTeacherBoardImage(fileId).catch(() => {});
    });
  }

  function patchSelected(type, patch) {
    const set = new Set(selectedList().filter((obj) => obj.type === type && canEdit(obj)).map((obj) => obj.id));
    if (!set.size) return;
    let next = store.get().map((obj) => {
      if (!set.has(obj.id)) return obj;
      const updated = { ...obj, props: { ...obj.props, ...patch } };
      if (type === 'task' && patch.fontSize) {
        const w = Math.round(TASK_CARD_W * (patch.fontSize / TASK_FONT));
        updated.x = obj.x + (obj.w - w) / 2;
        updated.w = w;
      }
      return updated;
    });
    if (type === 'shape' && patch.shape) {
      const changedIds = new Set(
        store.get().filter((obj) => set.has(obj.id) && obj.props.shape !== patch.shape).map((obj) => obj.id),
      );
      if (changedIds.size) next = dropBindsTo(next, [...changedIds]);
    }
    commit(next);
  }

  function reorderSelected(toFront) {
    const set = new Set(selectedList().filter(canEdit).map((obj) => obj.id));
    if (!set.size) return;
    const moving = store.get().filter((obj) => set.has(obj.id));
    const rest = store.get().filter((obj) => !set.has(obj.id));
    const next = reorder(store.get(), (toFront ? [...rest, ...moving] : [...moving, ...rest]).map((obj) => obj.id));
    if (next === store.get()) return;
    commit(next);
  }

  function toggleLock() {
    if (readOnlyRef.current || audienceRef.current !== 'teacher') return;
    const list = selectedList();
    if (!list.length) return;
    const lock = !list.every((obj) => obj.props?.locked);
    const set = new Set(list.map((obj) => obj.id));
    commit(store.get().map((obj) => {
      if (!set.has(obj.id)) return obj;
      return { ...obj, props: { ...obj.props, locked: lock } };
    }));
    if (lock && editingIdRef.current && set.has(editingIdRef.current)) setEditingId(null);
  }

  async function geoSnapshot(obj) {
    if (obj.type !== 'geogebra') return obj;
    const api = apiMap.current.get(obj.id);
    if (!api) return obj;
    const base64 = await readGeoGebraBase64(api);
    return changedGeoBase64(obj, base64) ? { ...obj, props: { ...obj.props, ggbBase64: base64 } } : obj;
  }

  async function duplicateSelected() {
    if (readOnlyRef.current) return;
    const source = selectedList();
    if (!source.length) return;
    const snapshot = await Promise.all(source.map(geoSnapshot));
    const clones = cloneObjects(snapshot, { dx: 24, dy: 24 });
    if (addObjects(clones)) selectIds(clones.map((obj) => obj.id));
  }

  function selectAll() {
    selectIds(canvasList().filter((obj) => canSelect(obj) && !obj.props?.locked).map((obj) => obj.id));
    setEditingId(null);
    setTool('select');
  }

  function nudge(dx, dy) {
    const set = new Set(selectedList().filter(canEdit).map((obj) => obj.id));
    if (!set.size) return;
    const moved = store.get().map((obj) => (set.has(obj.id) ? { ...obj, x: obj.x + dx, y: obj.y + dy } : obj));
    commit(followMoved(moved, [...set]));
  }

  function styleKeys(key) {
    if (readOnlyRef.current) return false;
    const selected = store.get().filter((obj) => selectedIdsRef.current.includes(obj.id) && canEdit(obj));
    if (!selected.length || !selected.every((obj) => obj.type === 'shape' || obj.type === 'arrow')) return false;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const dashed = key === 'ArrowDown';
      const ids = new Set(selected.map((obj) => obj.id));
      commit(store.get().map((obj) => (ids.has(obj.id) ? { ...obj, props: { ...obj.props, dashed } } : obj)));
      return true;
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const arrows = selected.filter((obj) => obj.type === 'arrow');
      if (!arrows.length) return false;
      const side = key === 'ArrowLeft' ? 'left' : 'right';
      const ids = new Set(arrows.map((obj) => obj.id));
      commit(store.get().map((obj) => (ids.has(obj.id) ? { ...obj, props: { ...obj.props, ...setArrowSide(obj, side) } } : obj)));
      return true;
    }
    return false;
  }

  function joinSelected() {
    if (readOnlyRef.current) return;
    const ids = selectedList().filter((obj) => obj.type === 'arrow' && canEdit(obj)).map((obj) => obj.id);
    if (ids.length < 2) return;
    const next = joinArrows(store.get(), ids);
    if (next === store.get()) {
      notify('Излом слишком большой, это не один отрезок');
      return;
    }
    const kept = ids.find((id) => next.some((obj) => obj.id === id));
    commit(next);
    if (kept) selectIds([kept]);
  }

  function separateSelected() {
    if (readOnlyRef.current) return;
    const shapes = selectedList().filter((obj) => obj.type === 'shape' && canEdit(obj));
    if (shapes.length !== 1) return;
    const next = separateShape(store.get(), shapes[0].id, uid);
    if (next === store.get()) {
      notify('Эту фигуру нельзя разделить на точки');
      return;
    }
    const known = new Set(store.get().map((obj) => obj.id));
    commit(next);
    selectIds(next.filter((obj) => !known.has(obj.id)).map((obj) => obj.id));
  }

  function dropPoint(at, letter = '', free = true) {
    const zoom = cameraRef.current.zoom || 1;
    const point = createObject('point', {
      x: at.x,
      y: at.y,
      w: 8,
      h: 8,
      props: { letter, sub: '', cross: null },
    });
    const next = plantPoint([...store.get(), point], point.id, zoom, uid);
    if (next.length > MAX_OBJECTS) {
      notify(`На доске может быть не больше ${MAX_OBJECTS} объектов`);
      return null;
    }
    commit(next);
    const placed = next.find((obj) => obj.id === point.id) || point;
    if (free) {
      selectIds([placed.id]);
      setTool('select');
    }
    return placed;
  }

  function namePoint(key) {
    if (readOnlyRef.current) return false;
    const letter = /^[a-zA-Z]$/.test(key) ? key.toUpperCase() : '';
    const digit = /^[0-9]$/.test(key) ? key : '';
    if (!letter && !digit) return false;
    const objects = store.get();
    const selectedId = selectedIdsRef.current.length === 1 ? selectedIdsRef.current[0] : null;
    const selected = objects.find((obj) => obj.id === selectedId && obj.type === 'point');
    const cursorWorld = () => {
      const client = pointerClientRef.current;
      if (!client) return null;
      return cam.clientToWorld(client.x, client.y);
    };
    const pointUnderCursor = () => {
      const world = cursorWorld();
      if (!world) return null;
      const hit = nearestPoint(objects, world, cameraRef.current.zoom);
      if (!hit) return null;
      const point = objects.find((obj) => obj.id === hit.id);
      return point ? { ...hit, point } : null;
    };
    const cursorVertex = () => {
      const world = cursorWorld();
      if (!world) return null;
      return nearestVertex(objects, world, cameraRef.current.zoom);
    };
    if (digit) {
      const hovered = pointUnderCursor();
      const named = selected?.props.letter ? selected : (hovered?.point.props.letter ? hovered.point : null);
      if (named) {
        const sub = `${named.props.sub || ''}${digit}`.slice(0, 3);
        labelArmRef.current = { kind: 'point', id: named.id };
        commit(objects.map((obj) => (obj.id === named.id ? { ...obj, props: { ...obj.props, sub } } : obj)));
        selectIds([named.id]);
        return true;
      }
      const arm = labelArmRef.current;
      if (arm?.kind !== 'vertex') return false;
      const shape = objects.find((obj) => obj.id === arm.id);
      const current = shape?.props.names?.[arm.index];
      if (!current?.letter) return false;
      const sub = `${current.sub || ''}${digit}`.slice(0, 3);
      commit(objects.map((obj) => (obj.id === shape.id ? setVertexName(obj, arm.index, current.letter, sub) : obj)));
      return true;
    }
    const hovered = pointUnderCursor();
    const vertex = cursorVertex();
    if (hovered && (!vertex || hovered.dist <= vertex.dist)) {
      labelArmRef.current = { kind: 'point', id: hovered.id };
      commit(objects.map((obj) => (
        obj.id === hovered.id ? { ...obj, props: { ...obj.props, letter, sub: '' } } : obj
      )));
      selectIds([hovered.id]);
      return true;
    }
    if (vertex) {
      labelArmRef.current = { kind: 'vertex', id: vertex.id, index: vertex.index };
      commit(objects.map((obj) => (obj.id === vertex.id ? setVertexName(obj, vertex.index, letter, '') : obj)));
      return true;
    }
    if (selected) {
      labelArmRef.current = { kind: 'point', id: selected.id };
      commit(objects.map((obj) => (
        obj.id === selected.id ? { ...obj, props: { ...obj.props, letter, sub: '' } } : obj
      )));
      return true;
    }
    const client = pointerClientRef.current;
    if (!client) return false;
    const world = cam.clientToWorld(client.x, client.y);
    if (!world) return false;
    const point = dropPoint(world, letter, false);
    if (!point) return false;
    labelArmRef.current = { kind: 'point', id: point.id };
    selectIds([point.id]);
    return true;
  }

  function eraseName() {
    if (readOnlyRef.current) return false;
    const client = pointerClientRef.current;
    if (!client) return false;
    const world = cam.clientToWorld(client.x, client.y);
    if (!world) return false;
    const objects = store.get();
    const zoom = cameraRef.current.zoom || 1;
    const vertex = nearestVertex(objects, world, zoom, 36);
    const shape = vertex && objects.find((obj) => obj.id === vertex.id);
    const named = shape?.props.names?.[vertex.index]?.letter ? vertex : null;
    let point = null;
    let pointDist = Infinity;
    let letterHit = null;
    objects.forEach((obj) => {
      if (obj.type === 'point' && obj.props.letter) {
        const place = labelPlace(obj.props);
        const dist = Math.hypot(world.x - (obj.x + place.dx), world.y - (obj.y + place.dy));
        if (dist <= place.size && (!letterHit || dist < letterHit.dist)) letterHit = { kind: 'point', obj, dist };
      }
      (labelVertices(obj) || []).forEach((local, index) => {
        const item = obj.props.names?.[index];
        if (!item?.letter) return;
        const place = labelPlace(item);
        const x = obj.x + (local[0] / 100) * obj.w + place.dx;
        const y = obj.y + (local[1] / 100) * obj.h + place.dy;
        const dist = Math.hypot(world.x - x, world.y - y);
        if (dist <= place.size && (!letterHit || dist < letterHit.dist)) letterHit = { kind: 'vertex', obj, index, dist };
      });
      if (obj.type !== 'point') return;
      const dist = Math.hypot(world.x - obj.x, world.y - obj.y);
      if (dist <= 36 / zoom && dist < pointDist) {
        point = obj;
        pointDist = dist;
      }
    });
    const vertexDist = named ? named.dist : Infinity;
    if (letterHit?.kind === 'vertex' && letterHit.dist <= vertexDist && letterHit.dist <= pointDist) {
      commit(objects.map((obj) => (obj.id === letterHit.obj.id ? setVertexName(obj, letterHit.index, '', '') : obj)));
      return true;
    }
    if (named && vertexDist <= pointDist) {
      commit(objects.map((obj) => (obj.id === shape.id ? setVertexName(obj, named.index, '', '') : obj)));
      return true;
    }
    const doomed = letterHit?.kind === 'point' && letterHit.dist <= pointDist ? letterHit.obj : point;
    if (!doomed?.props?.letter) return false;
    commit(objects.map((obj) => (
      obj.id === doomed.id ? { ...obj, props: { ...obj.props, letter: '', sub: '' } } : obj
    )));
    return true;
  }

  function arrowSide(side) {
    if (readOnlyRef.current) return;
    const ids = new Set(selectedList().filter((obj) => obj.type === 'arrow' && canEdit(obj)).map((obj) => obj.id));
    if (!ids.size) return;
    commit(store.get().map((obj) => (ids.has(obj.id) ? { ...obj, props: { ...obj.props, ...setArrowSide(obj, side) } } : obj)));
  }

  function aimPoint(point, anchor, alt, ignoreId) {
    const zoom = cameraRef.current.zoom || 1;
    if (alt) return { point, dist: Infinity };
    const hosts = store.get();
    const hit = settleSnap(snapFigurePoint(point, hosts, zoom, ignoreId), hosts);
    const locked = anchor ? settleSnap(anchor, hosts) : null;
    const straight = locked ? extendStraight(point, locked, hosts, zoom) : null;
    if (straight && !hit.bind && straight.dist < hit.dist) return { point: straight.point, guide: straight.guide, dist: straight.dist };
    return hit;
  }

  function commitChain(chain, closed) {
    chainRef.current = null;
    paintDraft(null);
    if (!chain || chain.points.length < 2) return false;
    if (store.get().length + 1 > MAX_OBJECTS) {
      notify(`На доске может быть не больше ${MAX_OBJECTS} объектов`);
      return true;
    }
    const look = styleRef.current;
    const binds = chain.hits.map(bindFromHit);
    const frame = polylineFrame(chain.points, {
      shape: 'polyline',
      closed,
      binds,
      fill: closed ? look.fill.fill : 'none',
      stroke: look.fill.stroke,
      text: '',
      depth: 0,
    });
    const obj = createObject('shape', frame);
    commit([...store.get(), obj]);
    selectIds([obj.id]);
    return true;
  }

  function finishChain() {
    const chain = chainRef.current;
    if (!chain) return false;
    return commitChain(chain, false);
  }

  function paintChainPreview(hover) {
    const chain = chainRef.current;
    if (!chain) {
      paintDraft(null);
      return;
    }
    const zoom = cameraRef.current.zoom || 1;
    const closing = Boolean(hover) && chain.points.length >= 3
      && Math.hypot(hover.point.x - chain.points[0].x, hover.point.y - chain.points[0].y) <= 16 / zoom;
    paintDraft({
      kind: 'chain',
      points: chain.points,
      hover: closing ? null : hover?.point,
      guide: closing ? null : hover?.guide,
      closing,
      stroke: styleRef.current.fill.stroke,
    });
  }

  function placePolylinePoint(world, alt) {
    const chain = chainRef.current;
    const zoom = cameraRef.current.zoom || 1;
    if (chain && chain.points.length >= 3 && Math.hypot(world.x - chain.points[0].x, world.y - chain.points[0].y) <= 16 / zoom) {
      commitChain(chain, true);
      return;
    }
    const hit = aimPoint(world, chain?.hits?.at(-1), alt);
    if (chain && Math.hypot(hit.point.x - chain.points.at(-1).x, hit.point.y - chain.points.at(-1).y) < 4 / zoom) return;
    chainRef.current = {
      points: chain ? [...chain.points, hit.point] : [hit.point],
      hits: chain ? [...chain.hits, hit] : [hit],
    };
    paintChainPreview(null);
  }

  function pasteObjects(list, point) {
    if (readOnlyRef.current) return;
    const clones = cloneObjects(list, { center: point });
    if (addObjects(clones)) {
      selectIds(clones.map((obj) => obj.id));
      setTool('select');
    }
  }

  function pasteText(text, point) {
    if (readOnlyRef.current) return;
    const lines = text.split('\n').length;
    const obj = createObject('text', {
      x: point.x - 160,
      y: point.y - 20,
      w: 320,
      h: Math.max(48, lines * 30 + 16),
      props: {
        text,
        fontSize: 22,
        color: style.textColor || '#18181b',
      },
    });
    if (addObjects([obj])) {
      selectIds([obj.id]);
      setTool('select');
    }
  }

  async function uploadImageAt(file, point) {
    const upload = audienceRef.current === 'teacher' ? uploadTeacherBoardImage : uploadStudentBoardImage;
    const size = await imageSize(file);
    const uploaded = await upload(file);
    let w = 320;
    let h = 240;
    if (size?.w && size?.h) {
      const scale = Math.min(1, 480 / Math.max(size.w, size.h));
      w = Math.max(40, Math.round(size.w * scale));
      h = Math.max(32, Math.round(size.h * scale));
    }
    return createObject('image', {
      x: point.x - w / 2,
      y: point.y - h / 2,
      w,
      h,
      props: {
        fileId: uploaded.fileId,
        src: boardImageSrc({ src: uploaded.src, fileId: uploaded.fileId, name: uploaded.name || file.name }),
        name: uploaded.name || file.name,
      },
    });
  }

  async function insertImages(files, point) {
    if (readOnlyRef.current || !files.length) return;
    notify('');
    const created = [];
    for (let i = 0; i < files.length; i += 1) {
      try {
        created.push(await uploadImageAt(files[i], { x: point.x + i * 24, y: point.y + i * 24 }));
      } catch (error) {
        notify(boardErrorMessage(error, 'Не удалось загрузить изображение'));
      }
    }
    if (!mountedRef.current) return;
    if (created.length && addObjects(created)) {
      selectIds(created.map((obj) => obj.id));
      setTool('select');
    }
  }

  function commitEdit(id) {
    const origin = editOriginRef.current;
    editOriginRef.current = null;
    editingIdRef.current = null;
    setEditingId(null);
    if (!origin || !id) return;
    const prev = origin.find((obj) => obj.id === id);
    const curr = store.get().find((obj) => obj.id === id);
    if (curr?.type === 'text' && !(curr.props?.text || '').trim()) {
      const next = store.get().filter((obj) => obj.id !== id);
      const created = createdOnly(pastRef.current[pastRef.current.length - 1], id);
      if (!(prev?.props?.text || '').trim() && created) {
        pastRef.current.pop();
        noteHistory();
      } else {
        pushHistory(origin, next);
      }
      live(next);
      pruneSelection();
      return;
    }
    if ((prev?.props?.text || '') === (curr?.props?.text || '')) return;
    pushHistory(origin);
  }

  function beginEdit(id) {
    if (editOriginRef.current == null) editOriginRef.current = store.get();
    editingIdRef.current = id;
    selectIds([id]);
    setEditingId(id);
    setTool('select');
  }

  function changeText(id, text, measure) {
    live(store.get().map((obj) => {
      if (obj.id !== id) return obj;
      const props = { ...obj.props, text };
      if (measure?.fontSize) props.fontSize = measure.fontSize;
      const next = { ...obj, props };
      if (obj.type === 'text' && measure?.height) next.h = Math.max(40, Math.ceil(measure.height));
      return next;
    }));
  }

  // Кто сейчас чертит в апплете. Замок живёт в props.editor и действует, пока его
  // владелец на доске: ушёл или переподключился — замок сам перестаёт считаться.
  function geoEditor(obj) {
    const editor = obj?.props?.editor;
    if (!editor?.clientId || editor.clientId === clientIdRef.current) return null;
    return peersRef.current.some((peer) => peer.clientId === editor.clientId) ? editor : null;
  }

  function setGeoLock(id, locked) {
    const editor = locked && clientIdRef.current ? { clientId: clientIdRef.current, name: selfName() } : null;
    live(store.get().map((obj) => (obj.id === id ? { ...obj, props: { ...obj.props, editor } } : obj)));
  }

  function toggleGeo(id) {
    const obj = store.get().find((item) => item.id === id);
    if (!obj || !canEdit(obj)) return;
    selectIds([id]);
    const turningOff = editingIdRef.current === id;
    const holder = obj.type === 'geogebra' && !turningOff ? geoEditor(obj) : null;
    if (holder) {
      notify(`Сейчас чертит ${holder.name || 'другой участник'}`);
      return;
    }
    editingIdRef.current = turningOff ? null : id;
    setEditingId(editingIdRef.current);
    if (obj.type === 'geogebra' && !readOnlyRef.current) setGeoLock(id, !turningOff);
    if (!turningOff && obj.type === 'geogebra') socketRef.current?.hideCursor();
    if (turningOff) {
      geoDirtyRef.current.add(id);
      geoXmlTimer.cancel();
      window.clearTimeout(geoTimerRef.current);
      geoTimerRef.current = 0;
      liveRef.current.saveGeoXml?.();
      liveRef.current.saveGeoChanges?.();
    }
  }

  const copyTheoryToBoard = useCallback((payload) => actionsRef.current.placeTheoryBlock?.(payload), []);
  const copyTasksToBoard = useCallback((payload) => actionsRef.current.placeTasks?.(payload), []);
  // Колбэки объектов не меняются между рендерами: они зовут свежие функции через ref-ы.
  const objectCallbacks = useMemo(() => ({
    onChangeText: (...args) => actionsRef.current.changeText?.(...args),
    onBlurText: (...args) => actionsRef.current.commitEdit?.(...args),
    onToggleGeo: (...args) => actionsRef.current.toggleGeo?.(...args),
    onGeoControls: (...args) => actionsRef.current.changeGeoControls?.(...args),
    onGeoReady: (id, api) => {
      if (api) apiMap.current.set(id, api);
      else apiMap.current.delete(id);
    },
    onGeoChange: (id) => liveRef.current.geoChanged?.(id),
    onGeoLayout: (id) => liveRef.current.geoLayoutChanged?.(id),
    onGeoCamera: (id, wire) => socketRef.current?.geocam({ id, ...wire }),
    onGeoCamBind: (id, fn) => {
      if (fn) {
        geoCamInRef.current.set(id, fn);
        const last = geoCamLastRef.current.get(id);
        if (last) fn(last);
      } else geoCamInRef.current.delete(id);
    },
    onGeoMove: (id, body) => socketRef.current?.geomove({ id, ...body }),
    onGeoMoveBind: (id, fn) => {
      if (fn) geoMoveInRef.current.set(id, fn);
      else geoMoveInRef.current.delete(id);
    },
    onGeoInput: (id, body) => socketRef.current?.geoinput({ id, ...body }),
    onGeoInputBind: (id, fn) => {
      if (fn) geoInputInRef.current.set(id, fn);
      else geoInputInRef.current.delete(id);
    },
    onPractice: (...args) => actionsRef.current.submitPractice?.(...args),
    onPracticeDraft: (...args) => actionsRef.current.draftPractice?.(...args),
    onGradePractice: (...args) => actionsRef.current.gradePractice?.(...args),
    onResetPractice: (...args) => actionsRef.current.resetPractice?.(...args),
    onShowSolution: (...args) => actionsRef.current.showTaskSolution?.(...args),
    onMeasure: (id, height) => liveRef.current.measureObject?.(id, height),
  }), []);
  function toggleSidePane(pane) {
    setSidePane((open) => (open === pane ? null : pane));
    setKeptPanes((prev) => (prev[pane] ? prev : { ...prev, [pane]: true }));
  }

  useLayoutEffect(() => {
    toolRef.current = tool;
    if (dragRef.current?.kind === 'pen') return;
    cam.paintNow();
    paintCursor();
    if (draftRef.current && draftRef.current.kind !== 'pen' && dragRef.current?.kind !== 'pen') paintDraft(draftRef.current);
  });

  // Указатель живёт в своём модуле и создаётся один раз; JSX получает стабильные прокладки.
  const pointerRef = useRef(null);
  const camApi = cam.api;
  useLayoutEffect(() => {
    const pointer = createPointerInput({
      refs: {
        dragRef,
        chainRef,
        touchesRef,
        pointerClientRef,
        toolRef,
        styleRef,
        editingIdRef,
        selectedIdsRef,
        readOnlyRef,
        spaceRef,
        ctrlRef,
        hintRef,
        fileRef,
        imagePointRef,
        dragCleanupRef,
        draftRef,
        viewportRef,
        cameraRef,
      },
      store,
      cam: camApi,
      board: { ...forwardActions(() => actionsRef.current, POINTER_ACTIONS), setEditingId, setTool },
    });
    pointerRef.current = pointer;
    return () => {
      pointer.dispose();
      if (pointerRef.current === pointer) pointerRef.current = null;
    };
  }, [store, camApi, cameraRef]);
  const pointerHandlers = useMemo(() => ({
    onPointerDown: (event) => pointerRef.current?.onPointerDown(event),
    onViewportPointerMove: (event) => pointerRef.current?.onViewportPointerMove(event),
    onPointerLeave: () => { pointerClientRef.current = null; },
    onDoubleClick: (event) => pointerRef.current?.onDoubleClick(event),
    onContextMenu: (event) => pointerRef.current?.onContextMenu(event),
    onDragOver: (event) => pointerRef.current?.onDragOver(event),
    onDrop: (event) => pointerRef.current?.onDrop(event),
    onImageFile: (event) => pointerRef.current?.onImageFile(event),
  }), []);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Control' || event.key === 'Meta') ctrlRef.current = true;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-geo-live]')) return;
      const typing = isTypingTarget(target);
      const actions = actionsRef.current;
      if (event.code === 'Space' && !typing) {
        event.preventDefault();
        spaceRef.current = true;
        paintCursor();
        return;
      }
      if (typing) {
        if (event.key === 'Escape' && editingIdRef.current) {
          event.preventDefault();
          actions.commitEdit(editingIdRef.current);
        }
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.code === 'KeyZ') {
        event.preventDefault();
        if (event.shiftKey) actions.redo();
        else actions.undo();
        return;
      }
      if (mod && event.code === 'KeyY') {
        event.preventDefault();
        actions.redo();
        return;
      }
      if (mod && event.code === 'KeyA') {
        event.preventDefault();
        actions.selectAll();
        return;
      }
      if (mod && event.code === 'KeyD') {
        event.preventDefault();
        actions.duplicateSelected();
        return;
      }
      if (mod && event.shiftKey && event.code === 'KeyL') {
        event.preventDefault();
        actions.toggleLock();
        return;
      }
      if (event.shiftKey && event.code === 'Digit1') {
        event.preventDefault();
        actions.fitAll();
        return;
      }
      if (event.shiftKey && event.code === 'Digit0') {
        event.preventDefault();
        actions.zoomTo(1);
        return;
      }
      if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault();
        actions.reorderSelected(event.key === 'PageUp');
        return;
      }
      if (event.key.startsWith('Arrow') && selectedIdsRef.current.length) {
        event.preventDefault();
        if (!event.shiftKey && actions.styleKeys(event.key)) return;
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        actions.nudge(dx, dy);
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        if (actions.eraseName?.()) return;
        actions.deleteSelected();
        return;
      }
      if (event.key === 'Escape') {
        if (actions.finishChain?.()) return;
        setEditingId(null);
        selectedIdsRef.current = [];
        setSelectedIds([]);
        setTool('select');
        return;
      }
      if (event.key === 'Enter' && selectedIdsRef.current.length === 1) {
        const obj = store.get().find((item) => item.id === selectedIdsRef.current[0]);
        if (obj && !obj.props?.locked && obj.props?.format !== 'markdown' && obj.props?.format !== 'theory' && (obj.type === 'sticky' || obj.type === 'text' || obj.type === 'shape')) {
          event.preventDefault();
          actions.beginEdit(obj.id);
        }
        return;
      }
      if (mod || event.altKey) return;
      if (actions.namePoint?.(event.key)) {
        event.preventDefault();
        return;
      }
      const nextTool = TOOL_CODES[event.code];
      if (!nextTool) return;
      if (event.code === 'KeyO' || event.code === 'KeyR') {
        const shape = event.code === 'KeyO' ? 'sphere' : 'cube';
        setStyle((prev) => ({ ...prev, shape }));
      }
      setTool(nextTool);
    };
    const onKeyUp = (event) => {
      if (event.key === 'Control' || event.key === 'Meta') ctrlRef.current = false;
      if (event.code === 'Space') {
        spaceRef.current = false;
        paintCursor();
      }
    };
    const onBlur = () => {
      ctrlRef.current = false;
      spaceRef.current = false;
    };
    const onCopy = (event) => {
      if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return;
      if (window.getSelection()?.toString()) return;
      const list = actionsRef.current.selectedList();
      if (!list.length) return;
      event.preventDefault();
      event.clipboardData?.setData('text/plain', serializeObjects(list));
      if (event.type === 'cut') actionsRef.current.deleteSelected();
    };
    const onPaste = (event) => {
      if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return;
      const data = event.clipboardData;
      if (!data) return;
      const actions = actionsRef.current;
      const point = actions.pasteTarget();
      if (!point) return;
      const files = imageFiles(data.files);
      if (files.length) {
        event.preventDefault();
        actions.insertImages(files, point);
        return;
      }
      const text = data.getData('text/plain');
      const parsed = parseObjects(text);
      if (parsed?.length) {
        event.preventDefault();
        actions.pasteObjects(parsed, point);
        return;
      }
      if (text && text.trim()) {
        event.preventDefault();
        actions.pasteText(text.trim(), point);
      }
    };
    const onTouchMove = (event) => {
      if (event.pointerType !== 'touch' || !touchesRef.current.has(event.pointerId)) return;
      touchesRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (dragRef.current?.kind === 'pinch') pointerRef.current?.pinchMove();
    };
    const onTouchEnd = (event) => {
      if (event.pointerType !== 'touch') return;
      touchesRef.current.delete(event.pointerId);
      if (dragRef.current?.kind === 'pinch' && touchesRef.current.size < 2) pointerRef.current?.endPinch();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('copy', onCopy);
    window.addEventListener('cut', onCopy);
    window.addEventListener('paste', onPaste);
    window.addEventListener('pointermove', onTouchMove);
    window.addEventListener('pointerup', onTouchEnd);
    window.addEventListener('pointercancel', onTouchEnd);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('cut', onCopy);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('pointermove', onTouchMove);
      window.removeEventListener('pointerup', onTouchEnd);
      window.removeEventListener('pointercancel', onTouchEnd);
    };
  }, [store]);

  function goBack() {
    flushOps();
    navigate(backTo);
  }

  useEffect(() => {
    const known = cachedCollectionPages(audience, boardMetaRef.current);
    if (known?.length) return undefined;
    let cancelled = false;
    const load = audience === 'teacher' ? listTeacherCollections : listStudentCollections;
    load()
      .then((collections) => {
        if (cancelled) return;
        const current = boardMetaRef.current;
        const collection = (collections || []).find((item) => (
          item.id === current.seriesId || (item.pages || []).some((page) => page.id === current.id)
        ));
        const mine = [...(collection?.pages || [])]
          .sort((a, b) => (Number(a.pageNumber) || 0) - (Number(b.pageNumber) || 0))
          .map((page) => ({ ...page, seriesId: collection.id }));
        if (!mine.some((page) => page.id === current.id)) {
          mine.push({
            id: current.id,
            title: current.title,
            pageNumber: current.pageNumber,
            seriesId: current.seriesId,
          });
          mine.sort((a, b) => (Number(a.pageNumber) || 0) - (Number(b.pageNumber) || 0));
        }
        setSeries((prev) => {
          const prevIds = prev.map((page) => `${page.id}:${page.pageNumber}:${page.title}`).join('|');
          const nextIds = mine.map((page) => `${page.id}:${page.pageNumber}:${page.title}`).join('|');
          return prevIds === nextIds ? prev : mine;
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialBoard.id, audience]);

  // Свежие версии обработчиков для подписок, таймеров и колбэков объектов.
  useEffect(() => {
    titleRef.current = title;
    editingIdRef.current = editingId;
    selectedIdsRef.current = selectedIds;
    toolRef.current = tool;
    styleRef.current = style;
    liveRef.current = {
      flushOps,
      scheduleSend,
      paintSurface: cam.paintSurface,
      pullCamera: cam.jumpTo,
      paintSelectionUi,
      geoChanged: (id, info) => {
        if (editingIdRef.current !== id || readOnlyRef.current) return;
        scheduleGeoSave(id, info?.settled ? 0 : info?.moving ? GEO_XML_MOVING_MS : GEO_XML_MS);
      },
      saveGeoXml,
      saveGeoChanges,
      geoLayoutChanged,
      restackTasks,
      measureObject,
      onSnapshot,
      onAckObject,
      onOpError,
      applyRemote,
      onClosed,
      paintPeerCursors,
      showLaser,
      onGeocam: (message) => geoCamInRef.current.get(message.id)?.(message),
    };
    actionsRef.current = {
      placeTheoryBlock,
      placeTasks,
      submitPractice,
      draftPractice,
      gradePractice,
      resetPractice,
      showTaskSolution,
      changeText,
      toggleGeo,
      changeGeoControls,
      undo,
      redo,
      deleteSelected,
      commitEdit,
      beginEdit,
      duplicateSelected,
      selectAll,
      toggleLock,
      reorderSelected,
      nudge,
      styleKeys,
      arrowSide,
      finishChain,
      namePoint,
      eraseName,
      fitAll,
      zoomTo: cam.zoomTo,
      pasteObjects,
      pasteText,
      insertImages,
      pasteTarget,
      addObjects,
      addStroke,
      aimPoint,
      broadcastCursor,
      canEdit,
      canSelect,
      canvasList,
      commit,
      cursorAllowed,
      dropPoint,
      eraseTo,
      flushHeldLink,
      flushOps,
      gesture,
      notify,
      paintChainPreview,
      paintCursor,
      paintDraft,
      paintGuides,
      paintSelectionUi,
      placePolylinePoint,
      pruneSelection,
      publishGesture,
      pushHistory,
      releaseGesture,
      scheduleSend,
      selectIds,
      sendLaser,
      selectedList,
    };
    readOnlyRef.current = readOnly;
    audienceRef.current = audience;
  });

  const pages = series.length ? series : [{
    id: initialBoard.id,
    title: initialBoard.title,
    studentIds: initialBoard.studentIds || [],
    groupId: initialBoard.groupId ?? null,
    seriesId: initialBoard.seriesId || null,
    pageNumber: initialBoard.pageNumber ?? null,
    collectionTitle: initialBoard.collectionTitle ?? null,
    createdAt: initialBoard.createdAt || '',
  }];
  const pageIndex = Math.max(0, pages.findIndex((page) => page.id === initialBoard.id));
  const trayContext = tool === 'select' || tool === 'hand' ? null : tool;

  return (
    <div className={`fixed inset-0 z-30 flex overflow-hidden bg-[#f3f3f4] text-zinc-900 dark:bg-[#101012] dark:text-zinc-100 ${theoryOpen ? 'min-[720px]:flex-row' : ''}`}>
      <div className="@container relative h-full min-w-0 flex-1 overflow-hidden [contain:layout_paint]">
      <div
        ref={viewportRef}
        className={`absolute inset-0 touch-none select-none ${(tool === 'pen' || tool === 'laser' || tool === 'eraser' || (tool === 'shape' && style.shape === 'polyline')) ? 'cursor-crosshair [&_*]:cursor-crosshair' : ''}`}
        style={{ backgroundColor: surface.color }}
        onPointerDown={pointerHandlers.onPointerDown}
        onPointerMove={pointerHandlers.onViewportPointerMove}
        onPointerLeave={pointerHandlers.onPointerLeave}
        onDoubleClick={pointerHandlers.onDoubleClick}
        onContextMenu={pointerHandlers.onContextMenu}
        onDragOver={pointerHandlers.onDragOver}
        onDrop={pointerHandlers.onDrop}
      >
        <div ref={gridRef} aria-hidden="true" className="pointer-events-none absolute inset-0 z-0" />
        <div
          ref={worldRef}
          className="absolute left-0 top-0 z-[1] h-0 w-0 origin-top-left overflow-visible"
        >
          <ObjectLayer
            store={store}
            motion={motion}
            camera={camera}
            cameraRef={cameraRef}
            viewSize={viewSize}
            selectedIds={selectedIds}
            editingId={editingId}
              teacher={audience === 'teacher'}
            selfId={selfId}
            peers={peers}
            callbacks={objectCallbacks}
          />
          <div ref={groupBoxRef} className="pointer-events-none absolute" style={{ display: 'none' }} />
          <div ref={guideHostRef} className="pointer-events-none absolute left-0 top-0" />
          <div ref={draftHostRef} className="pointer-events-none absolute left-0 top-0" />
          <div ref={laserHostRef} className="pointer-events-none absolute left-0 top-0 z-10" />
        </div>
        <div ref={penHostRef} className="pointer-events-none absolute inset-0 z-[2] overflow-visible" />
      </div>

      {canvasEmpty && (
        <div ref={hintRef} className="pointer-events-none absolute inset-0 grid place-items-center px-6 pb-28 text-center min-[720px]:pb-6">
          <p className="max-w-md text-sm leading-relaxed text-zinc-500 dark:text-zinc-400">
            Пустой холст. N — стикер, T или двойной клик — текст, P — кисть, G — GeoGebra.
            Картинку можно вставить через Ctrl+V или перетащить файл. Колесо двигает доску, Ctrl и колесо — масштаб.
          </p>
        </div>
      )}

      <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
        {peers.map((peer) => (
          <div
            key={peer.clientId}
            ref={(node) => {
              if (node) {
                cursorNodesRef.current.set(peer.clientId, node);
                liveRef.current.paintPeerCursors?.();
              } else {
                cursorNodesRef.current.delete(peer.clientId);
              }
            }}
            className="absolute left-0 top-0 transition-transform duration-75 ease-linear"
            style={{ display: 'none' }}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" className="drop-shadow-sm">
              <path d="M2 1.5 L15 8.5 L9 10 L6.5 16 Z" fill={peerColor(peer.clientId)} stroke="white" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
            <span
              className="ml-3 mt-0.5 inline-block max-w-40 truncate whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium text-white shadow-sm"
              style={{ background: peerColor(peer.clientId) }}
            >
              {peerName(peer)}
            </span>
          </div>
        ))}
      </div>

      <div ref={barRef} className="absolute left-0 top-0 z-30" style={{ visibility: 'hidden' }}>
        {!readOnly && selectedIds.length > 0 && (
          <SelectionBar
            store={store}
            selectedIds={selectedIds}
            editingId={editingId}
            frozen={isDragging}
            canLock={audience === 'teacher'}
            onPatch={patchSelected}
            onDuplicate={duplicateSelected}
            onDelete={deleteSelected}
            onFront={() => reorderSelected(true)}
            onBack={() => reorderSelected(false)}
            onToggleLock={toggleLock}
            onArrowSide={arrowSide}
            onJoin={joinSelected}
            onSeparate={separateSelected}
            onToggleGeo={toggleGeo}
            onRendered={paintSelectionUi}
          />
        )}
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-0 z-40 flex items-center gap-1.5 p-2 pt-[max(0.5rem,env(safe-area-inset-top))] [@media(min-width:720px)_and_(min-height:760px)]:pl-[4.75rem]">
        <div className="pointer-events-auto flex w-max max-w-[calc(100%-11rem)] items-center gap-0.5 rounded-2xl border border-zinc-200/80 bg-white/95 px-1 py-0.5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950/95">
          <button
            type="button"
            onClick={goBack}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center gap-1 rounded-xl text-sm font-medium text-zinc-600 hover:bg-zinc-100 min-[720px]:w-auto min-[720px]:px-2 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            <ChevronLeft size={16} />
            {sidePane !== 'theory' && <span className="hidden sm:inline">{backLabel}</span>}
          </button>
          <input
            value={title}
            readOnly={readOnly}
            onChange={(event) => {
              titleRef.current = event.target.value;
              setTitle(event.target.value);
            }}
            aria-label="Название доски"
            size={Math.max(4, Math.min(title.length || 4, 16))}
            className="h-8 min-w-0 max-w-40 truncate bg-transparent px-1 text-sm font-semibold outline-none"
          />
          {audience === 'teacher' && [['theory', 'Теория'], ['tasks', 'Задания'], ['students', 'Ученики']].map(([pane, label]) => (
            <button
              key={pane}
              type="button"
              onClick={() => toggleSidePane(pane)}
              className={`hidden h-8 items-center rounded-xl px-2 text-xs font-semibold min-[720px]:inline-flex ${sidePane === pane ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950' : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900'}`}
            >
              {label}
            </button>
          ))}
          <PeerList peers={peers} compact />
          <LinkStatus link={link} />
        </div>

        <div className="pointer-events-auto ml-auto flex shrink-0 items-center gap-1.5">
          {!readOnly && (
            <button
              type="button"
              title="Притянуть участников к своему виду"
              onClick={() => {
                const cam = cameraRef.current;
                socketRef.current?.pull({ x: cam.x, y: cam.y, zoom: cam.zoom });
                notify('Участники видят ваш кадр');
              }}
              className="flex h-9 w-9 items-center justify-center rounded-2xl border border-zinc-200/80 bg-white/95 text-zinc-600 shadow-sm hover:bg-zinc-50 min-[720px]:h-8 dark:border-zinc-800 dark:bg-zinc-950/95 dark:text-zinc-300"
            >
              <LocateFixed size={16} />
            </button>
          )}
          {audience === 'teacher' && (
            <button
              type="button"
              title={cursorsOn ? 'Выключить курсоры участников' : 'Включить курсоры участников'}
              aria-pressed={!cursorsOn}
              onClick={() => {
                const next = !cursorsOnRef.current;
                cursorsOnRef.current = next;
                if (!next) peerCursorsRef.current.clear();
                setCursorsOn(next);
                paintPeerCursors();
                socketRef.current?.cursors(next);
              }}
              className={`flex h-9 w-9 items-center justify-center rounded-2xl border border-zinc-200/80 bg-white/95 shadow-sm hover:bg-zinc-50 min-[720px]:h-8 dark:border-zinc-800 dark:bg-zinc-950/95 ${cursorsOn ? 'text-zinc-600 dark:text-zinc-300' : 'text-zinc-400'}`}
            >
              {cursorsOn ? <Eye size={16} /> : <EyeOff size={16} />}
            </button>
          )}
          {audience === 'teacher' && (
            <div className="hidden min-[720px]:block">
            <ShareButton
              open={shareOpen}
              access={shareAccess}
              token={shareTokenState}
              onToggle={() => setShareOpen((open) => !open)}
              onClose={() => setShareOpen(false)}
              onApply={async (access, resetLink) => {
                const data = await updateTeacherBoardShare(initialBoard.id, { access, resetLink });
                setShareAccess(data.shareAccess || 'off');
                setShareTokenState(data.shareToken || null);
              }}
            />
            </div>
          )}
          {!readOnly && (
            <div className="relative">
              <button
                type="button"
                aria-label="Фон и сетка"
                title="Фон и сетка"
                onClick={() => setSurfaceOpen((open) => !open)}
                className="flex h-9 w-9 items-center justify-center rounded-2xl border border-zinc-200/80 bg-white/95 text-zinc-600 shadow-sm hover:bg-zinc-50 min-[720px]:h-8 dark:border-zinc-800 dark:bg-zinc-950/95 dark:text-zinc-300"
              >
                <Grid3x3 size={16} />
              </button>
              {surfaceOpen && (
                <SurfacePanel
                  surface={surface}
                  onChange={applySurface}
                  onClose={() => setSurfaceOpen(false)}
                />
              )}
            </div>
          )}
          <div className="flex items-center rounded-2xl border border-zinc-200/80 bg-white/95 p-1 shadow-sm dark:border-zinc-800 dark:bg-zinc-950/95">
            <IconButton label="Отменить (Ctrl+Z)" disabled={!canUndo} onClick={undo}><Undo2 size={18} /></IconButton>
            <IconButton label="Повторить (Ctrl+Shift+Z)" disabled={!canRedo} onClick={redo}><Redo2 size={18} /></IconButton>
          </div>
          <div className="hidden items-center rounded-2xl border border-zinc-200/80 bg-white/95 p-1 shadow-sm min-[720px]:flex dark:border-zinc-800 dark:bg-zinc-950/95">
            <IconButton label="Уменьшить" onClick={() => cam.zoomBy(1 / 1.2)}><Minus size={18} /></IconButton>
            <button
              ref={zoomLabelRef}
              type="button"
              title="100% (Shift+0)"
              onClick={() => cam.zoomTo(1)}
              className="h-8 w-12 text-center text-xs font-medium tabular-nums text-zinc-600 dark:text-zinc-300"
            >
              {Math.round(camera.zoom * 100)}%
            </button>
            <IconButton label="Увеличить" onClick={() => cam.zoomBy(1.2)}><Plus size={18} /></IconButton>
            <IconButton label="Показать всё (Shift+1)" onClick={fitAll}><Maximize2 size={16} /></IconButton>
          </div>
        </div>
      </div>

      {pagesOpen && (
        <div className="absolute left-2 top-[4.5rem] z-40 flex max-h-[min(70vh,32rem)] w-64 flex-col rounded-2xl border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-800 dark:bg-zinc-950">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-semibold">Страницы</p>
            <button type="button" aria-label="Закрыть" onClick={() => setPagesOpen(false)} className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900">
              <X size={16} />
            </button>
          </div>
          {audience === 'teacher' && (
            <button
              type="button"
              onClick={addPage}
              className="mb-2 rounded-xl bg-zinc-100 px-3 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-200 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
            >
              + Новая страница
            </button>
          )}
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {pages.map((page, index) => (
              <div key={page.id} className={`flex items-center gap-2 rounded-xl px-2 py-1.5 ${page.id === initialBoard.id ? 'bg-sky-50 dark:bg-sky-950/40' : 'hover:bg-zinc-50 dark:hover:bg-zinc-900'}`}>
                {editingPageId === page.id ? (
                  <input
                    autoFocus
                    value={editingPageTitle}
                    aria-label={`Название страницы ${index + 1}`}
                    onChange={(event) => setEditingPageTitle(event.target.value)}
                    onBlur={() => commitPageTitle(page.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                      if (event.key === 'Escape') setEditingPageId(null);
                    }}
                    className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    title="Двойное нажатие меняет название"
                    onClick={() => {
                      window.clearTimeout(pageClickRef.current);
                      pageClickRef.current = window.setTimeout(() => switchPage(page.id), 220);
                    }}
                    onDoubleClick={(event) => {
                      event.preventDefault();
                      window.clearTimeout(pageClickRef.current);
                      beginPageRename(page);
                    }}
                    className="min-w-0 flex-1 truncate text-left text-sm"
                  >
                    <span className="mr-2 text-zinc-500">{page.pageNumber || index + 1}</span>
                    {page.id === initialBoard.id ? title : (page.title || 'Доска')}
                  </button>
                )}
                {audience === 'teacher' && (
                  <button type="button" aria-label="Удалить страницу" onClick={() => removePage(page.id)} className="text-zinc-400 hover:text-red-600">
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-2 z-40 min-[720px]:bottom-3 @max-[1100px]:bottom-[calc(4.75rem+env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-0.5 rounded-2xl border border-zinc-200/80 bg-white/95 p-1 shadow-sm dark:border-zinc-800 dark:bg-zinc-950/95">
          <button
            type="button"
            aria-label="Страницы"
            title="Страницы"
            onClick={() => setPagesOpen((open) => !open)}
            className={`flex h-11 w-11 items-center justify-center rounded-xl min-[720px]:h-9 min-[720px]:w-9 ${pagesOpen ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950' : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-900'}`}
          >
            <Menu size={18} />
          </button>
          <div className="hidden items-center min-[720px]:flex">
            <button
              type="button"
              aria-label="Предыдущая страница"
              onClick={() => switchPage(pages[Math.max(0, pageIndex - 1)].id)}
              className="flex h-9 w-8 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="min-w-12 text-center text-sm font-medium tabular-nums text-zinc-800 dark:text-zinc-100">
              {pageIndex + 1}
              {' / '}
              {pages.length}
            </span>
            <button
              type="button"
              aria-label="Следующая страница"
              onClick={() => switchPage(pages[Math.min(pages.length - 1, pageIndex + 1)].id)}
              className="flex h-9 w-8 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>

      {notice && (
        <div className="pointer-events-auto absolute left-1/2 top-16 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-start gap-2 rounded-xl bg-zinc-900 px-3 py-2 text-xs font-medium text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900">
          <AlertCircle size={14} className="mt-px shrink-0" />
          <span className="min-w-0">{notice}</span>
          <button type="button" aria-label="Закрыть" onClick={() => notify('')} className="-mr-1 shrink-0 opacity-70 hover:opacity-100">
            <X size={14} />
          </button>
        </div>
      )}

      <div className="absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-2 right-2 z-30 flex translate-x-0 flex-col-reverse items-stretch gap-2 min-[720px]:bottom-3 min-[720px]:left-1/2 min-[720px]:right-auto min-[720px]:w-max min-[720px]:-translate-x-1/2 min-[720px]:items-center [@media(min-width:720px)_and_(min-height:760px)]:bottom-auto [@media(min-width:720px)_and_(min-height:760px)]:left-3 [@media(min-width:720px)_and_(min-height:760px)]:top-16 [@media(min-width:720px)_and_(min-height:760px)]:w-auto [@media(min-width:720px)_and_(min-height:760px)]:translate-x-0 [@media(min-width:720px)_and_(min-height:760px)]:flex-col [@media(min-width:720px)_and_(min-height:760px)]:items-start">
        <div className="flex min-w-0 max-w-full flex-row items-center gap-0.5 overflow-x-auto rounded-2xl border border-zinc-200/80 bg-white/95 p-1 shadow-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden dark:border-zinc-800 dark:bg-zinc-950/95 min-[720px]:w-max [@media(min-width:720px)_and_(min-height:760px)]:w-12 [@media(min-width:720px)_and_(min-height:760px)]:max-w-none [@media(min-width:720px)_and_(min-height:760px)]:flex-col [@media(min-width:720px)_and_(min-height:760px)]:overflow-visible [@media(min-width:720px)_and_(min-height:760px)]:p-1.5">
          {TOOLS.filter((item) => !readOnly || item.id === 'select' || item.id === 'hand' || item.id === 'laser').map((item) => {
            const Icon = item.icon;
            const active = tool === item.id;
            const divider = item.id === 'sticky' || item.id === 'image';
            return (
              <div key={item.id} className="flex items-center [@media(min-width:720px)_and_(min-height:760px)]:w-full [@media(min-width:720px)_and_(min-height:760px)]:flex-col">
                {divider && <div className="mx-0.5 h-6 w-px bg-zinc-200 dark:bg-zinc-800 [@media(min-width:720px)_and_(min-height:760px)]:mx-1 [@media(min-width:720px)_and_(min-height:760px)]:my-1 [@media(min-width:720px)_and_(min-height:760px)]:h-px [@media(min-width:720px)_and_(min-height:760px)]:w-6" />}
                <button
                  type="button"
                  title={`${item.label} (${item.hint})`}
                  aria-label={item.label}
                  aria-pressed={active}
                  onClick={() => setTool(item.id)}
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors [@media(min-width:720px)_and_(min-height:760px)]:h-9 [@media(min-width:720px)_and_(min-height:760px)]:w-9 ${active ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950' : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900'}`}
                >
                  <Icon size={18} strokeWidth={1.75} />
                </button>
              </div>
            );
          })}
        </div>
        <StyleTray context={trayContext} style={style} onStyle={setStyle} />
      </div>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={pointerHandlers.onImageFile}
      />
      </div>
      {audience === 'teacher' && (
        <BoardSidePanes
          pane={sidePane}
          kept={keptPanes}
          groupId={initialBoard.groupId ?? null}
          studentIds={sideStudents}
          onTheory={copyTheoryToBoard}
          onTasks={copyTasksToBoard}
        />
      )}
    </div>
  );
}
