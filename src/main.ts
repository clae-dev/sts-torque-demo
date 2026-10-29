import "./style.css";
import type {
  PoseLandmarker,
  NormalizedLandmark,
  Landmark,
} from "@mediapipe/tasks-vision";
import { createPoseLandmarker } from "./pose";
import {
  jointAngles,
  legFrom,
  LEG_INDEX,
  MovingAverage,
  quasiStaticMoments,
  SitToStandCounter,
  type Leg,
  type P2,
  type Phase,
  type SideName,
} from "./biomech";
import { drawChart } from "./chart";

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

const view = $<HTMLCanvasElement>("view");
const video = $<HTMLVideoElement>("video");
const statusEl = $("status");
const countEl = $("count-n");
const phaseEl = $("phase");
const ofEl = $("count-of");
const massEl = $<HTMLInputElement>("mass");
const btnSample = $<HTMLButtonElement>("btn-sample");
const btnCam = $<HTMLButtonElement>("btn-cam");
const btnCsv = $<HTMLButtonElement>("btn-csv");
const fileEl = $<HTMLInputElement>("file");
const chartAngle = $<HTMLCanvasElement>("chart-angle");
const chartMoment = $<HTMLCanvasElement>("chart-moment");

const KNEE = "#0e7c7b";
const HIP = "#c7831a";
const CAM_WINDOW = 20;

const PHASE_LABEL: Record<Phase, string> = {
  unknown: "자세를 찾는 중",
  sit: "앉음",
  rise: "일어서는 중",
  stand: "섬",
};

type Mode = "idle" | "file" | "cam";

interface Rec {
  t: number[];
  hip: number[];
  knee: number[];
  ankle: number[];
  mKnee: number[];
  mHip: number[];
  phase: Phase[];
  count: number[];
  marks: number[];
}

let pose: PoseLandmarker | null = null;
let mode: Mode = "idle";
let lastTs = 0;
let camStart = 0;
let stream: MediaStream | null = null;
let rec: Rec = emptyRec();
const counter = new SitToStandCounter();
const ma = {
  hip: new MovingAverage(5),
  knee: new MovingAverage(5),
  ankle: new MovingAverage(5),
  mk: new MovingAverage(5),
  mh: new MovingAverage(5),
};
const vis = { left: 0, right: 0, frames: 0 };
let side: SideName = "left";
let peak = { knee: NaN, hip: NaN };

function emptyRec(): Rec {
  return {
    t: [],
    hip: [],
    knee: [],
    ankle: [],
    mKnee: [],
    mHip: [],
    phase: [],
    count: [],
    marks: [],
  };
}

function resetSession(): void {
  rec = emptyRec();
  counter.reset();
  Object.values(ma).forEach((m) => m.reset());
  vis.left = vis.right = vis.frames = 0;
  peak = { knee: NaN, hip: NaN };
  btnCsv.disabled = true;
  renderReadout();
  renderCharts();
}

function mass(): number {
  const v = parseFloat(massEl.value);
  return Number.isFinite(v) && v >= 25 && v <= 200 ? v : 65;
}

// ---------- 입력 ----------

async function ensurePose(): Promise<PoseLandmarker> {
  if (!pose) {
    statusEl.textContent = "모델을 불러오는 중입니다";
    pose = await createPoseLandmarker();
  }
  return pose;
}

let session = 0;
const STEP = 1 / 30;

function seek(t: number): Promise<void> {
  return new Promise((resolve) => {
    video.addEventListener("seeked", () => resolve(), { once: true });
    video.currentTime = t;
  });
}

