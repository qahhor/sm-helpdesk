'use client';

import { ArrowUpRight, Grid3x3, Hash, Square, Undo2, type LucideIcon } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState, type ClipboardEvent, type PointerEvent } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/components/dialog';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { cn } from '@/ui/cn';
import { arrowHead, blurCell, drawOrder, IMAGE_TYPES, isMeaningful, loadImageFile, type MarkupTool, nextNumber, type Point, rectOf, type Shape, strokeOf } from './markup';

// Снимок экрана для шага решения (UX-W-03; план M5, задача 3): вставка из буфера или выбор файла, разметка своим
// компонентом на холсте (стрелка, рамка, номер шага, размытие области), без сторонних пакетов. Итог в полном
// размере снимка уходит PNG через загрузку страницы (хранилище и антивирус); окно закрывается, когда файл проверен.
// Цвета берутся из токенов оформления (переменные CSS), а не числами в коде. Грузится вместе с редактором, отдельно
// от первого экрана рабочего места.

export type ScreenshotLabels = {
  title: string;
  description: string;
  close: string;
  pasteHint: string;
  chooseFile: string;
  tools: string;
  arrow: string;
  frame: string;
  number: string;
  blur: string;
  undo: string;
  alt: string;
  altHint: string;
  insert: string;
  uploading: string;
  failed: string;
  notImage: string;
  canvas: string;
  /** Поиск персональных данных на снимке (веха K1, задача 8): found содержит {kinds}; kinds: подписи видов находок. */
  ocr?: { checking: string; found: string; hint: string; blur: string; keep: string; kinds: Record<string, string> };
  /** Выбор из медиатеки (веха K1, задача 4): кнопка и возврат к загрузке. */
  library?: { open: string; back: string };
};

/** Находка на снимке: вид и прямоугольник в долях стороны снимка (без распознанного текста). */
export type ScreenshotFinding = { kind: string; box: { x: number; y: number; w: number; h: number } };

/** Размытие найденных мест: прямоугольники долей стороны в точках холста (веха K1, задача 8). */
export function blurShapes(findings: readonly ScreenshotFinding[], size: { width: number; height: number }): Shape[] {
  // Запас по краям, чтобы рамка распознавания не оставила край цифр.
  const pad = Math.max(2, Math.round(Math.min(size.width, size.height) / 200));
  return findings.map(({ box }) => ({
    kind: 'blur' as const,
    from: { x: box.x * size.width - pad, y: box.y * size.height - pad },
    to: { x: (box.x + box.w) * size.width + pad, y: (box.y + box.h) * size.height + pad },
  }));
}

/** Загрузка готового PNG страницей: возвращает проверенный файл решения или код ошибки. */
export type UploadImage = (blob: Blob, fileName: string) => Promise<{ fileId: string } | { error: string }>;

const TOOLS: { key: MarkupTool; icon: LucideIcon }[] = [
  { key: 'arrow', icon: ArrowUpRight },
  { key: 'frame', icon: Square },
  { key: 'number', icon: Hash },
  { key: 'blur', icon: Grid3x3 },
];

