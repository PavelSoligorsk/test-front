import { memo, useLayoutEffect, useRef } from 'react';
import { registerObjectNode, unregisterObjectNode } from './invZoom';
import { ink } from './paint/ink';
import { ImageIcon, Lock } from 'lucide-react';
import GeoGebraWidget from './GeoGebraWidget';
import MarkdownBody from './MarkdownBody';
import { TheoryBoardBlock } from '../../shared/ui/TheoryViewer';
import TaskCard from './TaskCard';
import { smoothPath, strokeOutline } from './geometry';
import { SELECTION_COLOR, geogebraApp } from './model';
import { boardImageSrc } from './images';
import { arrowHeadState, figureReactProps, figureTag, isSolid, jointLocal, labelPlace, labelVertices, planeNodes, shapeFigures, shapeHandle, shapeKnobs, solidAnchors } from './shapes';

const HANDLE_POS = {
  nw: { left: 0, top: 0, cursor: 'nwse-resize' },
  ne: { right: 0, top: 0, cursor: 'nesw-resize' },
  sw: { left: 0, bottom: 0, cursor: 'nesw-resize' },
  se: { right: 0, bottom: 0, cursor: 'nwse-resize' },
};

const DEFAULT_FONT = { sticky: 20, shape: 18, text: 22 };
const MAX_FONT = { sticky: 28, shape: 22 };
const MIN_FONT = 10;
const CENTER_PAD = 12;

function counterShift(handle) {
  const x = handle.includes('w') ? '-50%' : '50%';
  const y = handle.includes('n') ? '-50%' : '50%';
  return { x, y };
}

function BoxHandles() {
  return Object.entries(HANDLE_POS).map(([handle, pos]) => {
    const shift = counterShift(handle);
    return (
      <button
        key={handle}
        type="button"
        data-handle={handle}
        aria-label="Изменить размер"
        className="absolute z-20 h-3 w-3 rounded-full border-2 bg-white"
        style={{
          left: pos.left,
          right: pos.right,
          top: pos.top,
          bottom: pos.bottom,
          cursor: pos.cursor,
          borderColor: SELECTION_COLOR,
          transform: `translate(${shift.x}, ${shift.y}) scale(var(--inv-zoom, 1))`,
        }}
      />
    );
  });
}

function fitCentered(el, kind) {
  const box = el.parentElement;
  if (!box) return DEFAULT_FONT[kind];
  const limit = Math.max(16, box.clientHeight - CENTER_PAD * 2);
  const fits = (size) => {
    el.style.fontSize = `${size}px`;
    el.style.height = 'auto';
    return el.scrollHeight <= limit;
  };
  // Самый крупный кегль, при котором текст влезает: бинарный поиск вместо шага в 1px.
  let low = MIN_FONT;
  let high = MAX_FONT[kind] || DEFAULT_FONT[kind];
  if (fits(high)) low = high;
  else {
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (fits(mid)) low = mid;
      else high = mid;
    }
  }
  fits(low);
  el.style.height = `${Math.min(el.scrollHeight, limit)}px`;
  return low;
}

