import { ExtractedImage } from "./formatter";

export interface PdfExtractionResult {
  text: string;
  html: string;
  images: string[];
}

interface PdfImageObject {
  width: number;
  height: number;
  data?: Uint8ClampedArray | Uint8Array;
  bitmap?: ImageBitmap;
  kind?: number;
}

interface PageImageItem extends ExtractedImage {
  pageNum: number;
  isCircular?: boolean;
  used?: boolean;
}

interface PdfVisualItem {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  pxScale: number;
  isBold: boolean;
  fontWeight: number;
  isItalic: boolean;
  fontFamily: string;
  color: string;
  bgColor?: string;
  fontName: string;
  url?: string;
  drawOrder?: number;
}

interface PdfLine {
  type: "h" | "v";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  thickness: number;
  color: string;
  dashStyle: "solid" | "dashed" | "dotted";
  used?: boolean;
}

interface PdfRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  fillColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  isRounded?: boolean;
  used?: boolean;
}

interface PdfVectorPath {
  d: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  fillColor?: string;
  strokeColor?: string;
  strokeWidth: number;
}

interface ClusteredSvgIcon {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  svgHtml: string;
  used?: boolean;
}

interface RectTableBlock {
  left: number;
  right: number;
  top: number;
  bottom: number;
  html: string;
  rectIndices: number[];
  consumedItems: Set<PdfVisualItem>;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function parsePdfColor(args: unknown[], kind: "rgb" | "gray" | "cmyk"): string | null {
  if (!args || args.length === 0) return null;
  if (typeof args[0] === "string") {
    const s = args[0].trim();
    if (s.startsWith("#") || s.startsWith("rgb")) return s;
  }
  if (kind === "rgb") {
    const arr = Array.isArray(args[0]) ? args[0] : args;
    if (arr.length >= 3) {
      const nums = arr.slice(0, 3).map((v) => Number(v));
      const scale = nums.every((n) => n >= 0 && n <= 1) ? 255 : 1;
      return (
        "#" +
        nums
          .map((n) =>
            Math.min(255, Math.max(0, Math.round(n * scale)))
              .toString(16)
              .padStart(2, "0")
          )
          .join("")
      );
    }
  } else if (kind === "gray") {
    const g = Number(args[0]);
    if (!Number.isNaN(g)) {
      const val = Math.min(255, Math.max(0, Math.round(g <= 1 ? g * 255 : g)));
      const hex = val.toString(16).padStart(2, "0");
      return `#${hex}${hex}${hex}`;
    }
  } else if (kind === "cmyk" && args.length >= 4) {
    const [c, m, y, k] = args.slice(0, 4).map((v) => Number(v));
    const r = Math.round(255 * (1 - c) * (1 - k));
    const g = Math.round(255 * (1 - m) * (1 - k));
    const b = Math.round(255 * (1 - y) * (1 - k));
    return (
      "#" +
      [r, g, b]
        .map((n) => Math.min(255, Math.max(0, n)).toString(16).padStart(2, "0"))
        .join("")
    );
  }
  return null;
}

function isNearWhite(hex: string | undefined): boolean {
  if (!hex || hex === "transparent") return true;
  const h = hex.replace("#", "").toLowerCase();
  if (h.length === 6) {
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return r >= 252 && g >= 252 && b >= 252;
  }
  return h === "fff" || h === "ffffff";
}

function blendColorWithWhite(hex: string, alpha: number): string {
  if (!hex || hex === "transparent" || alpha >= 0.99) return hex;
  const a = Math.max(0, Math.min(1, alpha));
  const h = hex.replace("#", "").trim();
  if (h.length === 6) {
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      const br = Math.round(r * a + 255 * (1 - a));
      const bg = Math.round(g * a + 255 * (1 - a));
      const bb = Math.round(b * a + 255 * (1 - a));
      return (
        "#" +
        [br, bg, bb]
          .map((n) => Math.min(255, Math.max(0, n)).toString(16).padStart(2, "0"))
          .join("")
      );
    }
  }
  return hex;
}

function convertPdfImageToDataUrl(imgObj: PdfImageObject | null | undefined): string | null {
  if (!imgObj || !imgObj.width || !imgObj.height) return null;
  const { width, height } = imgObj;

  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  try {
    if (imgObj.bitmap) {
      ctx.drawImage(imgObj.bitmap, 0, 0);
      return canvas.toDataURL("image/png");
    }

    if (!imgObj.data) return null;
    const { data, kind } = imgObj;
    const totalPixels = width * height;
    let imgData: ImageData;

    if (data.length === totalPixels * 4 || kind === 3) {
      imgData = new ImageData(new Uint8ClampedArray(data), width, height);
    } else if (data.length === totalPixels * 3 || kind === 2) {
      const rgba = new Uint8ClampedArray(totalPixels * 4);
      let s = 0;
      let d = 0;
      for (let p = 0; p < totalPixels; p++) {
        rgba[d++] = data[s++];
        rgba[d++] = data[s++];
        rgba[d++] = data[s++];
        rgba[d++] = 255;
      }
      imgData = new ImageData(rgba, width, height);
    } else if (data.length === totalPixels || kind === 1) {
      const rgba = new Uint8ClampedArray(totalPixels * 4);
      let d = 0;
      for (let p = 0; p < totalPixels; p++) {
        const val = data[p];
        rgba[d++] = val;
        rgba[d++] = val;
        rgba[d++] = val;
        rgba[d++] = 255;
      }
      imgData = new ImageData(rgba, width, height);
    } else {
      imgData = new ImageData(new Uint8ClampedArray(data), width, height);
    }

    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL("image/png");
  } catch (err) {
    console.warn("Canvas ImageData conversion error:", err);
    return null;
  }
}

export function getContactSvg(
  type: "phone" | "email" | "linkedin" | "github" | "website" | "location"
): string {
  switch (type) {
    case "phone":
      return `<svg width="13" height="13" viewBox="0 0 24 24" fill="#111111" style="display:block;margin:0 auto;width:13px;height:13px;"><path d="M6.62 10.79a15.053 15.053 0 006.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z"/></svg>`;
    case "email":
      return `<svg width="13" height="13" viewBox="0 0 24 24" fill="#111111" style="display:block;margin:0 auto;width:13px;height:13px;"><path d="M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"/></svg>`;
    case "linkedin":
      return `<svg width="13" height="13" viewBox="0 0 24 24" style="display:block;margin:0 auto;width:13px;height:13px;"><rect width="24" height="24" rx="3" fill="#111111"/><path fill="#ffffff" d="M19 19h-3.4v-5.3c0-1.3-.5-2.1-1.6-2.1-.9 0-1.4.6-1.6 1.2-.1.2-.1.5-.1.8V19H8.9s.1-9.2 0-10.2h3.4v1.5c.5-.7 1.3-1.8 3.2-1.8 2.3 0 4.1 1.5 4.1 4.8V19zM5.7 7.4c-1.2 0-1.9-.8-1.9-1.8 0-1 .8-1.8 2-1.8 1.2 0 1.9.8 1.9 1.8 0 1-.7 1.8-2 1.8zM4 19h3.4V8.8H4V19z"/></svg>`;
    case "github":
      return `<svg width="13" height="13" viewBox="0 0 24 24" fill="#111111" style="display:block;margin:0 auto;width:13px;height:13px;"><path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"/></svg>`;
    case "website":
      return `<svg width="13" height="13" viewBox="0 0 24 24" fill="#111111" style="display:block;margin:0 auto;width:13px;height:13px;"><path d="M4 2l16 11.5-7.5 1.5 4.5 7.5-3 1.5-4.5-7.5-5.5 5.5V2z"/></svg>`;
    case "location":
    default:
      return `<svg width="13" height="13" viewBox="0 0 24 24" fill="#111111" style="display:block;margin:0 auto;width:13px;height:13px;"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/></svg>`;
  }
}

function parseContactItem(item: PdfVisualItem): {
  type: "phone" | "email" | "linkedin" | "github" | "website" | "location";
  label: string;
  href?: string;
} {
  const str = item.str.trim();
  const url = item.url;

  if (url?.startsWith("mailto:") || str.includes("@")) {
    const email = str.includes("@") ? str : url?.replace("mailto:", "") || str;
    return { type: "email", label: email, href: `mailto:${email}` };
  }
  if (url?.startsWith("tel:") || /^\+?[0-9\s\-()]{8,}$/.test(str)) {
    const phone = str;
    const cleanNum = phone.replace(/[^\d+]/g, "");
    return { type: "phone", label: phone, href: `tel:${cleanNum}` };
  }
  if (url?.includes("linkedin") || str.toLowerCase().includes("linkedin")) {
    return { type: "linkedin", label: str || "LinkedIn", href: url || "https://www.linkedin.com" };
  }
  if (url?.includes("github") || str.toLowerCase().includes("github")) {
    return { type: "github", label: str || "GitHub", href: url || "https://github.com" };
  }
  if (url?.startsWith("http") || /\.(app|com|org|net|id|io|dev|me)\b/i.test(str)) {
    const href = url || (str.startsWith("http") ? str : `https://${str}`);
    return { type: "website", label: str, href };
  }
  return { type: "location", label: str };
}