/** 영상 파일은 재생하지 않고 1/30초씩 이동하며 프레임마다 계산한다(프레임 누락 없음, 같은 영상이면 같은 결과) */
async function playFile(
  src: string,
  label: string,
  note: string,
): Promise<void> {
  stopCam();
  const my = ++session;
  // 이전 영상의 추적 상태가 남지 않게 모델을 새로 만든다
  if (pose) {
    pose.close();
    pose = null;
  }
  await ensurePose();
  if (my !== session) return;
  resetSession();
  mode = "file";
  video.pause();
  video.srcObject = null;
  video.src = src;
  await new Promise<void>((resolve, reject) => {
    video.addEventListener("loadeddata", () => resolve(), { once: true });
    video.addEventListener("error", () => reject(new Error("load")), {
      once: true,
    });
  }).catch(() => {
    statusEl.textContent =
      "영상을 열 수 없습니다. mp4(H.264) 파일인지 확인해 주세요";
    mode = "idle";
  });
  if (mode !== "file" || my !== session) return;
  const dur = video.duration;
  const tsBase = lastTs + 1000;
  massUsed = mass();
  const n = Math.floor(dur / STEP);
  for (let i = 0; i <= n; i++) {
    if (my !== session) return;
    const t = i * STEP;
    await seek(Math.min(t, dur - 0.001));
    if (my !== session) return;
    const ts = tsBase + Math.round(t * 1000);
    lastTs = ts;
    analyze(t, ts);
    if (i % 3 === 0)
      statusEl.textContent = `${label} 분석 중 ${Math.round((i / n) * 100)}%`;
  }
  mode = "idle";
  const c = counter.state.count;
  statusEl.textContent =
    (c >= 5
      ? "분석을 마쳤습니다."
      : `분석을 마쳤습니다. 일어선 횟수가 ${c}회라 5회 시간은 계산하지 않았습니다.`) +
    note;
}

async function startCam(): Promise<void> {
  await ensurePose();
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch {
    statusEl.textContent =
      "웹캠을 쓸 수 없습니다. 브라우저의 카메라 권한을 확인해 주세요";
    return;
  }
  session++;
  resetSession();
  mode = "cam";
  video.removeAttribute("src");
  video.srcObject = stream;
  video.playbackRate = 1;
  await video.play();
  camStart = performance.now();
  btnCam.textContent = "웹캠 끄기";
  statusEl.textContent =
    "옆모습이 화면에 다 들어오게 앉아 주세요. 발끝까지 보여야 합니다";
  video.requestVideoFrameCallback(onFrame);
}

function stopCam(): void {
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  if (mode === "cam") {
    mode = "idle";
    statusEl.textContent = rec.t.length
      ? "웹캠을 껐습니다. CSV로 기록을 저장할 수 있습니다"
      : "웹캠을 껐습니다";
  }
  btnCam.textContent = "웹캠 켜기";
}

btnSample.addEventListener("click", () =>
  playFile(
    `${import.meta.env.BASE_URL}sample.mp4`,
    "예시 영상",
    " 예시 영상은 AI로 생성한 영상입니다(일어서기 2회 클립을 3번 이어 붙임).",
  ),
);
btnCam.addEventListener("click", () => (stream ? stopCam() : startCam()));
fileEl.addEventListener("change", () => {
  const f = fileEl.files?.[0];
  if (f) playFile(URL.createObjectURL(f), f.name, "");
  fileEl.value = "";
});
btnCsv.addEventListener("click", downloadCsv);
massEl.addEventListener("change", recomputeMoments);

// ---------- 프레임 처리 ----------

// 체중을 바꾸면 기록된 각 프레임의 모멘트는 체중에 비례하므로 다시 곱한다
let massUsed = 65;
function recomputeMoments(): void {
  const k = mass() / massUsed;
  massUsed = mass();
  rec.mKnee = rec.mKnee.map((v) => v * k);
  rec.mHip = rec.mHip.map((v) => v * k);
  peak = { knee: peak.knee * k, hip: peak.hip * k };
  renderReadout();
  renderCharts();
}

function onFrame(now: number): void {
  if (mode !== "cam" || !pose) return;
  const ts = Math.max(lastTs + 1, Math.round(performance.now()));
  lastTs = ts;
  massUsed = mass();
  analyze((now - camStart) / 1000, ts);
  video.requestVideoFrameCallback(onFrame);
}

function analyze(t: number, ts: number): void {
  if (!pose) return;
  const res = pose.detectForVideo(video, ts);
  const lm = res.landmarks[0];
  const wl = res.worldLandmarks[0];
  if (lm && wl) processPose(t, lm, wl);
  else drawFrame(null, null);
}