function cssColor(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function render(canvas: HTMLCanvasElement, image: HTMLImageElement, shapes: readonly Shape[]) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { width, height } = canvas;
  const stroke = strokeOf(width);
  const accent = cssColor('--color-destructive');
  const badge = cssColor('--color-primary');
  const badgeText = cssColor('--color-primary-foreground');
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(image, 0, 0, width, height);
  for (const shape of drawOrder(shapes)) {
    if (shape.kind === 'blur') {
      // Область заменяется крупными квадратами: уменьшенная копия растягивается без сглаживания.
      const rect = rectOf(shape.from, shape.to, canvas);
      if (rect.width < 1 || rect.height < 1) continue;
      const cell = blurCell(rect);
      const small = document.createElement('canvas');
      small.width = Math.max(1, Math.ceil(rect.width / cell));
      small.height = Math.max(1, Math.ceil(rect.height / cell));
      small.getContext('2d')?.drawImage(canvas, rect.x, rect.y, rect.width, rect.height, 0, 0, small.width, small.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(small, 0, 0, small.width, small.height, rect.x, rect.y, rect.width, rect.height);
      ctx.imageSmoothingEnabled = true;
      continue;
    }
    ctx.lineWidth = stroke;
    ctx.strokeStyle = accent;
    ctx.fillStyle = accent;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (shape.kind === 'frame') {
      const rect = rectOf(shape.from, shape.to, canvas);
      ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    } else if (shape.kind === 'arrow') {
      const [left, right] = arrowHead(shape.from, shape.to, stroke);
      ctx.beginPath();
      ctx.moveTo(shape.from.x, shape.from.y);
      ctx.lineTo(shape.to.x, shape.to.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(shape.to.x, shape.to.y);
      ctx.lineTo(left.x, left.y);
      ctx.lineTo(right.x, right.y);
      ctx.closePath();
      ctx.fill();
    } else {
      const radius = stroke * 4;
      ctx.beginPath();
      ctx.arc(shape.at.x, shape.at.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = badge;
      ctx.fill();
      ctx.fillStyle = badgeText;
      ctx.font = `600 ${Math.round(radius * 1.2)}px ${cssColor('--font-sans') || 'sans-serif'}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(shape.value), shape.at.x, shape.at.y);
    }
  }
}

export function ScreenshotMarkup({
  open,
  initialImage,
  labels,
  upload,
  onDone,
  inspect,
  markReplaced,
  library,
}: {
  open: boolean;
  /** Снимок, уже вставленный из буфера в текст: окно сразу открывается с ним. */
  initialImage: HTMLImageElement | null;
  labels: ScreenshotLabels;
  upload: UploadImage;
  /** Итог окна: проверенный файл с подписью или null (окно закрыли). */
  onDone: (result: { fileId: string; alt: string } | null) => void;
  /** Находки персональных данных на загруженном снимке (веха K1, задача 8); нет: окно сразу вставляет снимок. */
  inspect?: (fileId: string) => Promise<ScreenshotFinding[]>;
  /** Размытая копия заменила снимок с находкой: исходный уберёт уборка. */
  markReplaced?: (original: string, replacement: string) => Promise<void>;
  /** Выбор готового изображения из медиатеки (веха K1, задача 4). */
  library?: (pick: (result: { fileId: string; alt: string }) => void) => ReactNode;
}) {
  const [image, setImage] = useState<HTMLImageElement | null>(initialImage);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [tool, setTool] = useState<MarkupTool>('arrow');
  const [alt, setAlt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [found, setFound] = useState<{ fileId: string; findings: ScreenshotFinding[] } | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const start = useRef<Point | null>(null);

  const load = useCallback(
    async (file: File | Blob | null | undefined) => {
      if (!file) return;
      const img = await loadImageFile(file);
      setError(img ? null : labels.notImage);
      if (!img) return;
      setImage(img);
      setShapes([]);
      setFound(null);
    },
    [labels.notImage],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    render(canvas, image, draft ? [...shapes, draft] : shapes);
  }, [image, shapes, draft]);

  const pointOf = (event: PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = event.currentTarget;
    const box = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) / box.width) * canvas.width,
      y: ((event.clientY - box.top) / box.height) * canvas.height,
    };
  };
  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    const at = pointOf(event);
    if (tool === 'number') {
      setShapes((list) => [...list, { kind: 'number', at, value: nextNumber(list) }]);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = at;
    setDraft({ kind: tool, from: at, to: at });
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!start.current || tool === 'number') return;
    setDraft({ kind: tool, from: start.current, to: pointOf(event) });
  };
  const onPointerUp = () => {
    const canvas = canvasRef.current;
    if (draft && canvas && isMeaningful(draft, strokeOf(canvas.width))) setShapes((list) => [...list, draft]);
    start.current = null;
    setDraft(null);
  };
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const file = [...event.clipboardData.files].find((item) => item.type.startsWith('image/'));
    if (!file) return;
    event.preventDefault();
    void load(file);
  };

  /** Текущий холст в PNG и загрузка; extra: фигуры, которые нужно нарисовать сразу (размытие найденного). */
  const uploadCanvas = async (extra: Shape[] = []) => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return null;
    if (extra.length > 0) render(canvas, image, [...shapes, ...extra]);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    const result = blob ? await upload(blob, 'screenshot.png').catch(() => ({ error: 'network' })) : { error: 'invalid_input' };
    return 'error' in result ? null : result.fileId;
  };

  const insert = async () => {
    if (!canvasRef.current || !image) return;
    setBusy(true);
    setError(null);
    const fileId = await uploadCanvas();
    if (!fileId) {
      setBusy(false);
      setError(labels.failed);
      return;
    }
    // Поиск персональных данных идёт после антивируса в фоновом процессе: окно ждёт итога и предлагает размыть.
    if (inspect) {
      setChecking(true);
      const findings = await inspect(fileId).catch(() => []);
      setChecking(false);
      if (findings.length > 0) {
        setBusy(false);
        setFound({ fileId, findings });
        return;
      }
    }
    setBusy(false);
    onDone({ fileId, alt: alt.trim() });
  };

  /** Одна кнопка: найденные места размываются, размытая копия загружается новым изображением и вставляется. */
  const blurAndInsert = async () => {
    const canvas = canvasRef.current;
    if (!found || !canvas) return;
    setBusy(true);
    setError(null);
    const extra = blurShapes(found.findings, canvas);
    setShapes((list) => [...list, ...extra]);
    const fileId = await uploadCanvas(extra);
    if (!fileId) {
      setBusy(false);
      setError(labels.failed);
      return;
    }
    await markReplaced?.(found.fileId, fileId).catch(() => undefined);
    setBusy(false);
    onDone({ fileId, alt: alt.trim() });
  };

  const kinds = found ? [...new Set(found.findings.map((f) => labels.ocr?.kinds[f.kind] ?? f.kind))].join(', ') : '';

  return (
    <Dialog open={open} onOpenChange={(value) => !value && !busy && onDone(null)}>
      <DialogContent closeLabel={labels.close} className="max-w-4xl" onPaste={onPaste}>
        <DialogTitle>{labels.title}</DialogTitle>
        <DialogDescription>{labels.description}</DialogDescription>
        {error && <Alert tone="danger">{error}</Alert>}
        {library && labels.library && (
          <Button type="button" variant="secondary" size="small" className="self-start" onClick={() => setBrowsing((value) => !value)} aria-expanded={browsing}>
            {browsing ? labels.library.back : labels.library.open}
          </Button>
        )}
        {browsing && library ? (
          library((result) => onDone(result))
        ) : !image ? (
          <div className="flex flex-col items-center gap-3 rounded-card border border-dashed border-border p-6 text-center" data-testid="screenshot-drop">
            <p className="text-secondary-foreground">{labels.pasteHint}</p>
            <label className="cursor-pointer font-semibold text-link underline-offset-2 hover:underline">
              {labels.chooseFile}
              <input type="file" accept={IMAGE_TYPES.join(',')} className="sr-only" onChange={(event) => void load(event.target.files?.[0])} />
            </label>
          </div>
        ) : (
          <>
            <div role="toolbar" aria-label={labels.tools} className="flex flex-wrap items-center gap-1">
              {TOOLS.map(({ key, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={tool === key}
                  onClick={() => setTool(key)}
                  className={cn(
                    'inline-flex h-control-small items-center gap-1 rounded-control px-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                    tool === key && 'bg-selected text-selected-foreground',
                  )}
                >
                  <Icon className="size-4" aria-hidden="true" />
                  {labels[key]}
                </button>
              ))}
              <Button type="button" variant="secondary" size="small" onClick={() => setShapes((list) => list.slice(0, -1))} disabled={shapes.length === 0}>
                <Undo2 className="size-4" aria-hidden="true" />
                {labels.undo}
              </Button>
            </div>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={labels.canvas}
              data-shapes={shapes.length}
              className="w-full touch-none rounded-control border border-border"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            />
            <div className="flex flex-col gap-1">
              <Label htmlFor="screenshot-alt">{labels.alt}</Label>
              <Input id="screenshot-alt" value={alt} maxLength={300} onChange={(event) => setAlt(event.target.value)} aria-describedby="screenshot-alt-hint" />
              <p id="screenshot-alt-hint" className="text-sm text-secondary-foreground">
                {labels.altHint}
              </p>
            </div>
            {checking && labels.ocr && <p role="status">{labels.ocr.checking}</p>}
            {found && labels.ocr ? (
              <div className="flex flex-col gap-3" data-testid="screenshot-pii">
                <Alert tone="danger">{labels.ocr.found.replace('{kinds}', kinds)}</Alert>
                <p className="text-sm text-secondary-foreground">{labels.ocr.hint}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={blurAndInsert} disabled={busy}>
                    {busy ? labels.uploading : labels.ocr.blur}
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => found && onDone({ fileId: found.fileId, alt: alt.trim() })} disabled={busy}>
                    {labels.ocr.keep}
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" className="self-start" onClick={insert} disabled={busy}>
                {busy ? labels.uploading : labels.insert}
              </Button>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