function multiplyTransforms(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyPoint(m: number[], px: number, py: number, pageHeight: number): [number, number] {
  const x = m[0] * px + m[2] * py + m[4];
  const y = pageHeight - (m[1] * px + m[3] * py + m[5]);
  return [x, y];
}

function extractMatrix6(args: unknown[] | undefined): number[] | null {
  if (!args || args.length === 0) return null;
  if (args.length === 6 && typeof args[0] === "number") {
    return args.map(Number);
  }
  const first = args[0] as ArrayLike<number> | undefined;
  if (first && typeof first === "object" && "length" in first && first.length === 6) {
    return [
      Number(first[0]),
      Number(first[1]),
      Number(first[2]),
      Number(first[3]),
      Number(first[4]),
      Number(first[5]),
    ];
  }
  return null;
}

/**
 * Convert PDF DrawOPS into SVG path string in viewport coordinates, returning bounding box and shape metadata.
 */
function buildSvgPathFromDrawOps(
  data: ArrayLike<number>,
  matrix: number[],
  pageHeight: number
): {
  d: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  hasCurves: boolean;
  isSimpleRect: boolean;
} | null {
  if (!data || data.length === 0) return null;
  let d = "";
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let hasCurves = false;
  let moveCount = 0;
  let lineCount = 0;
  const vertices: Array<[number, number]> = [];

  const track = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (let i = 0; i < data.length; ) {
    const cmd = data[i++];
    if (cmd === 0) {
      const [x, y] = applyPoint(matrix, data[i++], data[i++], pageHeight);
      track(x, y);
      vertices.push([x, y]);
      d += `M${x.toFixed(2)} ${y.toFixed(2)} `;
      moveCount++;
    } else if (cmd === 1) {
      const [x, y] = applyPoint(matrix, data[i++], data[i++], pageHeight);
      track(x, y);
      vertices.push([x, y]);
      d += `L${x.toFixed(2)} ${y.toFixed(2)} `;
      lineCount++;
    } else if (cmd === 2) {
      const [x1, y1] = applyPoint(matrix, data[i++], data[i++], pageHeight);
      const [x2, y2] = applyPoint(matrix, data[i++], data[i++], pageHeight);
      const [x, y] = applyPoint(matrix, data[i++], data[i++], pageHeight);
      track(x1, y1);
      track(x2, y2);
      track(x, y);
      d += `C${x1.toFixed(2)} ${y1.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} `;
      hasCurves = true;
    } else if (cmd === 3) {
      const [x1, y1] = applyPoint(matrix, data[i++], data[i++], pageHeight);
      const [x, y] = applyPoint(matrix, data[i++], data[i++], pageHeight);
      track(x1, y1);
      track(x, y);
      d += `Q${x1.toFixed(2)} ${y1.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} `;
      hasCurves = true;
    } else if (cmd === 4) {
      d += "Z ";
    } else {
      break;
    }
  }

  if (!Number.isFinite(minX)) return null;

  // Verify axis-aligned rectangle strictly (2 distinct X values & 2 distinct Y values)
  // so diamonds, triangles, and angled polygons stay classified as vector shapes!
  let isSimpleRect = false;
  if (!hasCurves && moveCount === 1 && (lineCount === 3 || lineCount === 4) && vertices.length >= 4) {
    const distinctX: number[] = [];
    const distinctY: number[] = [];
    for (const [vx, vy] of vertices) {
      if (!distinctX.some((x) => Math.abs(x - vx) < 1.2)) distinctX.push(vx);
      if (!distinctY.some((y) => Math.abs(y - vy) < 1.2)) distinctY.push(vy);
    }
    isSimpleRect = distinctX.length === 2 && distinctY.length === 2;
  }

  return {
    d: d.trim(),
    left: minX,
    top: minY,
    right: maxX,
    bottom: maxY,
    hasCurves,
    isSimpleRect,
  };
}

/**
 * Group overlapping or adjacent vector paths into clustered crisp inline <svg> icons/shapes.
 */
function clusterVectorPathsToIcons(paths: PdfVectorPath[]): ClusteredSvgIcon[] {
  if (paths.length === 0) return [];
  const used = new Array(paths.length).fill(false);
  const clusters: ClusteredSvgIcon[] = [];

  for (let i = 0; i < paths.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const group: PdfVectorPath[] = [paths[i]];
    let left = paths[i].left;
    let top = paths[i].top;
    let right = paths[i].right;
    let bottom = paths[i].bottom;

    let expanded = true;
    while (expanded) {
      expanded = false;
      for (let j = 0; j < paths.length; j++) {
        if (used[j]) continue;
        const p = paths[j];
        const pad = 3.5;
        const overlaps =
          p.left <= right + pad &&
          p.right >= left - pad &&
          p.top <= bottom + pad &&
          p.bottom >= top - pad;
        if (overlaps) {
          used[j] = true;
          group.push(p);
          left = Math.min(left, p.left);
          top = Math.min(top, p.top);
          right = Math.max(right, p.right);
          bottom = Math.max(bottom, p.bottom);
          expanded = true;
        }
      }
    }

    const width = Math.max(4, right - left);
    const height = Math.max(4, bottom - top);
    if (width > 160 || height > 160) continue;

    const padView = 1.5;
    const vx = (left - padView).toFixed(2);
    const vy = (top - padView).toFixed(2);
    const vw = (width + padView * 2).toFixed(2);
    const vh = (height + padView * 2).toFixed(2);
    const scale = width <= 16 && height <= 16 ? 1.15 : 1.05;
    const outW = Math.round(Math.max(10, width * scale) * 10) / 10;
    const outH = Math.round(Math.max(10, height * scale) * 10) / 10;

    const pathTags = group
      .map((p) => {
        const fillAttr = p.fillColor ? `fill="${p.fillColor}"` : `fill="none"`;
        const strokeAttr = p.strokeColor
          ? `stroke="${p.strokeColor}" stroke-width="${Math.max(0.75, p.strokeWidth).toFixed(2)}"`
          : "";
        return `<path d="${p.d}" ${fillAttr} ${strokeAttr} />`;
      })
      .join("");

    const svgHtml = `<svg width="${outW}" height="${outH}" viewBox="${vx} ${vy} ${vw} ${vh}" style="display:inline-block;vertical-align:middle;width:${outW}px;height:${outH}px;flex-shrink:0;">${pathTags}</svg>`;

    clusters.push({
      left,
      top,
      right,
      bottom,
      width,
      height,
      svgHtml,
    });
  }

  return clusters;
}

function resolveFontStyle(
  rawFontName: string,
  styleEntry?: { fontFamily?: string; ascent?: number; descent?: number },
  commonFontObj?: {
    name?: string;
    bold?: boolean;
    italic?: boolean;
    black?: boolean;
    loadedName?: string;
  }
): {
  isBold: boolean;
  fontWeight: number;
  isItalic: boolean;
  fontFamily: string;
} {
  const combined = `${rawFontName} ${commonFontObj?.name || ""} ${commonFontObj?.loadedName || ""} ${
    styleEntry?.fontFamily || ""
  }`.toLowerCase();

  const isBold =
    Boolean(commonFontObj?.bold) ||
    Boolean(commonFontObj?.black) ||
    combined.includes("bold") ||
    combined.includes("black") ||
    combined.includes("heavy") ||
    combined.includes("semibold") ||
    combined.includes("demi") ||
    combined.includes("700") ||
    combined.includes("800") ||
    combined.includes("900");

  const isMedium = !isBold && (combined.includes("medium") || combined.includes("500"));
  const fontWeight = isBold ? 700 : isMedium ? 500 : 400;

  const isItalic =
    Boolean(commonFontObj?.italic) ||
    combined.includes("italic") ||
    combined.includes("oblique") ||
    combined.includes("slanted");

  let fontFamily = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
  if (
    combined.includes("monospace") ||
    combined.includes("courier") ||
    combined.includes("consolas") ||
    combined.includes("mono")
  ) {
    fontFamily = "'Courier New', Courier, monospace";
  } else if (
    (combined.includes("serif") && !combined.includes("sans-serif")) ||
    combined.includes("times") ||
    combined.includes("georgia") ||
    combined.includes("garamond") ||
    combined.includes("cambria") ||
    combined.includes("palatino")
  ) {
    fontFamily = "Georgia, 'Times New Roman', Times, serif";
  }

  return { isBold, fontWeight, isItalic, fontFamily };
}

function renderRunHtml(it: PdfVisualItem, suppressBg = false): string {
  const fontPx = Math.max(9.5, Math.round(it.fontSize * (it.pxScale || 1.333) * 10) / 10);
  const styles: string[] = [
    `color: ${it.color || "#111111"}`,
    `font-family: ${it.fontFamily}`,
    `font-weight: ${it.fontWeight}`,
    `font-size: ${fontPx}px`,
  ];
  if (it.isItalic) styles.push("font-style: italic");
  if (!suppressBg && it.bgColor) {
    styles.push(`background-color: ${it.bgColor}; padding: 1px 4px; border-radius: 2px`);
  }

  const inner = escapeHtml(it.str);
  if (it.url) {
    return `<a href="${it.url}" target="_blank" rel="noopener noreferrer" style="${styles.join(
      "; "
    )}; text-decoration: none;">${inner}</a>`;
  }
  return `<span style="${styles.join("; ")};">${inner}</span>`;
}

/**
 * Join inline PDF text runs preserving real spacing based on exact horizontal gap
 * between adjacent items (no fake extra spaces in split words, no lost column gaps).
 */
function joinBucketItemsHtml(items: PdfVisualItem[], suppressBg = false): string {
  if (items.length === 0) return "";
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let html = renderRunHtml(sorted[0], suppressBg);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const gap = curr.x - (prev.x + (prev.width || 0));
    const refSize = Math.max(prev.fontSize, curr.fontSize, 8);
    const prevEndsSpace = /\s$/.test(prev.str);
    const currStartsSpace = /^\s/.test(curr.str);
    let sep = "";
    if (!prevEndsSpace && !currStartsSpace) {
      if (gap >= refSize * 1.4) {
        const spacerPx = Math.min(80, Math.max(10, Math.round(gap * 0.9)));
        sep = `<span style="display:inline-block;width:${spacerPx}px;">&nbsp;</span>`;
      } else if (gap >= refSize * 0.14) {
        sep = " ";
      }
    }
    html += sep + renderRunHtml(curr, suppressBg);
  }
  return html;
}

/**
 * Detect genuine tables built from adjacent rectangle cells (common in Word, Excel, ReportLab, pdf-lib PDFs).
 */
