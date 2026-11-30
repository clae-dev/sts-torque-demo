# 의자 일어서기 관절 토크 데모

옆에서 찍은 5회 의자 일어서기 영상으로 고관절·무릎 각도와 준정적(quasi-static) 관절 신전 모멘트를 계산하는 브라우저 데모입니다.
영상은 브라우저 안에서만 처리하고, 서버로 보내거나 저장하지 않습니다.

## 하는 일

| 단계 | 내용 |
|---|---|
| 입력 | 웹캠 또는 영상 파일(옆모습, 발끝까지 보이게), 체중 |
| 자세 추정 | MediaPipe Pose Landmarker(full, WASM)로 관절 33개 |
| 관절 각도 | 어깨·고관절·무릎·발목·발끝 좌표로 시상면 2D 각도, 5프레임 이동평균 |
| 관절 모멘트 | Winter(2009) 분절 비율로 무릎·고관절 준정적 신전 모멘트(다리 한쪽, N·m) |
| 5회 일어서기 | 횟수와 시간(몸통을 숙이기 시작한 순간부터 다섯 번째로 선 순간까지) |
| 저장 | 프레임별 각도·모멘트 CSV |

영상 파일은 재생하지 않고 1/30초씩 이동하며 모든 프레임을 계산합니다. 같은 영상을 다시 넣으면 같은 결과가 나옵니다.

## 계산

분절 질량과 질량중심(Winter 2009, Dempster 모델):

| 분절 | 끝점 | 체중 대비 질량 | 질량중심(근위에서) |
|---|---|---:|---:|
| 머리·팔·몸통(HAT) | 대전자 → 어깨관절 | 0.678 | 0.626 |
| 허벅지 | 대전자 → 무릎관절 | 0.100 | 0.433 |

- 고관절 모멘트 = (HAT 질량 / 2) × g × (HAT 질량중심 − 고관절)의 수평 거리
- 무릎 모멘트 = (HAT 질량 / 2 + 허벅지 질량) × g × (무릎 − 무릎 위 질량중심)의 수평 거리
- 수평 거리는 MediaPipe가 추정한 미터 단위 world 좌표를 씁니다. 부호는 발뒤꿈치→발끝 방향을 앞으로 봅니다.
- 엉덩이가 의자에서 떨어진 구간(고관절 높이가 앉은 높이보다 허벅지 길이의 8% 이상 올라간 때)만 모멘트를 기록합니다.

계산 코드는 `src/biomech.ts`, 단위 테스트는 `src/biomech.test.ts`에 있습니다.

## 한계

- 카메라 한 대, 2D입니다. 몸이 카메라와 비스듬하면 각도와 거리가 틀어집니다.
- 힘판이 없어 바닥 반력을 재지 않습니다. 좌우 다리가 체중을 반씩 나눈다고 가정합니다.
- 관성을 무시한 준정적 근사라, 빠르게 일어설수록 실제보다 낮게 나옵니다.
- OpenCap·OpenSim 같은 기준 도구와 비교 검증은 하지 않았습니다.
- 의료 판정 도구가 아닙니다. 12초는 AWGS 2019가 제시한 참고값으로만 표시합니다.
- 예시 영상(`public/sample.mp4`)은 영상 생성 모델로 만든 일어서기 2회 클립을 3번 이어 붙인 것입니다. 실제 측정 자료가 아닙니다.

## 실행

```bash
npm install
npm run dev      # 개발 서버
npm test         # 계산 모듈 테스트
npm run build    # dist/ 정적 파일
```

## 참고한 자료

- Jo J. 외. Joint torque estimation from daily living motion for passive sarcopenia monitoring in older adults. J. NeuroEng. Rehabil. 23(1), 2026.
- Uhlrich S. D. 외. OpenCap: Human movement dynamics from smartphone videos. PLOS Comput. Biol. 19(10), e1011462, 2023.
- Asian Working Group for Sarcopenia: 2019 Consensus Update on Sarcopenia Diagnosis and Treatment. J. Am. Med. Dir. Assoc. 21(3), 300–307, 2020.
- Winter D. A. Biomechanics and Motor Control of Human Movement, 4판. Wiley, 2009.
- Bazarevsky V. 외. BlazePose: On-device Real-time Body Pose tracking. arXiv 2006.10204, 2020.

## 라이선스

MIT