function processPose(
  t: number,
  lm: NormalizedLandmark[],
  wl: Landmark[],
): void {
  const W = video.videoWidth;
  const H = video.videoHeight;

  // 처음 15프레임 동안 잘 보이는 쪽을 모으고, 그 뒤로는 고정
  if (vis.frames < 15) {
    for (const s of ["left", "right"] as const) {
      const ix = LEG_INDEX[s];
      vis[s] += [ix.hip, ix.knee, ix.ankle, ix.heel, ix.toe].reduce(
        (a, i) => a + (lm[i].visibility ?? 0),
        0,
      );
    }
    vis.frames++;
    side = vis.left >= vis.right ? "left" : "right";
  }

  const px = legFrom(lm, side, W, H);
  const world = legFrom(wl, side);
  const raw = jointAngles(px);
  const a = {
    hip: ma.hip.push(raw.hip),
    knee: ma.knee.push(raw.knee),
    ankle: ma.ankle.push(raw.ankle),
  };
  const thighPx = Math.hypot(px.hip.x - px.knee.x, px.hip.y - px.knee.y);
  const before = counter.state.count;
  const st = counter.update(t, a, px.hip.y, thighPx);
  if (st.count > before) rec.marks.push(t);

  const m = quasiStaticMoments(world, mass());
  const mk = ma.mk.push(m.knee);
  const mh = ma.mh.push(m.hip);
  const mKnee = st.loaded ? mk : NaN;
  const mHip = st.loaded ? mh : NaN;
  if (Number.isFinite(mKnee) && !(mKnee <= peak.knee)) peak.knee = mKnee;
  if (Number.isFinite(mHip) && !(mHip <= peak.hip)) peak.hip = mHip;

  rec.t.push(t);
  rec.hip.push(a.hip);
  rec.knee.push(a.knee);
  rec.ankle.push(a.ankle);
  rec.mKnee.push(mKnee);
  rec.mHip.push(mHip);
  rec.phase.push(st.phase);
  rec.count.push(st.count);
  btnCsv.disabled = false;

  drawFrame(lm, px, a);
  renderReadout();
  renderCharts();
}

// ---------- 그리기 ----------

const BODY: [number, number][] = [
  [11, 12],
  [11, 23],
  [12, 24],
  [23, 24],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [23, 25],
  [25, 27],
  [27, 29],
  [29, 31],
  [27, 31],
  [24, 26],
  [26, 28],
  [28, 30],
  [30, 32],
  [28, 32],
];

function drawFrame(
  lm: NormalizedLandmark[] | null,
  leg: Leg | null,
  a?: { hip: number; knee: number },
): void {
  const W = video.videoWidth;
  const H = video.videoHeight;
  if (!W || !H) return;
  if (view.width !== W || view.height !== H) {
    view.width = W;
    view.height = H;
  }
  const ctx = view.getContext("2d")!;
  ctx.drawImage(video, 0, 0, W, H);
  ctx.fillStyle = "rgba(16, 24, 29, 0.28)";
  ctx.fillRect(0, 0, W, H);
  if (!lm || !leg || !a) return;

  const u = Math.max(W, H) / 1000; // 해상도에 맞춘 선 굵기 단위
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.lineWidth = 2.5 * u;
  ctx.beginPath();
  for (const [i, j] of BODY) {
    ctx.moveTo(lm[i].x * W, lm[i].y * H);
    ctx.lineTo(lm[j].x * W, lm[j].y * H);
  }
  ctx.stroke();

  const seg = (p: P2, q: P2, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 6 * u;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
  };
  seg(leg.shoulder, leg.hip, "#ffffff");
  seg(leg.hip, leg.knee, "#ffffff");
  seg(leg.knee, leg.ankle, "#ffffff");
  seg(leg.ankle, leg.toe, "#ffffff");

  arc(ctx, leg.hip, leg.shoulder, leg.knee, HIP, a.hip, u);
  arc(ctx, leg.knee, leg.hip, leg.ankle, KNEE, a.knee, u);

  for (const p of [leg.shoulder, leg.hip, leg.knee, leg.ankle, leg.toe]) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 6 * u, 0, Math.PI * 2);
    ctx.fill();
  }
}