function detectRectTables(
  pdfRects: PdfRect[],
  rawItems: PdfVisualItem[]
): RectTableBlock[] {
  // Group candidate cell rects by horizontal row (matching top & bottom within 3px)
  const rowGroups: Array<{ top: number; bottom: number; rectIndices: number[] }> = [];

  pdfRects.forEach((r, idx) => {
    if (r.used || r.width < 18 || r.height < 12 || r.height > 90) return;
    const group = rowGroups.find(
      (g) => Math.abs(g.top - r.top) <= 3 && Math.abs(g.bottom - r.bottom) <= 3
    );
    if (group) {
      group.rectIndices.push(idx);
    } else {
      rowGroups.push({ top: r.top, bottom: r.bottom, rectIndices: [idx] });
    }
  });

  // Keep only rows with >= 2 side-by-side rectangles
  const multiColRows = rowGroups
    .filter((g) => g.rectIndices.length >= 2)
    .map((g) => ({
      ...g,
      rectIndices: g.rectIndices.sort((a, b) => pdfRects[a].left - pdfRects[b].left),
    }))
    .sort((a, b) => a.top - b.top);

  if (multiColRows.length < 2) return [];

  // Cluster consecutive stacked rows into table blocks
  const tables: RectTableBlock[] = [];
  let i = 0;
  while (i < multiColRows.length) {
    const cluster = [multiColRows[i]];
    let j = i + 1;
    while (j < multiColRows.length) {
      const prev = cluster[cluster.length - 1];
      const curr = multiColRows[j];
      if (Math.abs(curr.top - prev.bottom) <= 6) {
        cluster.push(curr);
        j++;
      } else {
        break;
      }
    }

    if (cluster.length >= 2) {
      const allIndices: number[] = [];
      const consumedItems = new Set<PdfVisualItem>();
      let tableLeft = Infinity;
      let tableRight = -Infinity;
      const firstRowRects = cluster[0].rectIndices.map((idx) => pdfRects[idx]);
      const totalTableW = firstRowRects.reduce((acc, r) => acc + r.width, 0) || 500;

      const rowsHtml = cluster
        .map((rowGroup, rIdx) => {
          const cellsHtml = rowGroup.rectIndices
            .map((rectIdx) => {
              allIndices.push(rectIdx);
              const cellRect = pdfRects[rectIdx];
              cellRect.used = true;
              tableLeft = Math.min(tableLeft, cellRect.left);
              tableRight = Math.max(tableRight, cellRect.right);

              const cellItems = rawItems
                .filter(
                  (it) =>
                    !consumedItems.has(it) &&
                    it.x >= cellRect.left - 3 &&
                    it.x <= cellRect.right + 3 &&
                    it.y >= cellRect.top - 2 &&
                    it.y <= cellRect.bottom + 6
                )
                .sort((a, b) => (Math.abs(a.y - b.y) > 3 ? a.y - b.y : a.x - b.x));

              cellItems.forEach((it) => consumedItems.add(it));

              const bgCss = cellRect.fillColor
                ? `background-color: ${cellRect.fillColor};`
                : "background-color: #ffffff;";
              const borderCss = cellRect.strokeColor
                ? `border: ${Math.max(1, cellRect.strokeWidth || 1)}px solid ${cellRect.strokeColor};`
                : "border: 1px solid #cbd5e1;";
              const widthPct = ((cellRect.width / totalTableW) * 100).toFixed(1);
              const tag = rIdx === 0 && (cellItems.some((c) => c.isBold) || cellRect.fillColor) ? "th" : "td";

              const contentHtml = joinBucketItemsHtml(cellItems, true);
              return `<${tag} style="${bgCss} ${borderCss} width: ${widthPct}%; padding: 7px 10px; text-align: left; vertical-align: middle;">${contentHtml}</${tag}>`;
            })
            .join("");
          return `<tr>${cellsHtml}</tr>`;
        })
        .join("\n");

      const tableTop = cluster[0].top;
      const tableBottom = cluster[cluster.length - 1].bottom;
      tables.push({
        left: Number.isFinite(tableLeft) ? tableLeft : 0,
        right: Number.isFinite(tableRight) ? tableRight : 500,
        top: tableTop,
        bottom: tableBottom,
        rectIndices: allIndices,
        consumedItems,
        html: `<table style="width: 100%; border-collapse: collapse; margin: 14px 0; table-layout: fixed;"><tbody>${rowsHtml}</tbody></table>`,
      });
    }

    i = j;
  }

  return tables;
}

