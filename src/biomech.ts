/**
 * 시상면 2D 관절 각도와 준정적(quasi-static) 관절 모멘트 근사.
 *
 * 분절 질량 비율과 질량중심 위치는 Winter (2009) 표(Dempster 모델)를 따른다.
 *   HAT(머리·팔·몸통)  대전자 → 어깨관절   질량 0.678, 질량중심 근위에서 0.626
 *   허벅지             대전자 → 무릎관절   질량 0.100, 질량중심 근위에서 0.433
 *   정강이             무릎관절 → 안쪽 복사뼈 질량 0.0465, 질량중심 근위에서 0.433
 *   발                 질량 0.0145, 질량중심 0.5
 */

export interface P2 {
  x: number;
  y: number;
}

export interface Leg {
  shoulder: P2;
  hip: P2;
  knee: P2;
  ankle: P2;
  heel: P2;
  toe: P2;
}

export const WINTER = {
  hat: { mass: 0.678, com: 0.626 },
  thigh: { mass: 0.1, com: 0.433 },
  shank: { mass: 0.0465, com: 0.433 },
  foot: { mass: 0.0145, com: 0.5 },
} as const;

export const G = 9.81;

/** MediaPipe Pose 33점 중 다리 쪽 번호 */
export const LEG_INDEX = {
  left: { shoulder: 11, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31 },
  right: { shoulder: 12, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32 },
} as const;

export type SideName = keyof typeof LEG_INDEX;

export function lerp(a: P2, b: P2, t: number): P2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** 꼭짓점 b에서 a와 c가 이루는 각(도). 곧게 펴면 180 */
export function angleAt(a: P2, b: P2, c: P2): number {
  const ux = a.x - b.x;
  const uy = a.y - b.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  const nu = Math.hypot(ux, uy);
  const nv = Math.hypot(vx, vy);
  if (nu === 0 || nv === 0) return NaN;
  const cos = Math.min(1, Math.max(-1, (ux * vx + uy * vy) / (nu * nv)));
  return (Math.acos(cos) * 180) / Math.PI;
}

export interface Angles {
  hip: number;
  knee: number;
  ankle: number;
}

/** 고관절(몸통-허벅지), 무릎(허벅지-정강이), 발목(정강이-발) 각도 */
export function jointAngles(l: Leg): Angles {
  return {
    hip: angleAt(l.shoulder, l.hip, l.knee),
    knee: angleAt(l.hip, l.knee, l.ankle),
    ankle: angleAt(l.knee, l.ankle, l.toe),
  };
}

/** 발뒤꿈치 → 발끝 방향이 +x면 1, -x면 -1 (사람이 화면 어느 쪽을 보는지) */
export function facing(l: Leg): 1 | -1 {
  return l.toe.x - l.heel.x >= 0 ? 1 : -1;
}

export interface Moments {
  /** 무릎 신전 모멘트, 다리 한쪽 기준 N·m (양수 = 펴는 쪽 힘이 필요) */
  knee: number;
  /** 고관절 신전 모멘트, 다리 한쪽 기준 N·m */
  hip: number;
}

/**
 * 준정적 모멘트. 관성(가속도)을 무시하고 중력만으로 계산한다.
 * 의자에서 엉덩이가 떨어진 뒤(발만 몸을 받칠 때)에만 의미가 있다.
 * 좌우 다리가 몸무게를 반씩 나눠 진다고 가정한다.
 *
 * @param l    미터 단위 좌표(수평 x). y 방향은 쓰지 않는다
 * @param mass 체중 kg
 */
export function quasiStaticMoments(l: Leg, mass: number): Moments {
  const f = facing(l);
  const hatCom = lerp(l.hip, l.shoulder, WINTER.hat.com);
  const thighCom = lerp(l.hip, l.knee, WINTER.thigh.com);

  const mHat = (WINTER.hat.mass * mass) / 2; // 한쪽 다리 몫
  const mThigh = WINTER.thigh.mass * mass;

  // 고관절: HAT 질량중심이 고관절보다 앞에 있으면 몸통이 앞으로 숙여지려 하므로 신전 모멘트 필요
  const hip = mHat * G * (hatCom.x - l.hip.x) * f;

  // 무릎: 무릎 위 질량(HAT 반 + 허벅지)의 질량중심이 무릎보다 뒤에 있으면 무릎이 굽혀지려 하므로 신전 모멘트 필요
  const mAbove = mHat + mThigh;
  const comX = (mHat * hatCom.x + mThigh * thighCom.x) / mAbove;
  const knee = mAbove * G * (l.knee.x - comX) * f;

  return { knee, hip };
}

/** 최근 n개 평균 */
export class MovingAverage {
  private buf: number[] = [];
  constructor(private readonly n: number) {}
  push(v: number): number {
    if (Number.isFinite(v)) {
      this.buf.push(v);
      if (this.buf.length > this.n) this.buf.shift();
    }
    if (this.buf.length === 0) return NaN;
    return this.buf.reduce((s, x) => s + x, 0) / this.buf.length;
  }
  reset(): void {
    this.buf = [];
  }
}

