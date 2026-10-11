export interface Series {
  values: Float64Array | number[];
  color: string;
}

export interface ChartOptions {
  t: number[];
  series: Series[];
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  yTicks: number[];
  /** 세로 표시선(일어선 순간 등) */
  marks?: number[];
  /** 가로 참고선 */
  refLines?: number[];
}

const GRID = "#dde3e5";
const AXIS_TEXT = "#85929a";
const MARK = "#b9c3c7";

/** 캔버스에 시계열 선 그래프. NaN은 선을 끊는다 */
export function drawChart(canvas: HTMLCanvasElement, o: ChartOptions): void {
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (cssW === 0 || cssH === 0) return;
  if (
    canvas.width !== Math.round(cssW * dpr) ||
    canvas.height !== Math.round(cssH * dpr)
  ) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const padL = 36;
  const padR = 8;
  const padT = 6;
  const padB = 22;
  const w = cssW - padL - padR;
  const h = cssH - padT - padB;
  const xSpan = Math.max(1e-6, o.xMax - o.xMin);
  const X = (t: number) => padL + ((t - o.xMin) / xSpan) * w;
  const Y = (v: number) => padT + (1 - (v - o.yMin) / (o.yMax - o.yMin)) * h;

  ctx.font = '11px "Pretendard Variable", Pretendard, system-ui, sans-serif';
  ctx.textBaseline = "middle";

  // 가로 눈금
  ctx.lineWidth = 1;
  for (const v of o.yTicks) {
    const y = Math.round(Y(v)) + 0.5;
    ctx.strokeStyle = GRID;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + w, y);
    ctx.stroke();
    ctx.fillStyle = AXIS_TEXT;
    ctx.textAlign = "right";
    ctx.fillText(String(v), padL - 6, y);
  }

  // 세로 시간 눈금
  const step = niceStep(xSpan / 6);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let t = Math.ceil(o.xMin / step) * step; t <= o.xMax + 1e-9; t += step) {
    ctx.fillStyle = AXIS_TEXT;
    ctx.fillText(`${+t.toFixed(1)}초`, X(t), padT + h + 6);
  }

  if (o.refLines) {
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = MARK;
    for (const v of o.refLines) {
      const y = Math.round(Y(v)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + w, y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  if (o.marks) {
    ctx.strokeStyle = MARK;
    for (const t of o.marks) {
      if (t < o.xMin || t > o.xMax) continue;
      const x = Math.round(X(t)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + h);
      ctx.stroke();
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(padL, padT, w, h);
  ctx.clip();
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const s of o.series) {
    ctx.strokeStyle = s.color;
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i < o.t.length; i++) {
      const v = s.values[i];
      if (o.t[i] < o.xMin || !Number.isFinite(v)) {
        pen = false;
        continue;
      }
      const x = X(o.t[i]);
      const y = Y(v);
      if (pen) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
      pen = true;
    }
    ctx.stroke();
  }
  ctx.restore();
}

function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}
