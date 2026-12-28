// 浮动小窗几何纯函数（0.4.0）：位置/大小夹取、拖动、缩放、
// 贴选区打开、持久化状态清洗。不依赖 Obsidian API，可直接单测。
import { isRecord } from "./session";

/** 浮窗位置与大小（CSS px，相对所在窗口视口） */
export interface FloatingRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** 持久化的浮窗状态（data.json 独立 `panel` 键） */
export interface FloatingPanelState extends FloatingRect {
	minimized: boolean;
}

export interface ViewportSize {
	width: number;
	height: number;
}

export const FLOAT_DEFAULT_WIDTH = 420;
export const FLOAT_DEFAULT_HEIGHT = 560;
export const FLOAT_MIN_WIDTH = 320;
export const FLOAT_MIN_HEIGHT = 360;
/** 浮窗与视口边缘的最小留白 */
export const FLOAT_MARGIN = 8;

function finiteOr(v: unknown, fallback: number): number {
	return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function clamp(v: number, min: number, max: number): number {
	return Math.min(Math.max(v, min), Math.max(min, max));
}

/**
 * 把浮窗矩形夹回视口内：宽高先夹到 [最小值, 视口-边距]，
 * 视口比最小尺寸还小时以视口为准（小窗不溢出）；位置夹到
 * 标题栏始终可见可拖的范围。返回值取整，避免亚像素抖动落盘。
 */
export function clampFloatingRect(
	rect: FloatingRect,
	viewport: ViewportSize
): FloatingRect {
	const maxW = Math.max(1, viewport.width - FLOAT_MARGIN * 2);
	const maxH = Math.max(1, viewport.height - FLOAT_MARGIN * 2);
	const width = clamp(rect.width, Math.min(FLOAT_MIN_WIDTH, maxW), maxW);
	const height = clamp(rect.height, Math.min(FLOAT_MIN_HEIGHT, maxH), maxH);
	return {
		x: Math.round(
			clamp(rect.x, FLOAT_MARGIN, viewport.width - width - FLOAT_MARGIN)
		),
		y: Math.round(
			clamp(rect.y, FLOAT_MARGIN, viewport.height - height - FLOAT_MARGIN)
		),
		width: Math.round(width),
		height: Math.round(height),
	};
}

/** 拖动标题栏：起点矩形 + 指针位移，再夹回视口（拖出屏幕也拽得回来） */
export function dragFloatingRect(
	start: FloatingRect,
	dx: number,
	dy: number,
	viewport: ViewportSize
): FloatingRect {
	return clampFloatingRect(
		{ ...start, x: start.x + dx, y: start.y + dy },
		viewport
	);
}

/** 八向缩放方向：四边 + 四角 */
export type ResizeDirection =
	| "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const RESIZE_DIRECTIONS: ResizeDirection[] = [
	"n", "s", "e", "w", "ne", "nw", "se", "sw",
];

/**
 * 八向拖边/拖角缩放（0.4.2）：拖哪条边哪条边动，对边锚定不动；
 * 最小尺寸与视口边距都夹，拖过头不翻转、不溢出。
 */
export function resizeFloatingRectDir(
	start: FloatingRect,
	dir: ResizeDirection,
	dx: number,
	dy: number,
	viewport: ViewportSize
): FloatingRect {
	let left = start.x;
	let right = start.x + start.width;
	let top = start.y;
	let bottom = start.y + start.height;
	if (dir.includes("e")) right += dx;
	if (dir.includes("w")) left += dx;
	if (dir.includes("s")) bottom += dy;
	if (dir.includes("n")) top += dy;
	const minW = Math.min(FLOAT_MIN_WIDTH, Math.max(1, viewport.width - FLOAT_MARGIN * 2));
	const minH = Math.min(FLOAT_MIN_HEIGHT, Math.max(1, viewport.height - FLOAT_MARGIN * 2));
	// 移动边先夹进视口，再按最小尺寸回收（锚定边不动，回收量不越过锚定边）
	if (dir.includes("e")) right = clamp(right, left + minW, viewport.width - FLOAT_MARGIN);
	if (dir.includes("w")) left = clamp(left, FLOAT_MARGIN, right - minW);
	if (dir.includes("s")) bottom = clamp(bottom, top + minH, viewport.height - FLOAT_MARGIN);
	if (dir.includes("n")) top = clamp(top, FLOAT_MARGIN, bottom - minH);
	return {
		x: Math.round(left),
		y: Math.round(top),
		width: Math.round(right - left),
		height: Math.round(bottom - top),
	};
}

/** 拖右下角缩放（旧入口，= se 向） */
export function resizeFloatingRect(
	start: FloatingRect,
	dx: number,
	dy: number,
	viewport: ViewportSize
): FloatingRect {
	return resizeFloatingRectDir(start, "se", dx, dy, viewport);
}

/**
 * 首次打开贴选区放置：优先选区下方左对齐，放不下翻到上方，
 * 再不行靠视口底部；横向与选区左缘对齐并夹回视口。
 */
export function placeNearSelection(
	anchor: { left: number; top: number; bottom: number },
	size: { width: number; height: number },
	viewport: ViewportSize
): FloatingRect {
	const below = anchor.bottom + 10;
	const above = anchor.top - size.height - 10;
	const y =
		below + size.height <= viewport.height - FLOAT_MARGIN
			? below
			: above >= FLOAT_MARGIN
				? above
				: viewport.height - size.height - FLOAT_MARGIN;
	return clampFloatingRect(
		{ x: anchor.left, y, width: size.width, height: size.height },
		viewport
	);
}

/** 无历史位置时的默认落点：视口右中（不挡左侧大纲、不贴边） */
export function defaultFloatingRect(viewport: ViewportSize): FloatingRect {
	return clampFloatingRect(
		{
			x: viewport.width - FLOAT_DEFAULT_WIDTH - 24,
			y: Math.max(FLOAT_MARGIN, (viewport.height - FLOAT_DEFAULT_HEIGHT) / 2),
			width: FLOAT_DEFAULT_WIDTH,
			height: FLOAT_DEFAULT_HEIGHT,
		},
		viewport
	);
}

/**
 * 清洗 data.json 里的浮窗状态：整体损坏返回 null（调用方用默认落点），
 * 单字段损坏逐个回退默认；位置/大小只做有限性检查，
 * 是否在当前视口内由打开时 clampFloatingRect 决定（换显示器/缩放后不丢窗）。
 */
export function sanitizeFloatingPanelState(
	raw: unknown
): FloatingPanelState | null {
	if (!isRecord(raw)) return null;
	return {
		x: finiteOr(raw.x, FLOAT_MARGIN),
		y: finiteOr(raw.y, FLOAT_MARGIN),
		width: finiteOr(raw.width, FLOAT_DEFAULT_WIDTH),
		height: finiteOr(raw.height, FLOAT_DEFAULT_HEIGHT),
		minimized: raw.minimized === true,
	};
}