export type Phase = "unknown" | "sit" | "rise" | "stand";

export interface RepEvent {
  t: number;
  count: number;
}

export interface CounterState {
  phase: Phase;
  count: number;
  /** 첫 일어서기 시작 시각(초). 아직이면 null */
  startT: number | null;
  /** 5회째 선 시각(초). 아직이면 null */
  fifthT: number | null;
  /** 엉덩이가 의자에서 떨어져 발만으로 몸을 받치는 중인지 */
  loaded: boolean;
}

/**
 * 5회 의자 일어서기 세기.
 *  - 앉음: 무릎 < 115° 이고 고관절 < 125°
 *  - 섬:   무릎 > 155° 이고 고관절 > 150°
 *  - 시작: 앉은 상태에서 고관절 각도가 앉은 기준보다 10° 이상 줄어든 순간(몸통을 앞으로 숙이기 시작)
 *  - 끝:   다섯 번째로 선 순간
 *  - 엉덩이 떨어짐: 고관절 높이가 앉은 높이보다 허벅지 길이의 8% 이상 올라감
 */
export class SitToStandCounter {
  readonly target = 5;
  private s: CounterState = {
    phase: "unknown",
    count: 0,
    startT: null,
    fifthT: null,
    loaded: false,
  };
  private seatHipAngle = NaN;
  private seatHipY = NaN;
  private sitSamples: { a: number; y: number }[] = [];

  get state(): CounterState {
    return { ...this.s };
  }

  reset(): void {
    this.s = {
      phase: "unknown",
      count: 0,
      startT: null,
      fifthT: null,
      loaded: false,
    };
    this.seatHipAngle = NaN;
    this.seatHipY = NaN;
    this.sitSamples = [];
  }

  /**
   * @param t        초
   * @param a        관절 각도
   * @param hipY     화면 좌표 고관절 높이(아래로 갈수록 큼, 픽셀)
   * @param thighLen 화면 좌표 허벅지 길이(픽셀)
   */
  update(t: number, a: Angles, hipY: number, thighLen: number): CounterState {
    const sitting = a.knee < 115 && a.hip < 125;
    const standing = a.knee > 155 && a.hip > 150;

    if (sitting) {
      if (this.s.phase !== "sit") this.sitSamples = [];
      this.s.phase = "sit";
      this.sitSamples.push({ a: a.hip, y: hipY });
      if (this.sitSamples.length > 30) this.sitSamples.shift();
      this.seatHipAngle = median(this.sitSamples.map((p) => p.a));
      this.seatHipY = median(this.sitSamples.map((p) => p.y));
      if (
        this.s.startT === null &&
        this.s.count === 0 &&
        a.hip < this.seatHipAngle - 10
      ) {
        this.s.startT = t;
      }
    } else if (standing) {
      if (this.s.phase === "sit" || this.s.phase === "rise") {
        this.s.count += 1;
        if (this.s.startT === null) this.s.startT = t;
        if (this.s.count === this.target && this.s.fifthT === null)
          this.s.fifthT = t;
      }
      this.s.phase = "stand";
    } else if (this.s.phase === "sit") {
      this.s.phase = "rise";
      if (this.s.startT === null && this.s.count === 0) this.s.startT = t;
    }

    const lifted =
      Number.isFinite(this.seatHipY) && hipY < this.seatHipY - 0.08 * thighLen;
    this.s.loaded =
      this.s.phase === "stand" || (this.s.phase !== "unknown" && lifted);
    return this.state;
  }

  /** 출발부터 5회째까지 걸린 시간(초) */
  get fiveRepTime(): number | null {
    const { startT, fifthT } = this.s;
    return startT !== null && fifthT !== null ? fifthT - startT : null;
  }
}

function median(xs: number[]): number {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((p, q) => p - q);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** 좌우 중 잘 보이는 쪽(가시도 합이 큰 쪽) */
export function pickSide(visibility: (i: number) => number): SideName {
  const score = (side: SideName) => {
    const ix = LEG_INDEX[side];
    return (
      visibility(ix.hip) +
      visibility(ix.knee) +
      visibility(ix.ankle) +
      visibility(ix.heel) +
      visibility(ix.toe)
    );
  };
  return score("left") >= score("right") ? "left" : "right";
}

export function legFrom(
  points: ArrayLike<P2>,
  side: SideName,
  sx = 1,
  sy = 1,
): Leg {
  const ix = LEG_INDEX[side];
  const p = (i: number): P2 => ({ x: points[i].x * sx, y: points[i].y * sy });
  return {
    shoulder: p(ix.shoulder),
    hip: p(ix.hip),
    knee: p(ix.knee),
    ankle: p(ix.ankle),
    heel: p(ix.heel),
    toe: p(ix.toe),
  };
}