export async function extractFromPdf(buffer: ArrayBuffer): Promise<PdfExtractionResult> {
  const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.mjs");

  if (typeof window !== "undefined" && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    disableFontFace: true,
    useSystemFonts: true,
  });

  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;
  const allPageTexts: string[] = [];
  const allExtractedImages: PageImageItem[] = [];
  const pageSheetsHtml: string[] = [];

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const unscaledViewport = page.getViewport({ scale: 1.0 });
    const pageW = unscaledViewport.width;
    const pageH = unscaledViewport.height;

    const pageImages: Array<
      PageImageItem & { x: number; y: number; width: number; height: number; isHeader: boolean }
    > = [];
    const pdfLines: PdfLine[] = [];
    const pdfDots: Array<{ x: number; y: number; size: number; color: string }> = [];
    const pdfRects: PdfRect[] = [];
    const pdfVectorPaths: PdfVectorPath[] = [];
    const textDrawEvents: Array<{ color: string; x: number; y: number; ch: string; drawOrder: number }> = [];
    let pageBgColor = "#ffffff";
    const pxScale = Math.min(1.5, Math.max(1.0, 794 / (pageW || 595.3)));

    let opList: { fnArray: number[]; argsArray: unknown[] } | null = null;
    try {
      opList = await page.getOperatorList();

      interface GState {
        matrix: number[];
        fillColor: string;
        strokeColor: string;
        fillAlpha: number;
        strokeAlpha: number;
        lineWidth: number;
        lineDash: number[];
        isCircularClip: boolean;
        textMatrix: number[];
        textLineMatrix: number[];
        textLeading: number;
      }

      const stateStack: GState[] = [];
      let state: GState = {
        matrix: [1, 0, 0, 1, 0, 0],
        fillColor: "#111111",
        strokeColor: "#111111",
        fillAlpha: 1,
        strokeAlpha: 1,
        lineWidth: 1,
        lineDash: [],
        isCircularClip: false,
        textMatrix: [1, 0, 0, 1, 0, 0],
        textLineMatrix: [1, 0, 0, 1, 0, 0],
        textLeading: 0,
      };

      const cloneState = (s: GState): GState => ({
        matrix: [...s.matrix],
        fillColor: s.fillColor,
        strokeColor: s.strokeColor,
        fillAlpha: s.fillAlpha,
        strokeAlpha: s.strokeAlpha,
        lineWidth: s.lineWidth,
        lineDash: [...s.lineDash],
        isCircularClip: s.isCircularClip,
        textMatrix: [...s.textMatrix],
        textLineMatrix: [...s.textLineMatrix],
        textLeading: s.textLeading,
      });

      let lastPathHadCurves = false;
      let lastPathIsSquareish = false;

      for (let i = 0; i < opList.fnArray.length; i++) {
        const fn = opList.fnArray[i];
        const args = opList.argsArray[i] as unknown[];

        if (fn === pdfjsLib.OPS.save) {
          stateStack.push(cloneState(state));
        } else if (fn === pdfjsLib.OPS.restore) {
          if (stateStack.length > 0) {
            state = stateStack.pop()!;
          }
        } else if (fn === pdfjsLib.OPS.setGState && Array.isArray(args?.[0])) {
          for (const entry of args[0] as Array<[string, unknown]>) {
            if (Array.isArray(entry)) {
              if (entry[0] === "ca" && typeof entry[1] === "number") {
                state.fillAlpha = entry[1];
              } else if (entry[0] === "CA" && typeof entry[1] === "number") {
                state.strokeAlpha = entry[1];
              }
            }
          }
        } else if (fn === pdfjsLib.OPS.transform) {
          const tm = extractMatrix6(args);
          if (tm) {
            state.matrix = multiplyTransforms(state.matrix, tm);
          }
        } else if (fn === pdfjsLib.OPS.paintFormXObjectBegin) {
          stateStack.push(cloneState(state));
          const formM = extractMatrix6(args);
          if (formM) {
            state.matrix = multiplyTransforms(state.matrix, formM);
          }
        } else if (fn === pdfjsLib.OPS.paintFormXObjectEnd) {
          if (stateStack.length > 0) {
            state = stateStack.pop()!;
          }
        } else if (fn === pdfjsLib.OPS.setFillRGBColor) {
          state.fillColor = parsePdfColor(args, "rgb") || state.fillColor;
        } else if (fn === pdfjsLib.OPS.setFillGray) {
          state.fillColor = parsePdfColor(args, "gray") || state.fillColor;
        } else if (fn === pdfjsLib.OPS.setFillCMYKColor) {
          state.fillColor = parsePdfColor(args, "cmyk") || state.fillColor;
        } else if (fn === pdfjsLib.OPS.setFillTransparent) {
          state.fillColor = "transparent";
        } else if (fn === pdfjsLib.OPS.setStrokeRGBColor) {
          state.strokeColor = parsePdfColor(args, "rgb") || state.strokeColor;
        } else if (fn === pdfjsLib.OPS.setStrokeGray) {
          state.strokeColor = parsePdfColor(args, "gray") || state.strokeColor;
        } else if (fn === pdfjsLib.OPS.setStrokeCMYKColor) {
          state.strokeColor = parsePdfColor(args, "cmyk") || state.strokeColor;
        } else if (fn === pdfjsLib.OPS.setStrokeTransparent) {
          state.strokeColor = "transparent";
        } else if (fn === pdfjsLib.OPS.setLineWidth) {
          const lw = Number(args?.[0]);
          if (!Number.isNaN(lw)) state.lineWidth = lw;
        } else if (fn === pdfjsLib.OPS.setDash) {
          if (Array.isArray(args?.[0])) {
            state.lineDash = (args[0] as number[]).map(Number);
          }
        } else if (fn === pdfjsLib.OPS.beginText) {
          state.textMatrix = [1, 0, 0, 1, 0, 0];
          state.textLineMatrix = [1, 0, 0, 1, 0, 0];
        } else if (fn === pdfjsLib.OPS.setTextMatrix) {
          const tm = extractMatrix6(args);
          if (tm) {
            state.textMatrix = tm;
            state.textLineMatrix = [...tm];
          }
        } else if (fn === pdfjsLib.OPS.setLeading) {
          const lead = Number(args?.[0]);
          if (!Number.isNaN(lead)) state.textLeading = lead;
        } else if (fn === pdfjsLib.OPS.setLeadingMoveText) {
          if (args && args.length >= 2) {
            const tx = Number(args[0]) || 0;
            const ty = Number(args[1]) || 0;
            state.textLeading = -ty;
            state.textLineMatrix = multiplyTransforms(state.textLineMatrix, [1, 0, 0, 1, tx, ty]);
            state.textMatrix = [...state.textLineMatrix];
          }
        } else if (fn === pdfjsLib.OPS.moveText) {
          if (args && args.length >= 2) {
            const tx = Number(args[0]) || 0;
            const ty = Number(args[1]) || 0;
            state.textLineMatrix = multiplyTransforms(state.textLineMatrix, [1, 0, 0, 1, tx, ty]);
            state.textMatrix = [...state.textLineMatrix];
          }
        } else if (fn === pdfjsLib.OPS.nextLine) {
          state.textLineMatrix = multiplyTransforms(state.textLineMatrix, [
            1,
            0,
            0,
            1,
            0,
            -state.textLeading,
          ]);
          state.textMatrix = [...state.textLineMatrix];
        } else if (
          fn === pdfjsLib.OPS.showText ||
          fn === pdfjsLib.OPS.showSpacedText ||
          fn === pdfjsLib.OPS.nextLineShowText ||
          fn === pdfjsLib.OPS.nextLineSetSpacingShowText
        ) {
          if (
            fn === pdfjsLib.OPS.nextLineShowText ||
            fn === pdfjsLib.OPS.nextLineSetSpacingShowText
          ) {
            state.textLineMatrix = multiplyTransforms(state.textLineMatrix, [
              1,
              0,
              0,
              1,
              0,
              -state.textLeading,
            ]);
            state.textMatrix = [...state.textLineMatrix];
          }
          const combined = multiplyTransforms(state.matrix, state.textMatrix);
          let ch = "";
          if (Array.isArray(args?.[0])) {
            const txt = (args[0] as unknown[])
              .map((g) =>
                g && typeof g === "object" && "unicode" in g
                  ? String((g as { unicode?: string }).unicode ?? "")
                  : ""
              )
              .join("")
              .trim();
            ch = txt ? txt[0] : "";
          }
          if (ch || !Array.isArray(args?.[0])) {
            const rawFill = state.fillColor !== "transparent" ? state.fillColor : "#111111";
            textDrawEvents.push({
              color: blendColorWithWhite(rawFill, state.fillAlpha),
              x: combined[4],
              y: pageH - combined[5],
              ch,
              drawOrder: i,
            });
          }
        } else if (fn === pdfjsLib.OPS.clip || fn === pdfjsLib.OPS.eoClip) {
          if (lastPathHadCurves && lastPathIsSquareish) {
            state.isCircularClip = true;
          }
        } else if (fn === pdfjsLib.OPS.constructPath) {
          const pathOp = Number(args?.[0]);
          const dataContainer = args?.[1] as Array<ArrayLike<number>> | undefined;
          const drawData = dataContainer?.[0];
          const built = drawData ? buildSvgPathFromDrawOps(drawData, state.matrix, pageH) : null;

          if (built) {
            const w = built.right - built.left;
            const h = built.bottom - built.top;
            lastPathHadCurves = built.hasCurves;
            lastPathIsSquareish = w > 12 && h > 12 && w / h > 0.7 && w / h < 1.4;

            if (pathOp === pdfjsLib.OPS.clip || pathOp === pdfjsLib.OPS.eoClip) {
              if (lastPathHadCurves && lastPathIsSquareish) {
                state.isCircularClip = true;
              }
            } else if (pathOp !== pdfjsLib.OPS.endPath) {
              const hasFill =
                (pathOp === pdfjsLib.OPS.fill ||
                  pathOp === pdfjsLib.OPS.eoFill ||
                  pathOp === pdfjsLib.OPS.fillStroke ||
                  pathOp === pdfjsLib.OPS.eoFillStroke ||
                  pathOp === pdfjsLib.OPS.closeFillStroke ||
                  pathOp === pdfjsLib.OPS.closeEOFillStroke) &&
                state.fillColor !== "transparent";

              const hasStroke =
                (pathOp === pdfjsLib.OPS.stroke ||
                  pathOp === pdfjsLib.OPS.closeStroke ||
                  pathOp === pdfjsLib.OPS.fillStroke ||
                  pathOp === pdfjsLib.OPS.eoFillStroke ||
                  pathOp === pdfjsLib.OPS.closeFillStroke ||
                  pathOp === pdfjsLib.OPS.closeEOFillStroke) &&
                state.strokeColor !== "transparent";

              const dashStyle: "solid" | "dashed" | "dotted" =
                state.lineDash.length > 0
                  ? state.lineDash[0] <= 2.5
                    ? "dotted"
                    : "dashed"
                  : "solid";

              const scaleStroke = Math.hypot(state.matrix[0], state.matrix[1]) || 1;
              const effStrokeW = Math.max(0.75, state.lineWidth * scaleStroke);

              if (w >= pageW * 0.85 && h >= pageH * 0.85 && hasFill) {
                if (!isNearWhite(state.fillColor)) {
                  pageBgColor = state.fillColor;
                }
              } else if (h <= 4 && w >= 16 && (hasStroke || hasFill)) {
                pdfLines.push({
                  type: "h",
                  x1: built.left,
                  y1: (built.top + built.bottom) / 2,
                  x2: built.right,
                  y2: (built.top + built.bottom) / 2,
                  thickness: Math.max(1, h > 0.3 ? h : effStrokeW),
                  color: hasStroke ? state.strokeColor : state.fillColor,
                  dashStyle,
                });
              } else if (w <= 4 && h >= 12 && (hasStroke || hasFill)) {
                pdfLines.push({
                  type: "v",
                  x1: (built.left + built.right) / 2,
                  y1: built.top,
                  x2: (built.left + built.right) / 2,
                  y2: built.bottom,
                  thickness: Math.max(1, w > 0.3 ? w : effStrokeW),
                  color: hasStroke ? state.strokeColor : state.fillColor,
                  dashStyle,
                });
              } else if (built.isSimpleRect && (hasFill || hasStroke)) {
                // Keep even white table cells if they have a stroke border
                if ((hasFill && !isNearWhite(state.fillColor)) || hasStroke) {
                  pdfRects.push({
                    left: built.left,
                    top: built.top,
                    right: built.right,
                    bottom: built.bottom,
                    width: w,
                    height: h,
                    fillColor: hasFill ? state.fillColor : undefined,
                    strokeColor: hasStroke ? state.strokeColor : undefined,
                    strokeWidth: hasStroke ? effStrokeW : undefined,
                    isRounded: false,
                  });
                }
              } else if (w <= 2.8 && h <= 2.8 && (hasFill || hasStroke)) {
                pdfDots.push({
                  x: (built.left + built.right) / 2,
                  y: (built.top + built.bottom) / 2,
                  size: Math.max(1, Math.min(3, Math.max(w, h))),
                  color: hasFill ? state.fillColor : state.strokeColor,
                });
              } else if (w >= 2 && h >= 2 && w <= 160 && h <= 160 && (hasFill || hasStroke)) {
                pdfVectorPaths.push({
                  d: built.d,
                  left: built.left,
                  top: built.top,
                  right: built.right,
                  bottom: built.bottom,
                  fillColor: hasFill ? state.fillColor : undefined,
                  strokeColor: hasStroke ? state.strokeColor : undefined,
                  strokeWidth: effStrokeW,
                });
              }
            }
          }
        } else if (
          fn === pdfjsLib.OPS.paintImageXObject ||
          fn === pdfjsLib.OPS.paintInlineImageXObject
        ) {
          const imgId = args[0] as string;
          try {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const imgObj = await new Promise<PdfImageObject | null>((resolve) => {
              if (page.objs.has(imgId)) {
                const direct = page.objs.get(imgId);
                if (direct && (direct.data || direct.bitmap)) {
                  return resolve(direct as PdfImageObject);
                }
              }
              page.objs.get(imgId, (obj: PdfImageObject) => {
                if (timer) clearTimeout(timer);
                resolve(obj);
              });
              timer = setTimeout(() => resolve(null), 1500);
            });
            if (timer) clearTimeout(timer);

            if (imgObj && imgObj.width && imgObj.height && (imgObj.data || imgObj.bitmap)) {
              const dataUrl = convertPdfImageToDataUrl(imgObj);
              if (dataUrl) {
                const imgW = Math.round(Math.hypot(state.matrix[0], state.matrix[1]));
                const imgH = Math.round(Math.hypot(state.matrix[2], state.matrix[3]));
                const imgX = Math.round(state.matrix[4]);
                const imgY = Math.round(pageH - state.matrix[5] - imgH);

                if (imgW >= 20 && imgH >= 20) {
                  const item = {
                    dataUrl,
                    x: imgX,
                    y: imgY,
                    width: imgW,
                    height: imgH,
                    isHeader: imgY < 160 && imgX < 250 && pageNum === 1,
                    isCircular: state.isCircularClip,
                    pageNum,
                  };
                  pageImages.push(item);
                  allExtractedImages.push(item);
                }
              }
            }
          } catch (imgErr) {
            console.warn("Image extract warning:", imgErr);
          }
        }
      }
    } catch (opErr) {
      console.warn("Operator list error on page", pageNum, opErr);
    }

    // Reconstruct horizontal dotted lines drawn as repeated small dots (Chrome/Skia dotted borders)
    if (pdfDots.length >= 6) {
      const dotRows: Array<{ y: number; dots: typeof pdfDots }> = [];
      for (const dot of pdfDots) {
        const row = dotRows.find((r) => Math.abs(r.y - dot.y) <= 2);
        if (row) {
          row.dots.push(dot);
        } else {
          dotRows.push({ y: dot.y, dots: [dot] });
        }
      }
      for (const row of dotRows) {
        if (row.dots.length >= 6) {
          row.dots.sort((a, b) => a.x - b.x);
          const minX = row.dots[0].x;
          const maxX = row.dots[row.dots.length - 1].x;
          if (maxX - minX >= 30) {
            pdfLines.push({
              type: "h",
              x1: minX,
              y1: row.y,
              x2: maxX,
              y2: row.y,
              thickness: row.dots[0].size,
              color: row.dots[0].color,
              dashStyle: "dotted",
            });
          }
        }
      }
    }

    const vectorIcons = clusterVectorPathsToIcons(pdfVectorPaths);

    // 2. Extract Link Annotations
    const pageLinkAnns: Array<{ url: string; left: number; top: number; right: number; bottom: number }> = [];
    try {
      const annotations = await page.getAnnotations();
      for (const ann of annotations) {
        if (ann.subtype === "Link" && (ann.url || ann.unsafeUrl)) {
          const url = ann.url || ann.unsafeUrl;
          const rect = ann.rect as number[] | undefined;
          if (rect && rect.length === 4) {
            pageLinkAnns.push({
              url,
              left: Math.min(rect[0], rect[2]),
              right: Math.max(rect[0], rect[2]),
              top: pageH - Math.max(rect[1], rect[3]),
              bottom: pageH - Math.min(rect[1], rect[3]),
            });
          }
        }
      }
    } catch (annErr) {
      console.warn("PDF annotations extraction warning:", annErr);
    }

    // 3. Structured Text Extraction
    const textContent = await page.getTextContent();
    const stylesMap = (textContent.styles || {}) as Record<
      string,
      { fontFamily?: string; ascent?: number; descent?: number }
    >;
    const rawItems: PdfVisualItem[] = [];

    for (const rawItem of textContent.items) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const item = rawItem as {
        str?: string;
        transform?: number[];
        fontName?: string;
        width?: number;
      };
      if (!item.str || !item.str.trim()) continue;

      const transform = item.transform || [1, 0, 0, 1, 0, 0];
      const x = Math.round(transform[4] * 10) / 10;
      const y = Math.round((pageH - transform[5]) * 10) / 10;
      const fontSize = Math.max(7.5, Math.round(Math.hypot(transform[0], transform[1]) * 10) / 10);
      const fontName = item.fontName || "";
      const width = item.width || item.str.length * fontSize * 0.5;

      let commonFontObj:
        | { name?: string; bold?: boolean; italic?: boolean; black?: boolean; loadedName?: string }
        | undefined;
      try {
        if (fontName && page.commonObjs.has(fontName)) {
          commonFontObj = page.commonObjs.get(fontName) as typeof commonFontObj;
        }
      } catch {
        // ignore
      }

      const fontInfo = resolveFontStyle(fontName, stylesMap[fontName], commonFontObj);

      let color = "#111111";
      let drawOrder = 0;
      if (textDrawEvents.length > 0) {
        const firstChar = item.str.trim()[0] || "";
        const maxDy = Math.max(5, fontSize * 0.5);
        let bestEvent: (typeof textDrawEvents)[number] | null = null;
        let bestScore = Infinity;
        for (let k = 0; k < textDrawEvents.length; k++) {
          const ev = textDrawEvents[k];
          const dy = Math.abs(ev.y - y);
          if (dy > maxDy) continue;
          const dx = Math.abs(ev.x - x);
          if (dx > 16) continue;
          const charPenalty = firstChar && ev.ch && ev.ch !== firstChar ? 10 : 0;
          const score = dy * 3 + dx + charPenalty;
          if (
            score < bestScore ||
            (Math.abs(score - bestScore) < 0.01 && bestEvent && ev.drawOrder > bestEvent.drawOrder)
          ) {
            bestScore = score;
            bestEvent = ev;
          }
        }
        if (bestEvent) {
          color = bestEvent.color;
          drawOrder = bestEvent.drawOrder;
        }
      }

      const enclosingRect = pdfRects.find(
        (r) =>
          r.fillColor &&
          !isNearWhite(r.fillColor) &&
          x >= r.left - 4 &&
          x <= r.right + 4 &&
          y >= r.top - 2 &&
          y <= r.bottom + fontSize
      );

      const matchedAnn = pageLinkAnns.find(
        (ann) => x >= ann.left - 8 && x <= ann.right + 8 && y >= ann.top - 4 && y <= ann.bottom + 4
      );

      rawItems.push({
        str: item.str,
        x,
        y,
        width,
        fontSize,
        pxScale,
        isBold: fontInfo.isBold || fontSize >= 16,
        fontWeight: fontInfo.fontWeight,
        isItalic: fontInfo.isItalic,
        fontFamily: fontInfo.fontFamily,
        color,
        bgColor: enclosingRect?.fillColor,
        fontName,
        url: matchedAnn?.url,
        drawOrder,
      });
    }

    // Deduplicate stacked whiteout/overlay text drawn at the exact same (x, y) — keep the latest drawn layer
    const dedupedItems: PdfVisualItem[] = [];
    for (const it of rawItems) {
      const overlapIdx = dedupedItems.findIndex(
        (prev) => Math.abs(prev.x - it.x) <= 3 && Math.abs(prev.y - it.y) <= 3
      );
      if (overlapIdx >= 0) {
        const prev = dedupedItems[overlapIdx];
        if ((it.drawOrder || 0) >= (prev.drawOrder || 0)) {
          dedupedItems[overlapIdx] = it;
        }
      } else {
        dedupedItems.push(it);
      }
    }
    rawItems.length = 0;
    rawItems.push(...dedupedItems);

    rawItems.sort((a, b) => (Math.abs(a.y - b.y) > 3.5 ? a.y - b.y : a.x - b.x));

    // For opaque Chrome/Skia subsetted fonts (where commonObjs omits .bold), identify emphasis/heading fonts vs dominant body font
    const fontCharStats = new Map<string, { chars: number; maxRun: number; runs: number; opaque: boolean }>();
    for (const it of rawItems) {
      let hasExplicitWeight = false;
      try {
        if (it.fontName && page.commonObjs.has(it.fontName)) {
          const fObj = page.commonObjs.get(it.fontName) as { bold?: boolean; name?: string } | undefined;
          if (fObj && (fObj.bold !== undefined || Boolean(fObj.name))) {
            hasExplicitWeight = true;
          }
        }
      } catch {
        // ignore
      }
      const stat = fontCharStats.get(it.fontName) || {
        chars: 0,
        maxRun: 0,
        runs: 0,
        opaque: !hasExplicitWeight,
      };
      const len = it.str.trim().length;
      stat.chars += len;
      stat.maxRun = Math.max(stat.maxRun, len);
      stat.runs += 1;
      fontCharStats.set(it.fontName, stat);
    }

    let dominantBodyFont = "";
    let maxFontChars = -1;
    fontCharStats.forEach((st, fn) => {
      if (st.chars > maxFontChars) {
        maxFontChars = st.chars;
        dominantBodyFont = fn;
      }
    });

    if (fontCharStats.size >= 2) {
      for (const it of rawItems) {
        const st = fontCharStats.get(it.fontName);
        if (
          st &&
          st.opaque &&
          it.fontName !== dominantBodyFont &&
          st.maxRun <= 65 &&
          it.fontWeight === 400 &&
          !it.isItalic
        ) {
          it.isBold = true;
          it.fontWeight = 700;
        }
      }
    }

    // Detect Rectangle-based Tables BEFORE line bucketing consumes cells
    const rectTables = detectRectTables(pdfRects, rawItems);
    const tableConsumedItems = new Set<PdfVisualItem>();
    rectTables.forEach((tb) => tb.consumedItems.forEach((it) => tableConsumedItems.add(it)));

    // Only exclude items actually placed inside a rendered table cell (ZERO dropped text!)
    const nonTableItems = rawItems.filter((it) => !tableConsumedItems.has(it));

    // Group non-table items into horizontal line buckets
    const lineBuckets: Array<{ y: number; items: PdfVisualItem[] }> = [];
    for (const item of nonTableItems) {
      const existing = lineBuckets.find((b) => Math.abs(b.y - item.y) <= 4);
      if (existing) {
        existing.items.push(item);
      } else {
        lineBuckets.push({ y: item.y, items: [item] });
      }
    }

    // Build full plain text including table cells
    const fullTextLines: Array<{ y: number; str: string }> = rawItems.map((it) => ({
      y: it.y,
      str: it.str,
    }));
    allPageTexts.push(fullTextLines.map((l) => l.str).join(" "));

    // 4. Reconstruct Visual Page Sheet
    // Special case: Full-page scanned / image-only PDF (e.g. Canva raster export) -> render full-bleed!
    const isScannedPage =
      rawItems.length === 0 &&
      pageImages.length === 1 &&
      pageImages[0].width >= pageW * 0.7 &&
      pageImages[0].height >= pageH * 0.7;

    if (isScannedPage) {
      const scanImg = pageImages[0];
      pageSheetsHtml.push(`
        <div class="pdf-page-sheet doc-page-sheet" style="width: 100%; max-width: 794px; margin: 0 auto 32px auto; background-color: ${pageBgColor}; padding: 0; box-shadow: 0 4px 20px rgba(0,0,0,0.12); border-radius: 4px; box-sizing: border-box; overflow: hidden; position: relative;">
          <img class="resizable-doc-img" src="${scanImg.dataUrl}" alt="Halaman PDF ${pageNum}" style="width: 100%; height: auto; display: block; cursor: pointer;" />
        </div>
      `);
      continue;
    }

    const pageElements: string[] = [];
    const profileImg = pageImages.find((img) => img.isHeader);

    // Check top header region dynamically
    const headerRows = lineBuckets.filter((b) => b.y < 145);
    const headerItems = headerRows.flatMap((r) => r.items);
    const headerBgRect = pdfRects.find(
      (r) => !r.used && r.top < 120 && r.bottom <= 185 && r.width > pageW * 0.45 && r.fillColor
    );

    // True 2-column CV header: >= 2 distinct vertical rows on the RIGHT half (x >= 50% width),
    // each having ONLY 1 item (so horizontal bars like "Location: X Phone: Y Email: Z" stay normal body!)
    const rightSingleItemRows = headerRows.filter((b) => {
      const rightOnly = b.items.filter((it) => it.x >= pageW * 0.50);
      const leftOnly = b.items.filter((it) => it.x < pageW * 0.50);
      return rightOnly.length === 1 && leftOnly.length <= 2;
    });
    const stackedRightContacts = rightSingleItemRows
      .flatMap((b) => b.items.filter((it) => it.x >= pageW * 0.50))
      .sort((a, b) => a.y - b.y);
    const hasLeftNameOrPhoto =
      Boolean(profileImg) || headerItems.some((it) => it.x < pageW * 0.5 && it.fontSize >= 15);
    const isCvHeader =
      pageNum === 1 &&
      !headerBgRect &&
      hasLeftNameOrPhoto &&
      stackedRightContacts.length >= 2;
    const isBannerHeader =
      pageNum === 1 && !isCvHeader && Boolean(headerBgRect) && headerItems.length > 0;

    const consumedHeaderItems = new Set<PdfVisualItem>();

    if (isCvHeader) {
      if (profileImg) profileImg.used = true;
      const contactItems = stackedRightContacts;
      contactItems.forEach((c) => consumedHeaderItems.add(c));

      const leftCandidates = headerItems
        .filter((it) => !consumedHeaderItems.has(it) && it.x < pageW * 0.50)
        .sort((a, b) => a.y - b.y);

      const maxContactY = Math.max(...contactItems.map((c) => c.y));
      const maxImgBottom = profileImg ? profileImg.y + profileImg.height : 0;
      const cvBottomLimit = Math.max(maxContactY + 8, maxImgBottom + 8);

      const cvLeftItems = leftCandidates.filter((it) => it.y <= cvBottomLimit);
      const nameItem =
        cvLeftItems.find((it) => it.fontSize >= 15) || cvLeftItems[0];
      if (nameItem) consumedHeaderItems.add(nameItem);

      const roleItems = cvLeftItems.filter((it) => it !== nameItem);
      roleItems.forEach((r) => consumedHeaderItems.add(r));

      const headerMaxY = Math.max(
        maxImgBottom,
        maxContactY,
        nameItem?.y || 0,
        ...roleItems.map((r) => r.y)
      );

      const headerLine = pdfLines.find(
        (l) =>
          !l.used &&
          l.type === "h" &&
          l.y1 >= headerMaxY - 4 &&
          l.y1 <= headerMaxY + 26 &&
          l.x2 - l.x1 > pageW * 0.4
      );
      if (headerLine) headerLine.used = true;

      const photoWidthPx = profileImg?.width ? Math.round(profileImg.width * 1.333) || 106 : 106;
      const photoRadius = profileImg?.isCircular
        ? "border-radius: 50%; object-fit: cover;"
        : "object-fit: contain;";
      const photoHtml = profileImg
        ? `<div style="flex-shrink: 0;">
            <img class="resizable-doc-img" src="${profileImg.dataUrl}" alt="Foto Profil" style="width: ${photoWidthPx}px; height: ${
            profileImg.isCircular ? `${photoWidthPx}px` : "auto"
          }; ${photoRadius} display: block; cursor: pointer; border: none; box-shadow: none;" />
          </div>`
        : "";

      const contactsHtml = `<div style="display: flex; flex-direction: column; gap: 3px; font-size: ${Math.round(9.3 * pxScale * 10) / 10}px; color: #222222; min-width: 245px;">
        ${contactItems
          .map((c) => {
            const parsed = parseContactItem(c);
            const nearbyIcon = vectorIcons.find(
              (ic) =>
                !ic.used &&
                ic.right <= c.x + 6 &&
                c.x - ic.left < 34 &&
                Math.abs((ic.top + ic.bottom) / 2 - (c.y - c.fontSize * 0.35)) < 12
            );
            if (nearbyIcon) nearbyIcon.used = true;

            const iconSvg = nearbyIcon ? nearbyIcon.svgHtml : getContactSvg(parsed.type);
            const cFontPx = Math.max(11, Math.min(14, Math.round(c.fontSize * pxScale * 10) / 10));
            const textStyle = `color: ${c.color || "#222222"}; font-family: ${
              c.fontFamily
            }; font-size: ${cFontPx}px; text-decoration: none; display: inline-block; vertical-align: middle; line-height: 16px;`;
            const content = parsed.href
              ? `<a href="${parsed.href}" ${
                  parsed.href.startsWith("http") ? 'target="_blank" rel="noopener noreferrer"' : ""
                } style="${textStyle}">${escapeHtml(parsed.label)}</a>`
              : `<span style="${textStyle}">${escapeHtml(parsed.label)}</span>`;
            return `
              <table class="pdf-contact-row" style="border: none !important; border-collapse: collapse !important; margin: 0 0 2px 0 !important; padding: 0 !important; width: auto !important; background: transparent !important; line-height: 1 !important;">
                <tbody>
                  <tr style="border: none !important; background: transparent !important; height: 16px !important;">
                    <td class="pdf-contact-cell" style="border: none !important; padding: 0 8px 0 0 !important; vertical-align: middle !important; width: 16px !important; height: 16px !important; text-align: center !important; background: transparent !important; line-height: 1 !important;">
                      ${iconSvg}
                    </td>
                    <td class="pdf-contact-cell" style="border: none !important; padding: 0 !important; vertical-align: middle !important; font-size: ${cFontPx}px !important; line-height: 16px !important; height: 16px !important; color: ${
                      c.color || "#222222"
                    } !important; background: transparent !important; white-space: nowrap !important;">
                      ${content}
                    </td>
                  </tr>
                </tbody>
              </table>
            `;
          })
          .join("")}
      </div>`;

      const headerBorderStyle = headerLine
        ? `${Math.max(1, headerLine.thickness)}px ${headerLine.dashStyle} ${headerLine.color}`
        : "none";

      const roleLinesHtml = roleItems
        .map(
          (r) =>
            `<div style="font-size: ${Math.max(11.5, Math.round(r.fontSize * pxScale * 10) / 10)}px; font-weight: ${
              r.fontWeight || 400
            }; font-style: ${r.isItalic ? "italic" : "normal"}; font-family: ${
              r.fontFamily
            }; color: ${r.color || "#555555"}; margin-top: 2px;">${escapeHtml(r.str)}</div>`
        )
        .join("");

      pageElements.push(`
        <div class="pdf-cv-header" style="display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; padding-bottom: ${
          headerLine ? "18px" : "8px"
        }; border-bottom: ${headerBorderStyle}; margin-bottom: ${headerLine ? "18px" : "24px"};">
          <div style="display: flex; align-items: center; gap: 28px;">
            ${photoHtml}
            <div>
              <h1 style="font-size: ${
                nameItem?.fontSize ? Math.round(nameItem.fontSize * pxScale * 10) / 10 : 24
              }px; font-weight: ${nameItem?.fontWeight || 700}; font-family: ${
        nameItem?.fontFamily || "inherit"
      }; color: ${nameItem?.color || "#111111"}; margin: 0 0 3px 0; letter-spacing: -0.2px; ${
        (nameItem?.str?.length || 0) <= 28 ? "white-space: nowrap;" : ""
      }">${escapeHtml(nameItem?.str || "")}</h1>
              ${roleLinesHtml}
            </div>
          </div>
          ${contactsHtml}
        </div>
      `);
    } else if (isBannerHeader && headerBgRect) {
      headerBgRect.used = true;

      const bannerItems = lineBuckets.filter(
        (b) => b.y >= headerBgRect.top - 2 && b.y <= headerBgRect.bottom + 4
      );
      bannerItems.forEach((b) => b.items.forEach((it) => consumedHeaderItems.add(it)));
      const bannerImages = pageImages.filter(
        (img) => img.y >= headerBgRect.top - 10 && img.y <= headerBgRect.bottom + 10
      );
      bannerImages.forEach((im) => {
        im.used = true;
      });
      const bannerVectors = vectorIcons.filter(
        (ic) => ic.top >= headerBgRect.top - 10 && ic.bottom <= headerBgRect.bottom + 10
      );
      bannerVectors.forEach((ic) => {
        ic.used = true;
      });

      const bannerImgHtml = bannerImages
        .map((img) => {
          const wPx = Math.round(img.width * 1.25) || 80;
          const rCss = img.isCircular ? "border-radius: 50%; object-fit: cover;" : "object-fit: contain;";
          return `<div style="flex-shrink: 0;"><img class="resizable-doc-img" src="${img.dataUrl}" alt="Gambar Header" style="width: ${wPx}px; height: auto; ${rCss} display: block; cursor: pointer;" /></div>`;
        })
        .join("");

      const bannerTextHtml = bannerItems
        .map((b, idx) => {
          const lineRuns = joinBucketItemsHtml(b.items, true);
          return idx === 0
            ? `<div style="margin: 0 0 4px 0;">${lineRuns}</div>`
            : `<div style="margin: 2px 0;">${lineRuns}</div>`;
        })
        .join("");

      const bannerIconsHtml =
        bannerVectors.length > 0
          ? `<div style="display: flex; align-items: center; gap: 10px; flex-shrink: 0;">${bannerVectors
              .map((ic) => ic.svgHtml)
              .join("")}</div>`
          : "";

      const bBorder = headerBgRect.strokeColor
        ? `border: ${Math.max(1, headerBgRect.strokeWidth || 1)}px solid ${headerBgRect.strokeColor};`
        : "";

      pageElements.push(`
        <div class="pdf-banner-header" style="display: flex; justify-content: space-between; align-items: center; gap: 18px; background-color: ${
          headerBgRect.fillColor || "#1e293b"
        }; ${bBorder} padding: 18px 22px; border-radius: ${
        headerBgRect.isRounded ? "8px" : "4px"
      }; margin-bottom: 20px;">
          <div style="display: flex; align-items: center; gap: 18px;">
            ${bannerImgHtml}
            <div>${bannerTextHtml}</div>
          </div>
          ${bannerIconsHtml}
        </div>
      `);
    }

    // Build bodyBuckets from EVERY item NOT consumed by CV header or banner header (ZERO dropped text!)
    const bodyBuckets: Array<{ y: number; items: PdfVisualItem[] }> = [];
    for (const bucket of lineBuckets) {
      const remaining = bucket.items.filter((it) => !consumedHeaderItems.has(it));
      if (remaining.length > 0) {
        bodyBuckets.push({ y: bucket.y, items: remaining });
      }
    }

    renderPageBuckets(
      bodyBuckets,
      pageElements,
      pageW,
      pageH,
      pxScale,
      pdfLines,
      pdfRects,
      vectorIcons,
      rectTables,
      pageImages
    );

    const padX = Math.round(40 * pxScale);
    const padTop = Math.round(36 * pxScale);
    const padBottom = Math.round(42 * pxScale);
    pageSheetsHtml.push(`
      <div class="pdf-page-sheet doc-page-sheet" style="width: 100%; max-width: 794px; min-height: 1122px; margin: 0 auto 32px auto; background-color: ${pageBgColor}; padding: ${padTop}px ${padX}px ${padBottom}px ${padX}px; box-shadow: 0 4px 20px rgba(0,0,0,0.12); border-radius: 4px; box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #222222; position: relative;">
        ${pageElements.join("\n")}
      </div>
    `);
  }

  return {
    text: allPageTexts.join("\n\n") || "Dokumen PDF kosong atau berbasis gambar scan.",
    html: pageSheetsHtml.join("\n"),
    images: allExtractedImages.map((img) => img.dataUrl),
  };
}