function arc(
  ctx: CanvasRenderingContext2D,
  b: P2,
  a: P2,
  c: P2,
  color: string,
  deg: number,
  u: number,
): void {
  if (!Number.isFinite(deg)) return;
  const r = 46 * u;
  const t1 = Math.atan2(a.y - b.y, a.x - b.x);
  const t2 = Math.atan2(c.y - b.y, c.x - b.x);
  let d = t2 - t1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  ctx.fillStyle = color + "55";
  ctx.strokeStyle = color;
  ctx.lineWidth = 4 * u;
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.arc(b.x, b.y, r, t1, t1 + d, d < 0);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(b.x, b.y, r, t1, t1 + d, d < 0);
  ctx.stroke();

  // 각도 숫자: 호의 바깥쪽(이등분선 반대편)에 둔다
  const mid = t1 + d / 2 + Math.PI;
  const lx = b.x + Math.cos(mid) * r * 1.9;
  const ly = b.y + Math.sin(mid) * r * 1.9;
  const label = `${Math.round(deg)}°`;
  ctx.font = `800 ${Math.round(30 * u)}px "Pretendard Variable", Pretendard, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = color;
  roundRect(ctx, lx - tw / 2 - 10 * u, ly - 21 * u, tw + 20 * u, 42 * u, 8 * u);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.fillText(label, lx, ly + 1 * u);
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function renderCharts(): void {
  const tEnd = rec.t.length ? rec.t[rec.t.length - 1] : 0;
  let xMin = 0;
  let xMax: number;
  if (mode === "cam") {
    xMax = Math.max(CAM_WINDOW, tEnd);
    xMin = xMax - CAM_WINDOW;
  } else {
    xMax =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : Math.max(10, tEnd);
  }
  drawChart(chartAngle, {
    t: rec.t,
    series: [
      { values: rec.knee, color: KNEE },
      { values: rec.hip, color: HIP },
    ],
    xMin,
    xMax,
    yMin: 40,
    yMax: 190,
    yTicks: [60, 90, 120, 150, 180],
    marks: rec.marks,
  });
  const top = Math.max(
    60,
    Math.ceil(Math.max(peak.knee || 0, peak.hip || 0) / 20) * 20 + 10,
  );
  const step = top > 120 ? 40 : 20;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  drawChart(chartMoment, {
    t: rec.t,
    series: [
      { values: rec.mKnee, color: KNEE },
      { values: rec.mHip, color: HIP },
    ],
    xMin,
    xMax,
    yMin: -10,
    yMax: top,
    yTicks: ticks,
    marks: rec.marks,
    refLines: [0],
  });
}

function fmt(v: number, d = 0): string {
  return Number.isFinite(v) ? v.toFixed(d) : "-";
}

function renderReadout(): void {
  const st = counter.state;
  countEl.textContent = String(Math.min(st.count, 99));
  ofEl.textContent = st.count > 5 ? "회" : "/5";
  phaseEl.textContent = rec.t.length ? PHASE_LABEL[st.phase] : "대기";
  const time = counter.fiveRepTime;
  $("r-time").textContent = time === null ? "-" : time.toFixed(1);
  $("r-knee").textContent = fmt(peak.knee);
  $("r-hip").textContent = fmt(peak.hip);
  $("r-knee-kg").textContent = fmt(peak.knee / mass(), 2);
  $("r-hip-kg").textContent = fmt(peak.hip / mass(), 2);
  $("r-side").textContent = rec.t.length
    ? rec.t.length.toLocaleString("ko-KR")
    : "-";
}

function downloadCsv(): void {
  const head =
    "t_s,side,hip_deg,knee_deg,ankle_deg,knee_moment_Nm,hip_moment_Nm,knee_moment_Nm_per_kg,phase,count";
  const m = mass();
  const rows = rec.t.map((t, i) =>
    [
      t.toFixed(3),
      side,
      fmt(rec.hip[i], 1),
      fmt(rec.knee[i], 1),
      fmt(rec.ankle[i], 1),
      fmt(rec.mKnee[i], 2),
      fmt(rec.mHip[i], 2),
      fmt(rec.mKnee[i] / m, 3),
      rec.phase[i],
      rec.count[i],
    ].join(","),
  );
  const blob = new Blob([[head, ...rows].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "sit_to_stand.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

window.addEventListener("resize", renderCharts);

// 자동 점검용: 현재 결과 요약
(window as unknown as { stsResult: () => unknown }).stsResult = () => ({
  frames: rec.t.length,
  side,
  count: counter.state.count,
  fiveRepTime: counter.fiveRepTime,
  peakKnee: peak.knee,
  peakHip: peak.hip,
  kneeRange: [
    Math.min(...rec.knee.filter(Number.isFinite)),
    Math.max(...rec.knee.filter(Number.isFinite)),
  ],
  hipRange: [
    Math.min(...rec.hip.filter(Number.isFinite)),
    Math.max(...rec.hip.filter(Number.isFinite)),
  ],
  mode,
  marks: rec.marks.map((t) => +t.toFixed(2)),
  startT: counter.state.startT,
});

ensurePose()
  .then(() => {
    statusEl.textContent =
      "예시 영상을 보거나, 옆에서 찍은 의자 일어서기 영상을 올려 주세요";
  })
  .catch(() => {
    statusEl.textContent =
      "자세 추정 모델을 불러오지 못했습니다. 새로고침해 주세요";
  });
renderReadout();
renderCharts();
