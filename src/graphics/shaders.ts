export const FIREWORK_VERTEX_SHADER = /* glsl */ `
  uniform float uPixelRatio;

  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;
  attribute float aGlow;
  attribute float aTwinkle;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlow;
  varying float vTwinkle;

  void main() {
    if (aAlpha <= 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vAlpha = 0.0;
      return;
    }

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float depth = max(2.0, -mvPosition.z);
    gl_PointSize = clamp(aSize * uPixelRatio * (255.0 / depth), 1.4, 96.0);

    vColor = aColor;
    vAlpha = aAlpha;
    vGlow = aGlow;
    vTwinkle = aTwinkle;
  }
`;

export const FIREWORK_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlow;
  varying float vTwinkle;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv) * 2.0;
    if (d > 1.0) discard;

    // Tắt hoàn toàn về 0 trước biên để không bao giờ bị lộ cạnh vuông ở Bloom
    float edgeMask = smoothstep(1.0, 0.24, d);
    float core = exp(-d * d * 16.0) * edgeMask;
    float innerHalo = exp(-d * d * 5.0) * 0.44 * edgeMask;

    float twinkleMod = mix(1.0, vTwinkle, 0.85);
    float strength = (core * 0.92 + innerHalo) * vAlpha * vGlow * twinkleMod;

    // Giữ độ bão hòa màu sắc rực rỡ, chỉ chớm trắng nhẹ ở tâm điểm nhỏ
    vec3 hotCore = mix(vColor, vec3(1.0, 0.99, 0.95), core * 0.34);
    gl_FragColor = vec4(hotCore * strength, clamp(strength, 0.0, 1.0));
  }
`;

export const STAR_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;

  attribute float aSize;
  attribute vec3 aColor;
  attribute float aPhase;
  attribute float aSpeed;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float twinkle = 0.62 + 0.38 * sin(uTime * aSpeed + aPhase);
    gl_PointSize = clamp(aSize * uPixelRatio * twinkle * (420.0 / max(10.0, -mvPosition.z)), 1.0, 9.0);

    vColor = aColor;
    vAlpha = twinkle;
  }
`;

export const STAR_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv) * 2.0;
    if (d > 1.0) discard;

    float glow = exp(-d * d * 6.5);
    gl_FragColor = vec4(vColor * glow * 1.15, glow * vAlpha);
  }
`;

export const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldDir;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSkyFlashColor;
  uniform float uSkyFlashIntensity;
  uniform float uMilkyWayStrength;

  varying vec3 vWorldDir;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, 0.0, 1.0);

    // Chuyển sắc vòm trời mượt mà từ chân trời lên thiên đỉnh
    vec3 sky = mix(uHorizonColor, uZenithColor, pow(h, 0.48));

    // Dải ngân hà huyền ảo uốn chéo trên cao
    if (uMilkyWayStrength > 0.01 && h > 0.02) {
      float band = exp(-pow((dir.y - 0.36 + dir.x * 0.42) * 3.8, 2.0));
      float neb = fbm(dir.xz * 3.6 + vec2(uTime * 0.004, 0.0));
      vec3 mwCol = mix(vec3(0.07, 0.11, 0.28), vec3(0.24, 0.14, 0.38), neb);
      sky += mwCol * band * neb * uMilkyWayStrength * smoothstep(0.02, 0.25, h);
    }

    // Mây đêm mỏng trôi chậm bắt ánh sáng pháo hoa
    if (h > 0.03) {
      vec2 cloudUv = dir.xz / (h + 0.28) * 1.4 + vec2(uTime * 0.008, uTime * 0.003);
      float cloud = fbm(cloudUv);
      float cloudMask = smoothstep(0.46, 0.82, cloud) * smoothstep(0.03, 0.3, h) * (1.0 - smoothstep(0.55, 0.95, h));
      vec3 cloudBase = uHorizonColor * 1.25;
      vec3 cloudLit = cloudBase + uSkyFlashColor * (uSkyFlashIntensity * 0.45);
      sky = mix(sky, cloudLit, cloudMask * 0.28);
    }

    // Ánh hắt lan tỏa toàn bầu trời khi có quả pháo lớn bùng nổ
    sky += uSkyFlashColor * uSkyFlashIntensity * (0.08 + 0.16 * (1.0 - h));

    gl_FragColor = vec4(sky, 1.0);
  }
`;