function TextBody({ obj, editing, onChange, onBlur }) {
  const ref = useRef(null);
  const kind = obj.type;
  const centered = kind !== 'text';
  const fontSize = obj.props.fontSize || DEFAULT_FONT[kind];
  const text = obj.props.text || '';
  const ink = kind === 'text' ? (obj.props.color || '#18181b') : '';
  const tone = ink ? '' : 'text-zinc-900';
  const placeholder = kind === 'sticky' ? 'Стикер' : kind === 'text' ? 'Текст' : '';

  useLayoutEffect(() => {
    const el = ref.current;
    if (!editing || !el) return;
    if (centered) fitCentered(el, kind);
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing, centered, kind]);

  function handleChange(event) {
    const el = event.target;
    if (centered) {
      onChange(obj.id, el.value, { fontSize: fitCentered(el, kind) });
      return;
    }
    el.style.height = 'auto';
    const height = el.scrollHeight;
    el.style.height = '';
    onChange(obj.id, el.value, { height });
  }

  if (editing) {
    const textarea = (
      <textarea
        ref={ref}
        rows={1}
        value={text}
        onChange={handleChange}
        onBlur={() => onBlur(obj.id)}
        onPointerDown={(event) => event.stopPropagation()}
        placeholder={placeholder}
        className={`resize-none overflow-hidden bg-transparent leading-snug outline-none placeholder:text-zinc-500/70 ${tone} ${centered ? 'w-full p-0 text-center' : 'h-full w-full p-2'}`}
        style={{ fontSize, ...(ink ? { color: ink } : {}) }}
      />
    );
    if (!centered) return textarea;
    return (
      <div className="absolute inset-0 flex items-center justify-center" style={{ padding: CENTER_PAD }}>
        {textarea}
      </div>
    );
  }

  if (!text && !placeholder) return null;
  if (centered) {
    return (
      <div
        className={`absolute inset-0 flex items-center justify-center overflow-hidden whitespace-pre-wrap break-words text-center leading-snug ${tone} ${text ? '' : 'text-zinc-500/70'}`}
        style={{ fontSize, padding: CENTER_PAD, ...(ink ? { color: ink } : {}) }}
      >
        {text || placeholder}
      </div>
    );
  }
  return (
    <div
      className={`h-full w-full overflow-hidden whitespace-pre-wrap break-words p-2 leading-snug ${tone} ${text ? '' : 'text-zinc-500/70'}`}
      style={{ fontSize, ...(ink ? { color: ink } : {}) }}
    >
      {text || placeholder}
    </div>
  );
}

function ShapeBody({ obj }) {
  const paint = {
    fill: obj.props.fill || '#ffffff',
    stroke: obj.props.stroke || '#18181b',
    dashed: obj.props.dashed,
  };
  return (
    <svg data-shape="true" className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
      {shapeFigures(obj.props.shape, obj.props.depth, obj.props).map((fig, index) => {
        const Tag = figureTag(fig);
        return <Tag key={index} {...figureReactProps(fig, paint)} />;
      })}
    </svg>
  );
}

function polylineLocals(obj) {
  if (Array.isArray(obj.props.points) && obj.props.points.length >= 2) return obj.props.points;
  return planeNodes('polyline', obj.props) || [];
}

function RoundPoint({ id, x, y, unit = '%' }) {
  return (
    <span
      data-point={id}
      className="pointer-events-none absolute z-10 h-[5px] w-[5px] rounded-full bg-black"
      style={{
        left: unit === '%' ? `${x}%` : `${x}px`,
        top: unit === '%' ? `${y}%` : `${y}px`,
        transform: 'translate(-50%, -50%)',
      }}
    />
  );
}

function LetterMark({ name, x, y }) {
  const place = labelPlace(name);
  return (
    <span
      className="pointer-events-none absolute z-40 whitespace-nowrap font-semibold leading-none text-zinc-950"
      style={{
        left: x,
        top: y,
        fontSize: place.size,
        transform: `translate(${place.dx}px, ${place.dy}px)`,
        transformOrigin: '0 0',
      }}
    >
      {name.letter}
      {name.sub ? <sub className="text-[0.72em]">{name.sub}</sub> : null}
    </span>
  );
}

function StrokeOutline({ obj }) {
  const box = strokeOutline(obj);
  return (
    <div
      data-outline={1}
      className="pointer-events-none absolute rounded-sm"
      style={{
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        outline: `calc(1px * var(--inv-zoom, 1)) dashed ${SELECTION_COLOR}`,
      }}
    />
  );
}