function renderPageBuckets(
  buckets: Array<{ y: number; items: PdfVisualItem[] }>,
  output: string[],
  pageWidth: number,
  pageHeight: number,
  pxScale: number,
  pdfLines: PdfLine[],
  pdfRects: PdfRect[],
  vectorIcons: ClusteredSvgIcon[],
  rectTables: RectTableBlock[],
  pageImages: Array<
    PageImageItem & { x: number; y: number; width: number; height: number; isHeader: boolean }
  >
) {
  const renderedTables = new Set<RectTableBlock>();
  const contentLeft = Math.min(48, Math.max(24, pageWidth * 0.067));
  const contentWidth = Math.max(300, pageWidth - contentLeft * 2);
  const rightMarginX = pageWidth - contentLeft;
  const pagePadX = Math.round(40 * pxScale);

  const calcTopGapPx = (currY: number, lastY: number, fontSizePt: number, fallbackPx: number): number => {
    if (lastY <= 0) return fallbackPx;
    const rawGapPt = currY - lastY;
    const lineHeightPt = fontSizePt * 1.38;
    const extraPt = rawGapPt - lineHeightPt;
    if (extraPt <= 2) return 0;
    return Math.min(34, Math.max(2, Math.round(extraPt * pxScale * 0.72)));
  };

  const flushVisualsBeforeY = (targetY: number, prevY: number) => {
    const pendingBlocks: Array<{ sortY: number; html: string }> = [];

    // 1. Collect standalone horizontal divider lines between prevY and targetY
    const pendingLines = pdfLines
      .filter((l) => !l.used && l.type === "h" && l.y1 > prevY && l.y1 < targetY - 6 && l.x2 - l.x1 > 60);
    for (const ln of pendingLines) {
      ln.used = true;
      pendingBlocks.push({
        sortY: ln.y1,
        html: `<hr class="doc-divider" style="border: none; border-top: ${Math.max(
          1,
          ln.thickness
        )}px ${ln.dashStyle} ${ln.color}; margin: 12px 0;" />`,
      });
    }

    // 2. Collect rectangle tables positioned before targetY
    const pendingTables = rectTables.filter((tb) => !renderedTables.has(tb) && tb.top < targetY);
    for (const tb of pendingTables) {
      renderedTables.add(tb);
      pendingBlocks.push({ sortY: tb.top, html: tb.html });
    }

    // 3. Collect body images positioned before targetY
    const pendingImages = pageImages.filter((img) => !img.used && img.y < targetY);
    for (const bImg of pendingImages) {
      bImg.used = true;
      const radiusStyle = bImg.isCircular
        ? "border-radius: 50%; object-fit: cover;"
        : "object-fit: contain;";
      const alignStyle = bImg.x < 100 ? "left" : bImg.x > 250 ? "right" : "center";
      pendingBlocks.push({
        sortY: bImg.y,
        html: `
        <div class="doc-body-image" style="text-align: ${alignStyle}; margin: 14px 0;">
          <img class="resizable-doc-img" src="${bImg.dataUrl}" alt="Gambar Dokumen" style="width: ${Math.min(
          640,
          Math.max(60, Math.round(bImg.width * 1.25))
        )}px; max-width: 100%; height: auto; ${radiusStyle} display: inline-block; cursor: pointer;" />
        </div>
      `,
      });
    }

    // 4. Collect standalone vector shapes positioned between prevY and targetY
    const pendingIcons = vectorIcons
      .filter((ic) => !ic.used && ic.top > prevY && ic.bottom < targetY)
      .sort((a, b) => a.top - b.top);
    if (pendingIcons.length > 0) {
      pendingIcons.forEach((ic) => {
        ic.used = true;
      });
      pendingBlocks.push({
        sortY: pendingIcons[0].top,
        html: `<div class="doc-vector-row" style="display: flex; align-items: center; gap: 12px; margin: 8px 0;">${pendingIcons
          .map((ic) => ic.svgHtml)
          .join("")}</div>`,
      });
    }

    pendingBlocks.sort((a, b) => a.sortY - b.sortY);
    for (const blk of pendingBlocks) {
      output.push(blk.html);
    }
  };

  let prevY = -1;
  let i = 0;
  while (i < buckets.length) {
    const bucket = buckets[i];
    bucket.items.sort((a, b) => a.x - b.x);

    // Flush tables, divider lines, images, and shapes that appear before this line
    // (Note: skip attaching rightInlineIcons until after line check, so pre-consume any right icon aligned on this bucket's Y first)
    const preMatchedInlineIcons = vectorIcons.filter(
      (ic) =>
        !ic.used &&
        ic.width <= 18 &&
        ic.height <= 18 &&
        ic.left >= bucket.items[0].x - 4 &&
        Math.abs((ic.top + ic.bottom) / 2 - (bucket.y - bucket.items[0].fontSize * 0.35)) < 9
    );
    preMatchedInlineIcons.forEach((ic) => {
      ic.used = true;
    });
    flushVisualsBeforeY(bucket.y, prevY);
    // Restore pre-matched icons so the bucket itself picks them up right below
    preMatchedInlineIcons.forEach((ic) => {
      ic.used = false;
    });
    const lastRenderedY = prevY;
    prevY = bucket.y;

    // Page number footer pinned to bottom-right of the page sheet
    if (bucket.y > pageHeight - 55) {
      output.push(
        `<div class="pdf-page-footer" style="position: absolute; bottom: 20px; right: ${pagePadX}px; text-align: right; font-size: ${Math.max(
          10.5,
          Math.round((bucket.items[0]?.fontSize || 9.3) * pxScale * 10) / 10
        )}px; color: ${bucket.items[0]?.color || "#888888"}; margin: 0;">${escapeHtml(
          bucket.items.map((it) => it.str).join(" ")
        )}</div>`
      );
      i++;
      continue;
    }

    // Fallback: Check vertical+horizontal line grid table if no rect table already covered it
    const verticalLinesPresent = pdfLines.filter((l) => !l.used && l.type === "v").length >= 2;
    if (verticalLinesPresent && bucket.items.length >= 2) {
      const tableBuckets: Array<{ y: number; items: PdfVisualItem[] }> = [bucket];
      let j = i + 1;
      while (j < buckets.length) {
        const nextB = buckets[j];
        nextB.items.sort((a, b) => a.x - b.x);
        const insideTableGrid = pdfLines.some(
          (l) => !l.used && l.type === "v" && nextB.y >= l.y1 - 8 && nextB.y <= l.y2 + 8
        );
        if (
          insideTableGrid &&
          nextB.items.length >= 2 &&
          nextB.y - tableBuckets[tableBuckets.length - 1].y < 55
        ) {
          tableBuckets.push(nextB);
          j++;
        } else {
          break;
        }
      }

      if (tableBuckets.length >= 2) {
        const borderSample = pdfLines.find((l) => !l.used && (l.type === "h" || l.type === "v"));
        const borderCss = borderSample
          ? `${Math.max(1, borderSample.thickness)}px ${borderSample.dashStyle} ${borderSample.color}`
          : "1px solid #cbd5e1";

        const maxCols = Math.max(...tableBuckets.map((tb) => tb.items.length));
        const rowsHtml = tableBuckets
          .map((tb, rIdx) => {
            const rowBg = tb.items.find((it) => it.bgColor)?.bgColor;
            const cells = Array.from({ length: maxCols }).map((_, cIdx) => {
              const cellItem = tb.items[cIdx];
              const bg = cellItem?.bgColor || rowBg || (rIdx === 0 ? "#f8fafc" : "transparent");
              const tag = rIdx === 0 && cellItem?.isBold ? "th" : "td";
              return `<${tag} style="border: ${borderCss}; padding: 6px 10px; background-color: ${bg}; text-align: left; vertical-align: middle;">${
                cellItem ? renderRunHtml(cellItem, true) : ""
              }</${tag}>`;
            });
            return `<tr>${cells.join("")}</tr>`;
          })
          .join("");

        output.push(
          `<table style="width: 100%; border-collapse: collapse; margin: 12px 0; border: ${borderCss};"><tbody>${rowsHtml}</tbody></table>`
        );
        prevY = tableBuckets[tableBuckets.length - 1].y;
        i = j;
        continue;
      }
    }

    const first = bucket.items[0];

    // Attach small inline right-side icons (like ↗ external link arrows) before flushing standalone icons
    const rightInlineIcons = vectorIcons.filter(
      (ic) =>
        !ic.used &&
        ic.width <= 18 &&
        ic.height <= 18 &&
        ic.left >= first.x - 4 &&
        Math.abs((ic.top + ic.bottom) / 2 - (bucket.y - first.fontSize * 0.35)) < 9
    );
    rightInlineIcons.forEach((ic) => {
      ic.used = true;
    });
    const inlineSuffixHtml =
      rightInlineIcons.length > 0
        ? ` ${rightInlineIcons.map((ic) => ic.svgHtml).join(" ")}`
        : "";

    let fullLineStr = bucket.items.map((it) => it.str).join(" ").trim();
    fullLineStr = fullLineStr
      .replace(/\bSUMM\s+ARY\b/gi, "SUMMARY")
      .replace(/\bL\s+ANGUAGES\b/gi, "LANGUAGES")
      .replace(/[\s\u200B\uFEFF⋮·:;|]+$/g, "")
      .trim();

    // Check if an actual horizontal line lies directly underneath this line
    const underline = pdfLines.find(
      (l) =>
        !l.used &&
        l.type === "h" &&
        l.y1 >= bucket.y - 2 &&
        l.y1 <= bucket.y + 16 &&
        l.x2 - l.x1 > 80
    );

    const cardRect = pdfRects.find(
      (r) =>
        !r.used &&
        r.width > 120 &&
        r.height >= 16 &&
        r.height <= 75 &&
        bucket.y >= r.top - 2 &&
        bucket.y <= r.bottom + 8 &&
        (r.fillColor || r.strokeColor)
    );

    const isTwoColRow =
      bucket.items.length === 2 && bucket.items[1].x - bucket.items[0].x > 100;

    const isHeading =
      (!isTwoColRow || Boolean(underline)) &&
      bucket.items.length <= 2 &&
      (first.fontSize >= 10.5 || first.isBold) &&
      (/^(ringkasan|summary|profil|profile|pengalaman|experience|proyek|projects|pendidikan|education|keahlian|skills|kemampuan|sertifikasi|certificates|bahasa|languages|awards|organisasi|\d+\.\s+[A-Z])/i.test(
        fullLineStr
      ) ||
        (first.str === first.str.toUpperCase() &&
          first.str.length >= 3 &&
          !first.str.includes("@")) ||
        Boolean(underline));

    const leftIcon = vectorIcons.find(
      (ic) =>
        !ic.used &&
        ic.right <= first.x + 6 &&
        first.x - ic.left < 28 &&
        Math.abs((ic.top + ic.bottom) / 2 - (bucket.y - first.fontSize * 0.35)) < 10
    );
    if (leftIcon) leftIcon.used = true;

    if (isHeading && !cardRect) {
      if (underline) underline.used = true;
      const borderBottomCss = underline
        ? `${Math.max(1, underline.thickness)}px ${underline.dashStyle} ${underline.color}`
        : "none";
      const iconPrefix = leftIcon ? `${leftIcon.svgHtml}` : "";
      const isCenteredHeading =
        bucket.items.length === 1 &&
        bucket.y < 100 &&
        Math.abs(first.x + first.width / 2 - pageWidth / 2) < 60 &&
        first.x > pageWidth * 0.12;
      const headingContentHtml =
        bucket.items.some((it) => Boolean(it.url)) || bucket.items.length > 1
          ? joinBucketItemsHtml(bucket.items, true) + inlineSuffixHtml
          : escapeHtml(fullLineStr) + inlineSuffixHtml;

      const headingFontPx = Math.max(13, Math.round(first.fontSize * pxScale * 10) / 10);
      const headingMarginTop = lastRenderedY > 0 ? Math.max(14, calcTopGapPx(bucket.y, lastRenderedY, first.fontSize, 22)) : 6;
      if (iconPrefix) {
        output.push(`
          <div style="display: flex; align-items: center; gap: 8px; border-bottom: ${borderBottomCss}; padding-bottom: 5px; margin-top: ${headingMarginTop}px; margin-bottom: 10px;">
            ${iconPrefix}
            <h2 style="font-size: ${headingFontPx}px; font-weight: ${
          first.fontWeight || 700
        }; font-family: ${first.fontFamily}; font-style: ${
          first.isItalic ? "italic" : "normal"
        }; color: ${first.color || "#111111"}; margin: 0; letter-spacing: 0.6px;">${headingContentHtml}</h2>
          </div>
        `);
      } else {
        output.push(`
          <h2 style="font-size: ${headingFontPx}px; font-weight: ${
          first.fontWeight || 700
        }; font-family: ${first.fontFamily}; font-style: ${
          first.isItalic ? "italic" : "normal"
        }; color: ${first.color || "#111111"}; ${
          isCenteredHeading ? "text-align: center;" : ""
        } border-bottom: ${borderBottomCss}; padding-bottom: 5px; margin-top: ${headingMarginTop}px; margin-bottom: 10px; letter-spacing: 0.6px;">
            ${headingContentHtml}
          </h2>
        `);
      }
      i++;
      continue;
    }

    // 2-column split (Title left, Date right)
    if (!cardRect && bucket.items.length === 2 && bucket.items[1].x - bucket.items[0].x > 100) {
      const left = bucket.items[0];
      const right = bucket.items[1];
      const rowGapTop = calcTopGapPx(bucket.y, lastRenderedY, first.fontSize, 8);
      const rightIsFlush = right.x + right.width >= rightMarginX - 24;
      if (rightIsFlush) {
        output.push(`
          <div style="display: flex; justify-content: space-between; align-items: baseline; margin-top: ${rowGapTop}px; margin-bottom: 1px; line-height: 1.32;">
            <div>${renderRunHtml(left)}${inlineSuffixHtml}</div>
            <div style="text-align: right; white-space: nowrap;">${renderRunHtml(right)}</div>
          </div>
        `);
      } else {
        const w0 = Math.max(15, Math.min(80, Math.round(((right.x - contentLeft) / contentWidth) * 100)));
        const w1 = 100 - w0;
        output.push(`
          <div style="display: flex; align-items: baseline; margin-top: ${rowGapTop}px; margin-bottom: 1px; line-height: 1.32;">
            <span style="width: ${w0}%;">${renderRunHtml(left)}${inlineSuffixHtml}</span>
            <span style="width: ${w1}%;">${renderRunHtml(right)}</span>
          </div>
        `);
      }
      i++;
      continue;
    }

    // 3-column split with proportional column widths from actual PDF x-coordinates
    if (!cardRect && bucket.items.length === 3 && bucket.items[2].x - bucket.items[0].x > 160) {
      const [c0, c1, c2] = bucket.items;
      const w0 = Math.max(15, Math.min(70, ((c1.x - contentLeft) / contentWidth) * 100));
      const w1 = Math.max(12, Math.min(60, ((c2.x - c1.x) / contentWidth) * 100));
      const w2 = Math.max(10, 100 - w0 - w1);
      const c2FlushRight = c2.x + c2.width >= rightMarginX - 24;
      const rowGapTop = calcTopGapPx(bucket.y, lastRenderedY, first.fontSize, 4);
      output.push(`
        <div style="display: flex; align-items: center; margin-top: ${rowGapTop}px; padding: 2px 0; line-height: 1.3;">
          <span style="width: ${w0.toFixed(1)}%;">${renderRunHtml(c0)}</span>
          <span style="width: ${w1.toFixed(1)}%;">${renderRunHtml(c1)}</span>
          <span style="width: ${w2.toFixed(1)}%; ${c2FlushRight ? "text-align: right;" : "text-align: left;"}">${renderRunHtml(c2)}</span>
        </div>
      `);
      i++;
      continue;
    }

    // 4-column split with proportional column widths from actual PDF x-coordinates
    if (!cardRect && bucket.items.length === 4 && bucket.items[3].x - bucket.items[0].x > 180) {
      const [c0, c1, c2, c3] = bucket.items;
      const w0 = Math.max(10, Math.min(50, ((c1.x - contentLeft) / contentWidth) * 100));
      const w1 = Math.max(10, Math.min(50, ((c2.x - c1.x) / contentWidth) * 100));
      const w2 = Math.max(10, Math.min(50, ((c3.x - c2.x) / contentWidth) * 100));
      const w3 = Math.max(10, 100 - w0 - w1 - w2);
      const c3FlushRight = c3.x + c3.width >= rightMarginX - 24;
      const rowGapTop = calcTopGapPx(bucket.y, lastRenderedY, first.fontSize, 4);
      output.push(`
        <div style="display: flex; align-items: center; margin-top: ${rowGapTop}px; padding: 2px 0; line-height: 1.3;">
          <span style="width: ${w0.toFixed(1)}%;">${renderRunHtml(c0)}</span>
          <span style="width: ${w1.toFixed(1)}%;">${renderRunHtml(c1)}</span>
          <span style="width: ${w2.toFixed(1)}%;">${renderRunHtml(c2)}</span>
          <span style="width: ${w3.toFixed(1)}%; ${c3FlushRight ? "text-align: right;" : "text-align: left;"}">${renderRunHtml(c3)}</span>
        </div>
      `);
      i++;
      continue;
    }

    // Callout / Card / Box enclosing one or multiple consecutive lines
    if (cardRect) {
      cardRect.used = true;
      const cardLines = [bucket];
      let k = i + 1;
      while (k < buckets.length) {
        const nb = buckets[k];
        if (nb.y >= cardRect.top - 2 && nb.y <= cardRect.bottom + 8) {
          cardLines.push(nb);
          k++;
        } else {
          break;
        }
      }
      const b = cardRect.strokeColor
        ? `border: ${Math.max(1, cardRect.strokeWidth || 1)}px solid ${cardRect.strokeColor};`
        : "";
      const bg = cardRect.fillColor ? `background-color: ${cardRect.fillColor};` : "";
      const boxLinesHtml = cardLines
        .map(
          (cb, idx) =>
            `<div style="margin: ${idx === 0 ? "0" : "4px 0 0 0"}; line-height: 1.5;">${
              joinBucketItemsHtml(cb.items, true) + (idx === 0 ? inlineSuffixHtml : "")
            }</div>`
        )
        .join("");
      output.push(`
        <div style="${bg} ${b} padding: 10px 14px; border-radius: ${
        cardRect.isRounded ? "6px" : "2px"
      }; margin: 8px 0;">
          ${boxLinesHtml}
        </div>
      `);
      prevY = cardLines[cardLines.length - 1].y;
      i = k;
      continue;
    }

    const isCenteredLine =
      bucket.items.length === 1 &&
      bucket.y < 110 &&
      Math.abs(first.x + first.width / 2 - pageWidth / 2) < 70 &&
      first.x > pageWidth * 0.08;
    const lineHtml = joinBucketItemsHtml(bucket.items, false) + inlineSuffixHtml;

    const lineTopGap = calcTopGapPx(bucket.y, lastRenderedY, first.fontSize, 2);
    if (leftIcon) {
      output.push(`
        <table class="pdf-contact-row" style="border: none !important; border-collapse: collapse !important; margin: ${lineTopGap}px 0 2px 0 !important; padding: 0 !important; width: auto !important; background: transparent !important;">
          <tbody>
            <tr style="border: none !important; background: transparent !important;">
              <td class="pdf-contact-cell" style="border: none !important; padding: 0 8px 0 0 !important; vertical-align: middle !important; width: 16px !important; text-align: center !important; background: transparent !important;">
                ${leftIcon.svgHtml}
              </td>
              <td class="pdf-contact-cell" style="border: none !important; padding: 0 !important; vertical-align: middle !important; background: transparent !important;">
                ${lineHtml}
              </td>
            </tr>
          </tbody>
        </table>
      `);
    } else {
      output.push(`
        <p style="margin: ${lineTopGap}px 0 1px 0; line-height: 1.3; ${
          isCenteredLine ? "text-align: center;" : ""
        }">
          ${lineHtml}
        </p>
      `);
    }

    i++;
  }

  // Flush any remaining tables, lines, images, and icons below the last text line
  flushVisualsBeforeY(pageHeight + 100, prevY);
}
