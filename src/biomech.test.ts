import { describe, expect, it } from "vitest";
import {
  angleAt,
  jointAngles,
  quasiStaticMoments,
  SitToStandCounter,
  type Leg,
  G,
  WINTER,
} from "./biomech";

// 오른쪽(+x)을 보는 사람, y는 아래로 증가 (화면 좌표와 같음)
const standing: Leg = {
  shoulder: { x: 0, y: -1.4 },
  hip: { x: 0, y: -0.9 },
  knee: { x: 0, y: -0.45 },
  ankle: { x: 0, y: 0 },
  heel: { x: -0.05, y: 0.02 },
  toe: { x: 0.15, y: 0.02 },
};

describe("angleAt", () => {
  it("곧은 선은 180도, 직각은 90도", () => {
    expect(
      angleAt({ x: 0, y: -1 }, { x: 0, y: 0 }, { x: 0, y: 1 }),
    ).toBeCloseTo(180);
    expect(angleAt({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(
      90,
    );
  });
  it("같은 점이면 NaN", () => {
    expect(angleAt({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeNaN();
  });
});

describe("jointAngles", () => {
  it("곧게 선 자세는 고관절·무릎 180도", () => {
    const a = jointAngles(standing);
    expect(a.hip).toBeCloseTo(180);
    expect(a.knee).toBeCloseTo(180);
  });
  it("앉은 자세는 고관절·무릎 약 90도", () => {
    const sit: Leg = {
      ...standing,
      shoulder: { x: -0.45, y: -0.95 },
      hip: { x: -0.45, y: -0.45 },
      knee: { x: 0, y: -0.45 },
    };
    const a = jointAngles(sit);
    expect(a.hip).toBeCloseTo(90);
    expect(a.knee).toBeCloseTo(90);
  });
});

describe("quasiStaticMoments", () => {
  it("일직선으로 서면 모멘트 0", () => {
    const m = quasiStaticMoments(standing, 70);
    expect(m.knee).toBeCloseTo(0);
    expect(m.hip).toBeCloseTo(0);
  });

  it("엉덩이를 뒤로 뺀 반쯤 일어선 자세: 무릎·고관절 모두 신전 모멘트(양수)", () => {
    const half: Leg = {
      ...standing,
      knee: { x: 0.15, y: -0.4 },
      hip: { x: -0.2, y: -0.7 },
      shoulder: { x: 0.1, y: -1.1 },
    };
    const m = quasiStaticMoments(half, 70);
    expect(m.knee).toBeGreaterThan(0);
    expect(m.hip).toBeGreaterThan(0);
  });

  it("좌우를 뒤집어도(왼쪽을 보는 사람) 같은 값", () => {
    const half: Leg = {
      ...standing,
      knee: { x: 0.15, y: -0.4 },
      hip: { x: -0.2, y: -0.7 },
      shoulder: { x: 0.1, y: -1.1 },
    };
    const mirror = Object.fromEntries(
      Object.entries(half).map(([k, p]) => [k, { x: -p.x, y: p.y }]),
    ) as unknown as Leg;
    const a = quasiStaticMoments(half, 70);
    const b = quasiStaticMoments(mirror, 70);
    expect(b.knee).toBeCloseTo(a.knee);
    expect(b.hip).toBeCloseTo(a.hip);
  });

  it("손계산과 일치", () => {
    const l: Leg = {
      ...standing,
      hip: { x: -0.2, y: -0.7 },
      shoulder: { x: 0.3, y: -1.2 },
      knee: { x: 0.2, y: -0.4 },
    };
    const mass = 80;
    const hatComX = -0.2 + (0.3 - -0.2) * WINTER.hat.com; // 0.113
    const thighComX = -0.2 + (0.2 - -0.2) * WINTER.thigh.com; // -0.0268
    const mHat = (WINTER.hat.mass * mass) / 2;
    const mThigh = WINTER.thigh.mass * mass;
    const hip = mHat * G * (hatComX - -0.2);
    const comX = (mHat * hatComX + mThigh * thighComX) / (mHat + mThigh);
    const knee = (mHat + mThigh) * G * (0.2 - comX);
    const m = quasiStaticMoments(l, mass);
    expect(m.hip).toBeCloseTo(hip, 6);
    expect(m.knee).toBeCloseTo(knee, 6);
  });
});

describe("SitToStandCounter", () => {
  /** 앉음(1s) → 숙임 → 일어섬 → 섬 → 앉음 을 n번, 30fps */
  function simulate(n: number) {
    const c = new SitToStandCounter();
    const fps = 30;
    let t = 0;
    const step = (hip: number, knee: number, hipY: number, frames: number) => {
      for (let i = 0; i < frames; i++) {
        c.update(t, { hip, knee, ankle: 90 }, hipY, 100);
        t += 1 / fps;
      }
    };
    step(100, 95, 500, 30); // 앉아 대기
    const t0 = t;
    for (let r = 0; r < n; r++) {
      step(85, 95, 500, 6); // 몸통 숙임 (고관절 15도 감소)
      step(120, 130, 470, 9); // 엉덩이 뜸
      step(170, 175, 400, 15); // 섬
      step(120, 130, 470, 6); // 앉는 중
      step(100, 95, 500, 9); // 앉음
    }
    return { c, t0 };
  }

  it("다섯 번 세고 시간을 잰다", () => {
    const { c, t0 } = simulate(5);
    expect(c.state.count).toBe(5);
    expect(c.state.startT).toBeCloseTo(t0, 5);
    // 각 회 45프레임, 5회째는 숙임6+뜸9 뒤 섬 첫 프레임
    const expected = (45 * 4 + 15) / 30;
    expect(c.fiveRepTime).toBeCloseTo(expected, 5);
  });

  it("세 번만 하면 시간은 없음", () => {
    const { c } = simulate(3);
    expect(c.state.count).toBe(3);
    expect(c.fiveRepTime).toBeNull();
  });

  it("엉덩이가 뜨면 loaded", () => {
    const c = new SitToStandCounter();
    for (let i = 0; i < 10; i++)
      c.update(i / 30, { hip: 100, knee: 95, ankle: 90 }, 500, 100);
    expect(
      c.update(0.4, { hip: 100, knee: 95, ankle: 90 }, 500, 100).loaded,
    ).toBe(false);
    expect(
      c.update(0.5, { hip: 120, knee: 130, ankle: 90 }, 480, 100).loaded,
    ).toBe(true);
  });
});