export const WATER_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uCameraPos;
  uniform vec3 uHorizonColor;
  uniform vec3 uWaterBaseColor;
  uniform vec3 uMoonDir;
  uniform float uCityGlowStrength;

  // 16 nguồn sáng pháo hoa đang nở rộ trên bầu trời để phản chiếu theo thời gian thực
  uniform vec3 uLightPositions[16];
  uniform vec3 uLightColors[16];

  varying vec3 vWorldPos;

  // Tổng hợp sóng nước đa hướng tạo pháp tuyến gợn sóng mịn
  vec3 computeWaterNormal(vec2 p, float dist) {
    float fade = 1.0 / (1.0 + dist * 0.008);

    float w1 = sin(p.x * 0.42 + p.y * 0.25 + uTime * 1.35);
    float w2 = sin(p.x * -0.28 + p.y * 0.65 + uTime * 1.85);
    float w3 = sin(p.x * 1.15 + p.y * 0.92 - uTime * 2.45);
    float w4 = sin(p.x * -0.85 + p.y * 1.75 + uTime * 2.95);

    float dx = (0.42 * cos(p.x * 0.42 + p.y * 0.25 + uTime * 1.35) * 0.042
              - 0.28 * cos(p.x * -0.28 + p.y * 0.65 + uTime * 1.85) * 0.032
              + 1.15 * cos(p.x * 1.15 + p.y * 0.92 - uTime * 2.45) * 0.015
              - 0.85 * cos(p.x * -0.85 + p.y * 1.75 + uTime * 2.95) * 0.012);

    float dz = (0.25 * cos(p.x * 0.42 + p.y * 0.25 + uTime * 1.35) * 0.042
              + 0.65 * cos(p.x * -0.28 + p.y * 0.65 + uTime * 1.85) * 0.032
              + 0.92 * cos(p.x * 1.15 + p.y * 0.92 - uTime * 2.45) * 0.015
              + 1.75 * cos(p.x * -0.85 + p.y * 1.75 + uTime * 2.95) * 0.012);

    float ripple = (w1 + w2 + w3 + w4) * 0.0; // giữ trình biên dịch không cảnh báo
    return normalize(vec3(-dx * fade + ripple, 1.0, -dz * fade));
  }

  void main() {
    vec3 toCam = uCameraPos - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.001);

    vec3 N = computeWaterNormal(vWorldPos.xz, dist);
    vec3 R = reflect(-V, N);

    // Fresnel mạnh ở góc nhìn là là mặt hồ
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    vec3 col = mix(uWaterBaseColor, uHorizonColor * 0.9, clamp(fresnel * 0.85, 0.0, 0.92));

    // Phản chiếu ánh trăng bạc dịu dàng trên sóng nước
    vec3 moonH = normalize(uMoonDir + V);
    float moonSpec = pow(max(dot(N, moonH), 0.0), 240.0);
    float moonTrail = pow(max(dot(N, moonH), 0.0), 34.0) * 0.055;
    col += vec3(0.68, 0.78, 0.96) * (moonSpec * 0.45 + moonTrail);

    // Phản chiếu ánh đèn thành phố / bến cảng dọc đường chân trời
    if (uCityGlowStrength > 0.01) {
      float harborBand = exp(-pow((vWorldPos.z + 92.0) * 0.036, 2.0));
      float cityWaves = 0.55 + 0.45 * sin(vWorldPos.x * 0.55 + N.x * 16.0);
      float citySparkle = pow(max(0.0, dot(N, normalize(vec3(0.0, 0.25, -1.0) + V))), 16.0);
      vec3 cityWarm = mix(vec3(1.0, 0.62, 0.24), vec3(0.28, 0.72, 1.0), 0.5 + 0.5 * sin(vWorldPos.x * 0.17));
      col += cityWarm * harborBand * cityWaves * citySparkle * uCityGlowStrength * 0.24;
    }

    // Phản chiếu động từ 16 quả pháo hoa trên bầu trời (giữ sắc màu, tránh cháy trắng)
    vec3 fwReflect = vec3(0.0);
    for (int i = 0; i < 16; i++) {
      vec3 lColor = uLightColors[i];
      float lEnergy = lColor.r + lColor.g + lColor.b;
      if (lEnergy <= 0.004) continue;

      vec3 lPos = uLightPositions[i];
      vec3 toLight = lPos - vWorldPos;
      float lDist = length(toLight);
      vec3 L = toLight / max(lDist, 0.001);

      vec3 H = normalize(L + V);
      float specCore = pow(max(dot(N, H), 0.0), 110.0);
      float specTrail = pow(max(dot(N, H), 0.0), 22.0);

      float alignX = exp(-pow((R.x - L.x) * 5.2, 2.0));
      float alignZ = exp(-pow((R.z - L.z) * 1.6, 2.0));
      float pillarShimmer = alignX * alignZ * (0.42 + 0.58 * max(0.0, N.z * 6.0 + 0.7));

      float atten = 1.0 / (1.0 + lDist * lDist * 0.00014);
      fwReflect += lColor * (specCore * 0.52 + specTrail * 0.14 + pillarShimmer * 0.34) * atten;
    }

    // Nén sáng mềm để nhiều pháo hoa cùng phản chiếu vẫn giữ nguyên màu sắc lung linh
    col += fwReflect / (1.0 + fwReflect * 0.85);

    // Sương đêm hòa vào đường chân trời mượt mà
    float fog = smoothstep(130.0, 320.0, dist);
    col = mix(col, uHorizonColor * 0.85, fog);

    gl_FragColor = vec4(col, 1.0);
  }
`;