function DrawStroke({ obj }) {
  const pathRef = useRef(null);
  useLayoutEffect(() => {
    ink.attach(obj.id, pathRef.current, obj.props);
    return () => ink.cancel(obj.id);
  }, [obj.id]);
  return (
    <svg width={obj.w} height={obj.h} className="block overflow-visible">
      <path
        ref={pathRef}
        d={smoothPath(obj.props.points || [])}
        fill="none"
        stroke={obj.props.color || '#18181b'}
        strokeWidth={obj.props.width || 2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BoardObject({
  obj,
  selected,
  handles,
  editing,
  onChangeText,
  onBlurText,
  onToggleGeo,
  onGeoReady,
  onGeoChange,
  onGeoLayout,
  onGeoControls,
  onGeoCamera,
  onGeoCamBind,
  onGeoMove,
  onGeoMoveBind,
  onGeoInput,
  onGeoInputBind,
  onMeasure,
  onPractice,
  onPracticeDraft,
  onGradePractice,
  onResetPractice,
  onShowSolution,
  teacher,
  selfId,
  incoming,
  lockedBy,
}) {
  const locked = Boolean(obj.props?.locked);
  const box = obj.type === 'sticky' || obj.type === 'text' || obj.type === 'shape' || obj.type === 'geogebra' || obj.type === 'image' || obj.type === 'task';
  const interactiveGeo = obj.type === 'geogebra' && editing;
  const geoApp = obj.type === 'geogebra' ? geogebraApp(obj.props.appName) : null;
  const appletBase64 = obj.type === 'geogebra' ? (obj.props.ggbBase64 || '') : '';
  const imageSrc = obj.type === 'image' ? boardImageSrc(obj.props) : '';
  const markdown = obj.type === 'text' && obj.props.format === 'markdown';
  const theoryBlock = obj.type === 'text' && obj.props.format === 'theory' ? obj.props.theoryBlock : null;
  const outlineWidth = handles ? 2 : 1.5;
  const heads = obj.type === 'arrow' ? arrowHeadState(obj.props) : null;
  const knobs = obj.type === 'shape' ? shapeKnobs(obj.props.shape, obj.props) : [];
  const anchors = obj.type === 'shape' ? solidAnchors(obj.props.shape, obj.props.depth, obj.props) : null;
  const showDepth = obj.type === 'shape' && isSolid(obj.props.shape) && !(obj.props.shape === 'pyramid3' && Array.isArray(obj.props.base));
  const rootRef = useRef(null);

  useLayoutEffect(() => {
    registerObjectNode(obj.id, rootRef.current);
    return () => unregisterObjectNode(obj.id);
  }, [obj.id]);

  return (
    <div
      ref={rootRef}
      data-object={obj.id}
      className="absolute"
      style={{ left: obj.x, top: obj.y, width: obj.w, height: obj.h }}
    >
      {obj.type === 'sticky' && (
        <div className="absolute inset-0 rounded-[3px] shadow-[0_2px_6px_rgba(0,0,0,0.18)]" style={{ background: obj.props.color || '#fde68a' }}>
          <TextBody obj={obj} editing={editing} onChange={onChangeText} onBlur={onBlurText} />
        </div>
      )}

      {obj.type === 'text' && (
        theoryBlock
          ? <TheoryBoardBlock block={theoryBlock} onMeasure={(height) => onMeasure?.(obj.id, height)} />
          : markdown
            ? <MarkdownBody text={obj.props.text} fontSize={obj.props.fontSize || 22} onMeasure={(height) => onMeasure?.(obj.id, height)} />
            : <TextBody obj={obj} editing={editing} onChange={onChangeText} onBlur={onBlurText} />
      )}

      {obj.type === 'task' && (
        <TaskCard
          obj={obj}
          teacher={teacher}
          selfId={selfId}
          onPractice={onPractice}
          onPracticeDraft={onPracticeDraft}
          onGradePractice={onGradePractice}
          onResetPractice={onResetPractice}
          onShowSolution={onShowSolution}
          onMeasure={(height) => onMeasure?.(obj.id, height)}
        />
      )}

      {obj.type === 'shape' && (
        <>
          <ShapeBody obj={obj} />
          {[...(obj.props.joints || []), ...(incoming || [])].map((joint) => {
            const [x, y] = jointLocal(obj, joint);
            return <RoundPoint key={joint.id} id={joint.id} x={x} y={y} />;
          })}
          {obj.props.shape === 'polyline' && !obj.props.closed && !(selected && handles) && polylineLocals(obj).map((point, index) => (
            <RoundPoint key={`v${index}`} id={`v${index}`} x={point[0]} y={point[1]} />
          ))}
          {selected && handles && !locked && obj.props.shape === 'polyline' && polylineLocals(obj).map((point, index) => (
            <span
              key={`poly-${index}`}
              data-handle={`poly-${index}`}
              className="absolute z-30 h-2 w-2 rounded-full bg-black"
              style={{
                left: `${point[0]}%`,
                top: `${point[1]}%`,
                transform: 'translate(-50%, -50%) scale(var(--inv-zoom, 1))',
                cursor: 'grab',
              }}
            />
          ))}
          {(labelVertices(obj) || []).map((point, index) => {
            const name = obj.props.names?.[index];
            if (!name?.letter) return null;
            return (
              <LetterMark
                key={`name-${index}`}
                name={name}
                x={`${point[0]}%`}
                y={`${point[1]}%`}
              />
            );
          })}
          <TextBody obj={obj} editing={editing} onChange={onChangeText} onBlur={onBlurText} />
        </>
      )}

      {obj.type === 'point' && (
        <>
          <span className="absolute left-0 top-0 z-10 h-[5px] w-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-black" />
          {obj.props.letter && (
            <LetterMark name={obj.props} x="0" y="0" />
          )}
        </>
      )}

      {obj.type === 'arrow' && (
        <svg width={obj.w} height={obj.h} className="overflow-visible">
          {(heads.headStart || heads.headEnd) && (
            <defs>
              {heads.headEnd && (
                <marker id={`arrowhead-${obj.id}`} markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
                  <path d="M0,0 L7,3 L0,6 Z" fill={obj.props.color || '#18181b'} />
                </marker>
              )}
              {heads.headStart && (
                <marker id={`arrowhead-start-${obj.id}`} markerWidth="8" markerHeight="8" refX="1" refY="3" orient="auto-start-reverse">
                  <path d="M0,0 L7,3 L0,6 Z" fill={obj.props.color || '#18181b'} />
                </marker>
              )}
            </defs>
          )}
          <line
            x1={obj.props.x1}
            y1={obj.props.y1}
            x2={obj.props.x2}
            y2={obj.props.y2}
            stroke={obj.props.color || '#18181b'}
            strokeWidth={obj.props.width || 2}
            strokeLinecap="round"
            strokeDasharray={obj.props.dashed ? `${(obj.props.width || 2) * 2.4} ${(obj.props.width || 2) * 1.6}` : undefined}
            markerStart={heads.headStart ? `url(#arrowhead-start-${obj.id})` : undefined}
            markerEnd={heads.headEnd ? `url(#arrowhead-${obj.id})` : undefined}
          />
        </svg>
      )}
      {obj.type === 'arrow' && [...(obj.props.joints || []), ...(incoming || [])].map((joint) => (
        <RoundPoint
          key={joint.id}
          id={joint.id}
          unit="px"
          x={obj.props.x1 + (obj.props.x2 - obj.props.x1) * (Number(joint.t) || 0)}
          y={obj.props.y1 + (obj.props.y2 - obj.props.y1) * (Number(joint.t) || 0)}
        />
      ))}

      {obj.type === 'draw' && <DrawStroke obj={obj} />}

      {obj.type === 'image' && (
        <div className="relative h-full w-full overflow-hidden rounded-sm bg-zinc-50 dark:bg-zinc-900">
          {imageSrc ? (
            <img
              src={imageSrc}
              alt={obj.props.name || 'Изображение'}
              draggable={false}
              className="absolute inset-0 h-full w-full object-contain"
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-1 border border-dashed border-zinc-300 px-3 text-center dark:border-zinc-700">
              <ImageIcon size={22} className="text-zinc-400" />
              <span className="text-sm font-semibold text-zinc-700 dark:text-zinc-200">Изображение</span>
              <span className="text-[11px] text-zinc-400">Файл появится с сервера</span>
            </div>
          )}
        </div>
      )}

      {obj.type === 'geogebra' && (
        <div className={`flex h-full flex-col overflow-visible rounded-lg border bg-white shadow-md ${interactiveGeo ? 'border-blue-500' : 'border-zinc-200'}`}>
          <div data-chrome="true" className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-2.5">
            <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
              {geoApp?.title || 'Планиметрия'}
            </span>
            {!locked && lockedBy && !interactiveGeo && (
              <span className="truncate rounded-md bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-800">
                Чертит {lockedBy}
              </span>
            )}
            {!locked && !(lockedBy && !interactiveGeo) && (
              <button
                type="button"
                data-chrome="true"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleGeo(obj.id);
                }}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold ${interactiveGeo ? 'bg-blue-600 text-white' : 'bg-zinc-900 text-white'}`}
              >
                {interactiveGeo ? 'Двигать' : 'Чертить'}
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1">
            <GeoGebraWidget
              appletId={`ggb${obj.id.replace(/-/g, '')}`}
              appName={geoApp?.id || 'geometry'}
              width={Math.max(40, Math.round(obj.w - 2))}
              height={Math.max(40, Math.round(obj.h - 38))}
              ggbBase64={appletBase64}
              ggbXml={obj.props.ggbXml || ''}
              ggbPerspective={obj.props.ggbPerspective || ''}
              ggbView={obj.props.ggbView || null}
              ggbLayout={obj.props.ggbLayout || ''}
              ggbMenu={obj.props.ggbMenu || ''}
              setup={obj.props.setup || ''}
              materialId={obj.props.materialId || ''}
              controls={obj.props.controls || []}
              texts={obj.props.texts || []}
              interactive={interactiveGeo}
              boardObjectId={obj.id}
              onCamera={(wire) => onGeoCamera?.(obj.id, wire)}
              onCamBind={onGeoCamBind}
              onMove={(body) => onGeoMove?.(obj.id, body)}
              onMoveBind={onGeoMoveBind}
              onInput={(body) => onGeoInput?.(obj.id, body)}
              onInputBind={onGeoInputBind}
              onReady={(api) => onGeoReady(obj.id, api)}
              onConstructionChange={(info) => onGeoChange(obj.id, info)}
              onLayoutChange={() => onGeoLayout?.(obj.id)}
              onControls={locked ? undefined : (controls) => onGeoControls?.(obj.id, controls)}
            />
          </div>
        </div>
      )}

      {selected && obj.type !== 'arrow' && obj.type !== 'draw' && (
        <div
          data-outline={outlineWidth}
          className="pointer-events-none absolute inset-0"
          style={{
            outline: `calc(${outlineWidth}px * var(--inv-zoom, 1)) solid ${interactiveGeo ? '#2563eb' : SELECTION_COLOR}`,
          }}
        />
      )}

      {selected && obj.type === 'draw' && (
        <StrokeOutline obj={obj} />
      )}

      {selected && handles && box && !interactiveGeo && !locked && <BoxHandles />}

      {selected && handles && !locked && knobs.length > 0 && (
        <>
          {knobs.some((knob) => knob.y < 50) && (
            <span className="pointer-events-none absolute h-px bg-zinc-300" style={{ left: '8%', width: '84%', top: '6%' }} />
          )}
          {knobs.some((knob) => knob.y > 50) && (
            <span className="pointer-events-none absolute h-px bg-zinc-300" style={{ left: '8%', width: '84%', top: '94%' }} />
          )}
          {knobs.map((knob) => (
            <span
              key={knob.key}
              data-handle={knob.key}
              aria-label={knob.key === 'skew' ? 'Вершина' : knob.key === 'spin' ? 'Поворот' : knob.key === 'lean' ? 'Наклон' : 'Основание'}
              className="absolute z-30 h-3 w-3 rounded-full border-2 border-white bg-[#4262ff]"
              style={{
                left: `${knob.x}%`,
                top: `${knob.y}%`,
                transform: 'translate(-50%, -50%) scale(var(--inv-zoom, 1))',
                cursor: 'ew-resize',
              }}
            />
          ))}
        </>
      )}

      {selected && handles && !locked && anchors?.base && anchors.base.map((point, index) => (
        <span
          key={`base-${index}`}
          data-handle={`base-${index}`}
          className="absolute z-30 h-2 w-2 rounded-full bg-black"
          style={{
            left: `${point[0]}%`,
            top: `${point[1]}%`,
            transform: 'translate(-50%, -50%) scale(var(--inv-zoom, 1))',
            cursor: 'grab',
          }}
        />
      ))}

      {selected && handles && !locked && anchors?.apex && (
        <span
          data-handle="apex"
          aria-label="Высота"
          title="Высота"
          className="absolute z-30 h-3 w-3 rounded-full border-2 border-white bg-[#4262ff]"
          style={{
            left: `${anchors.apex[0]}%`,
            top: `${anchors.apex[1]}%`,
            transform: 'translate(-50%, -50%) scale(var(--inv-zoom, 1))',
            cursor: 'grab',
          }}
        />
      )}

      {selected && handles && !locked && showDepth && (
        <span
          data-handle="depth"
          aria-label="Глубина"
          title="Глубина"
          className="absolute z-30 h-3 w-3 border-2 border-amber-600 bg-amber-400"
          style={{
            left: `${shapeHandle(obj.props.shape, obj.props.depth, obj.props).x}%`,
            top: `${shapeHandle(obj.props.shape, obj.props.depth, obj.props).y}%`,
            transform: 'translate(-50%, -50%) rotate(45deg) scale(var(--inv-zoom, 1))',
            cursor: 'grab',
          }}
        />
      )}

      {selected && handles && !locked && obj.type === 'arrow' && (
        <>
          <span
            data-handle="start"
            className="absolute z-20 h-3 w-3 rounded-full border-2 bg-white"
            style={{
              left: obj.props.x1,
              top: obj.props.y1,
              borderColor: SELECTION_COLOR,
              transform: 'translate(-50%, -50%) scale(var(--inv-zoom, 1))',
              cursor: 'crosshair',
            }}
          />
          <span
            data-handle="end"
            className="absolute z-20 h-3 w-3 rounded-full border-2 bg-white"
            style={{
              left: obj.props.x2,
              top: obj.props.y2,
              borderColor: SELECTION_COLOR,
              transform: 'translate(-50%, -50%) scale(var(--inv-zoom, 1))',
              cursor: 'crosshair',
            }}
          />
        </>
      )}

      {selected && locked && (
        <span
          data-counter-scale="true"
          className="pointer-events-none absolute bottom-full right-0 mb-1 inline-flex items-center gap-1 rounded-md bg-zinc-900 px-1.5 py-0.5 text-[10px] font-semibold text-white"
          style={{ transform: 'scale(var(--inv-zoom, 1))', transformOrigin: 'bottom right' }}
        >
          <Lock size={10} />
          Закреплено
        </span>
      )}
    </div>
  );
}

export default memo(BoardObject, (prev, next) => (
  prev.obj === next.obj
  && prev.selected === next.selected
  && prev.handles === next.handles
  && prev.editing === next.editing
  && prev.incomingKey === next.incomingKey
  && prev.lockedBy === next.lockedBy
));
