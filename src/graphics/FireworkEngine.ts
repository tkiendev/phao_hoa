import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FIREWORK_FRAGMENT_SHADER, FIREWORK_VERTEX_SHADER } from './shaders';
import { SceneEnvironment, type WaterLightData } from './SceneEnvironment';
import type { SoundEngine } from '../audio/SoundEngine';
import type {
  FireworkSelection,
  FireworkType,
  GraphicsSettings,
  ShowMode,
  ShowStats,
} from '../types/fireworks';

const MAX_PARTICLES = 32000;

interface Palette {
  primary: THREE.Color;
  secondary: THREE.Color;
  core: THREE.Color;
}

const PALETTES: Palette[] = [
  // Hoàng kim & Hổ phách
  { primary: new THREE.Color('#ffd84d'), secondary: new THREE.Color('#ff7b00'), core: new THREE.Color('#fffbeb') },
  // Đỏ ruby & Vàng ròng
  { primary: new THREE.Color('#ff2e63'), secondary: new THREE.Color('#ffd166'), core: new THREE.Color('#ffe4e6') },
  // Ngọc lục bảo & Tím thạch anh
  { primary: new THREE.Color('#00f5d4'), secondary: new THREE.Color('#9b5de5'), core: new THREE.Color('#e0fffa') },
  // Sapphire & Bạc băng giá
  { primary: new THREE.Color('#38bdf8'), secondary: new THREE.Color('#e0f2fe'), core: new THREE.Color('#ffffff') },
  // Hồng anh đào & Champagne
  { primary: new THREE.Color('#ff5da2'), secondary: new THREE.Color('#fde68a'), core: new THREE.Color('#fff1f2') },
  // Tím lavender & Hồng neon
  { primary: new THREE.Color('#c084fc'), secondary: new THREE.Color('#f472b6'), core: new THREE.Color('#faf5ff') },
  // Xanh lá neon & Vàng chanh
  { primary: new THREE.Color('#4ade80'), secondary: new THREE.Color('#facc15'), core: new THREE.Color('#f0fdf4') },
  // San hô & Xanh đại dương
  { primary: new THREE.Color('#fb7185'), secondary: new THREE.Color('#22d3ee'), core: new THREE.Color('#fff1f2') },
  // Bạc tuyết & Xanh thanh thiên
  { primary: new THREE.Color('#f8fafc'), secondary: new THREE.Color('#7dd3fc'), core: new THREE.Color('#ffffff') },
  // Cam lửa & Tím đậm
  { primary: new THREE.Color('#fb923c'), secondary: new THREE.Color('#a855f7'), core: new THREE.Color('#fff7ed') },
];

const SHOW_TYPES: FireworkType[] = [
  'chrysanthemum',
  'peony',
  'willow',
  'ring',
  'double_ring',
  'heart',
  'palm',
  'brocade',
  'crossette',
  'saturn',
];

interface RocketShell {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  gravity: number;
  age: number;
  fuseTime: number;
  type: FireworkType;
  palette: Palette;
  scale: number;
  trailTimer: number;
}

interface ActiveFountain {
  pos: THREE.Vector3;
  age: number;
  duration: number;
  palette: Palette;
  emitCarry: number;
}

interface ActiveExplosionLight {
  pos: THREE.Vector3;
  color: THREE.Color;
  age: number;
  duration: number;
  intensity: number;
}

export class FireworkEngine {
  private container: HTMLElement;
  private sound: SoundEngine;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;

  private env: SceneEnvironment;

  // Hệ thống hạt tốc độ cao dùng TypedArrays + Free Stack
  private positions: Float32Array;
  private colors: Float32Array;
  private sizes: Float32Array;
  private alphas: Float32Array;
  private glows: Float32Array;
  private twinkles: Float32Array;

  // Vật lý & trạng thái từng hạt
  private vx: Float32Array;
  private vy: Float32Array;
  private vz: Float32Array;
  private drag: Float32Array;
  private gravity: Float32Array;
  private age: Float32Array;
  private maxLife: Float32Array;
  private baseSize: Float32Array;
  private baseGlow: Float32Array;
  private r1: Float32Array;
  private g1: Float32Array;
  private b1: Float32Array;
  private r2: Float32Array;
  private g2: Float32Array;
  private b2: Float32Array;
  private twinkleFreq: Float32Array;
  private twinklePhase: Float32Array;
  private trailRate: Float32Array; // 0 = không để đuôi; >0 = chu kỳ sinh đuôi (giây)
  private trailTimer: Float32Array;
  private secondaryKind: Uint8Array; // 0 = thường, 1 = crossette phân nhánh, 2 = crackle tắt chớp
  private sx: Float32Array;
  private sy: Float32Array;
  private sz: Float32Array;
  private tx: Float32Array;
  private ty: Float32Array;
  private tz: Float32Array;
  private assembleTime: Float32Array; // >0 với hạt tạo chữ bay từ tâm nổ đến tọa độ đích

  private newYearTextPoints: { x: number; y: number; line: 0 | 1 }[] = [];

  private freeStack: Int32Array;
  private freeTop = MAX_PARTICLES;
  private activeIndices: Int32Array;
  private activeCount = 0;

  private particleGeo: THREE.BufferGeometry;
  private particleMat: THREE.ShaderMaterial;

  private rockets: RocketShell[] = [];
  private fountains: ActiveFountain[] = [];
  private waterLightsPool: ActiveExplosionLight[] = [];
  private waterLightScratch: WaterLightData[] = [];

  private showMode: ShowMode = 'auto';
  private selectedType: FireworkSelection = 'random';
  private autoCamera = false;
  private nextAutoShowTime = 0.6;
  private nextTextShowTime = 16.0;
  private textHoldUntil = 0;
  private scheduledQueue: { time: number; fn: () => void }[] = [];

  private rafId: number | null = null;
  private clock = new THREE.Clock();
  private elapsed = 0;
  private launchedCount = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;
  private lastStatsEmit = 0;
  private onStats?: (stats: ShowStats) => void;

  // Raycasting khi người dùng click lên bầu trời
  private raycaster = new THREE.Raycaster();
  private pointerDownPos = new THREE.Vector2();
  private isPointerDown = false;
  private disposed = false;

  constructor(
    container: HTMLElement,
    sound: SoundEngine,
    initialGraphics: GraphicsSettings,
    onStats?: (stats: ShowStats) => void
  ) {
    this.container = container;
    this.sound = sound;
    this.onStats = onStats;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.6);

    // 1. Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    container.appendChild(this.renderer.domElement);

    // 2. Scene & Camera
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x060c1d, 0.0022);

    this.camera = new THREE.PerspectiveCamera(56, width / height, 0.5, 900);
    this.camera.position.set(0, 14, 72);

    // 3. OrbitControls mượt mà, không chui xuống dưới mặt nước
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 26, -34);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minPolarAngle = Math.PI * 0.12;
    this.controls.minDistance = 28;
    this.controls.maxDistance = 145;
    this.controls.enablePan = false;
    this.controls.update();

    // 4. Hậu kỳ HDR Bloom (threshold cao giúp giữ độ rực màu sắc mà không bị lóa trắng)
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      initialGraphics.bloomIntensity,
      0.48,
      0.55
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // 5. Môi trường 3D
    this.env = new SceneEnvironment(pixelRatio);
    this.env.setTheme(initialGraphics.theme);
    this.env.setShowStars(initialGraphics.showStars);
    this.scene.add(this.env.root);

    this.autoCamera = initialGraphics.autoCamera;

    // 6. Khởi tạo bộ nhớ hạt pháo hoa
    this.positions = new Float32Array(MAX_PARTICLES * 3);
    this.colors = new Float32Array(MAX_PARTICLES * 3);
    this.sizes = new Float32Array(MAX_PARTICLES);
    this.alphas = new Float32Array(MAX_PARTICLES);
    this.glows = new Float32Array(MAX_PARTICLES);
    this.twinkles = new Float32Array(MAX_PARTICLES);

    this.vx = new Float32Array(MAX_PARTICLES);
    this.vy = new Float32Array(MAX_PARTICLES);
    this.vz = new Float32Array(MAX_PARTICLES);
    this.drag = new Float32Array(MAX_PARTICLES);
    this.gravity = new Float32Array(MAX_PARTICLES);
    this.age = new Float32Array(MAX_PARTICLES);
    this.maxLife = new Float32Array(MAX_PARTICLES);
    this.baseSize = new Float32Array(MAX_PARTICLES);
    this.baseGlow = new Float32Array(MAX_PARTICLES);
    this.r1 = new Float32Array(MAX_PARTICLES);
    this.g1 = new Float32Array(MAX_PARTICLES);
    this.b1 = new Float32Array(MAX_PARTICLES);
    this.r2 = new Float32Array(MAX_PARTICLES);
    this.g2 = new Float32Array(MAX_PARTICLES);
    this.b2 = new Float32Array(MAX_PARTICLES);
    this.twinkleFreq = new Float32Array(MAX_PARTICLES);
    this.twinklePhase = new Float32Array(MAX_PARTICLES);
    this.trailRate = new Float32Array(MAX_PARTICLES);
    this.trailTimer = new Float32Array(MAX_PARTICLES);
    this.secondaryKind = new Uint8Array(MAX_PARTICLES);
    this.sx = new Float32Array(MAX_PARTICLES);
    this.sy = new Float32Array(MAX_PARTICLES);
    this.sz = new Float32Array(MAX_PARTICLES);
    this.tx = new Float32Array(MAX_PARTICLES);
    this.ty = new Float32Array(MAX_PARTICLES);
    this.tz = new Float32Array(MAX_PARTICLES);
    this.assembleTime = new Float32Array(MAX_PARTICLES);

    // Tạo bộ điểm mẫu số "2027" cho pháo hoa chữ
    this.newYearTextPoints = this.buildNewYearTextPoints();
    if (document.fonts && document.fonts.ready) {
      void document.fonts.ready.then(() => {
        if (!this.disposed) {
          this.newYearTextPoints = this.buildNewYearTextPoints();
        }
      });
    }

    this.freeStack = new Int32Array(MAX_PARTICLES);
    this.activeIndices = new Int32Array(MAX_PARTICLES);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.freeStack[i] = MAX_PARTICLES - 1 - i;
    }

    this.particleGeo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.positions, 3);
    const colAttr = new THREE.BufferAttribute(this.colors, 3);
    const sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    const alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
    const glowAttr = new THREE.BufferAttribute(this.glows, 1);
    const twinkleAttr = new THREE.BufferAttribute(this.twinkles, 1);

    posAttr.setUsage(THREE.DynamicDrawUsage);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    sizeAttr.setUsage(THREE.DynamicDrawUsage);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    glowAttr.setUsage(THREE.DynamicDrawUsage);
    twinkleAttr.setUsage(THREE.DynamicDrawUsage);

    this.particleGeo.setAttribute('position', posAttr);
    this.particleGeo.setAttribute('aColor', colAttr);
    this.particleGeo.setAttribute('aSize', sizeAttr);
    this.particleGeo.setAttribute('aAlpha', alphaAttr);
    this.particleGeo.setAttribute('aGlow', glowAttr);
    this.particleGeo.setAttribute('aTwinkle', twinkleAttr);
    this.particleGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 35, -34), 300);

    this.particleMat = new THREE.ShaderMaterial({
      vertexShader: FIREWORK_VERTEX_SHADER,
      fragmentShader: FIREWORK_FRAGMENT_SHADER,
      uniforms: {
        uPixelRatio: { value: pixelRatio },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(this.particleGeo, this.particleMat);
    points.frustumCulled = false;
    this.scene.add(points);

    // 7. Sự kiện resize & click lên bầu trời
    window.addEventListener('resize', this.handleResize);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);

    // Bắt đầu vòng lặp render
    this.animate();
  }

  public setShowMode(mode: ShowMode): void {
    this.showMode = mode;
    if (mode === 'finale') {
      this.nextAutoShowTime = this.elapsed + 0.12;
      this.triggerGrandSalvo();
    } else if (mode === 'auto') {
      this.nextAutoShowTime = Math.min(this.nextAutoShowTime, this.elapsed + 0.5);
    }
  }

  public setSelectedType(selection: FireworkSelection): void {
    this.selectedType = selection;
  }

  public updateGraphics(settings: GraphicsSettings): void {
    this.env.setTheme(settings.theme);
    this.env.setShowStars(settings.showStars);
    this.bloomPass.strength = settings.bloomIntensity;
    this.autoCamera = settings.autoCamera;
  }

  public resetCamera(): void {
    this.camera.position.set(0, 14, 72);
    this.controls.target.set(0, 26, -34);
    this.controls.update();
  }

  public captureScreenshot(): string {
    this.composer.render();
    return this.renderer.domElement.toDataURL('image/png');
  }

  // Bắn màn pháo hoa đặc biệt tạo số "2027" trên bầu trời
  public triggerNewYearTextShow(): void {
    const launchers = this.env.launcherPositions;
    const goldPal = PALETTES[0];
    const rubyPal = PALETTES[1];

    // Quả pháo chữ chính giữa bay vút lên trung tâm bầu trời
    this.launchRocket(
      launchers[2],
      new THREE.Vector3(0, 44, -34),
      'new_year_text',
      goldPal,
      1.0
    );

    // Hai quả pháo phụ đối xứng hai bên làm khung tôn chữ
    this.scheduleAction(0.28, () => {
      this.launchRocket(
        launchers[0],
        new THREE.Vector3(-48, 36, -36),
        'willow',
        goldPal,
        0.95
      );
      this.launchRocket(
        launchers[4],
        new THREE.Vector3(48, 36, -36),
        'willow',
        rubyPal,
        0.95
      );
    });

    // Giữ khoảng trời trung tâm thoáng trong 5.6 giây để chữ nổi bật rõ ràng
    this.textHoldUntil = this.elapsed + 5.6;
    this.nextAutoShowTime = Math.max(this.nextAutoShowTime, this.elapsed + 5.6);
    this.nextTextShowTime = this.elapsed + 22.0;
  }

  // Bắn một loạt đại tiệc rực rỡ ngay lập tức
  public triggerGrandSalvo(): void {
    const launchers = this.env.launcherPositions;
    const waveTypes: FireworkType[] = [
      'chrysanthemum',
      'willow',
      'brocade',
      'peony',
      'crossette',
    ];

    launchers.forEach((origin, idx) => {
      const delay = idx * 0.11;
      this.scheduleAction(delay, () => {
        const type = waveTypes[idx % waveTypes.length];
        const target = new THREE.Vector3(
          origin.x * 1.1 + (Math.random() - 0.5) * 6,
          36 + Math.random() * 14 + (idx === 2 ? 8 : 0),
          origin.z + (Math.random() - 0.5) * 8
        );
        this.launchRocket(origin, target, type, this.pickPalette(), idx === 2 ? 1.25 : 1.05);
      });
    });

    // Kèm 2 đài phun lửa hai bên
    this.launchFountain(launchers[1], this.pickPalette());
    this.launchFountain(launchers[3], this.pickPalette());
  }

  public launchManualType(selection: FireworkSelection): void {
    const type = this.resolveType(selection);
    const origin =
      this.env.launcherPositions[
        Math.floor(Math.random() * this.env.launcherPositions.length)
      ];

    if (type === 'fountain') {
      this.launchFountain(origin, this.pickPalette());
      return;
    }

    const target = new THREE.Vector3(
      origin.x + (Math.random() - 0.5) * 18,
      32 + Math.random() * 18,
      origin.z + (Math.random() - 0.5) * 12
    );
    this.launchRocket(origin, target, type, this.pickPalette(), 1.1);
  }

  private scheduleAction(delay: number, fn: () => void): void {
    this.scheduledQueue.push({ time: this.elapsed + delay, fn });
  }

  private resolveType(sel: FireworkSelection): FireworkType {
    if (sel !== 'random') return sel;
    return SHOW_TYPES[Math.floor(Math.random() * SHOW_TYPES.length)];
  }

  private pickPalette(): Palette {
    return PALETTES[Math.floor(Math.random() * PALETTES.length)];
  }

  // Bắn quả pháo bay lên từ bệ phóng tới targetPos
  private launchRocket(
    origin: THREE.Vector3,
    target: THREE.Vector3,
    type: FireworkType,
    palette: Palette,
    scale = 1.0
  ): void {
    const gravity = -9.6;
    const dx = target.x - origin.x;
    const dy = Math.max(18, target.y - origin.y);
    const dz = target.z - origin.z;
    const fuseTime = 0.88 + Math.sqrt(dy) * 0.095 + Math.random() * 0.14;

    // Công thức giải tích để quả pháo lên tới đúng target ở thời điểm fuseTime
    const vx = dx / fuseTime;
    const vz = dz / fuseTime;
    const vy = (dy - 0.5 * gravity * fuseTime * fuseTime) / fuseTime;

    this.rockets.push({
      pos: origin.clone(),
      vel: new THREE.Vector3(vx, vy, vz),
      gravity,
      age: 0,
      fuseTime,
      type,
      palette,
      scale,
      trailTimer: 0,
    });

    this.launchedCount++;
    const hasWhistle = type === 'crossette' || type === 'saturn' || Math.random() < 0.18;
    this.sound.playLaunch(origin.x, origin.z, hasWhistle);
  }

  private launchFountain(origin: THREE.Vector3, palette: Palette): void {
    this.fountains.push({
      pos: origin.clone().add(new THREE.Vector3(0, 0.7, 0)),
      age: 0,
      duration: 2.8,
      palette,
      emitCarry: 0,
    });
    this.launchedCount++;
    this.sound.playLaunch(origin.x, origin.z, false);
  }

  // ============================================================================
  // CHƯƠNG TRÌNH PHÁT HẠT CHO TỪNG KIỂU PHÁO HOA 3D
  // ============================================================================

  private explodeShell(rocket: RocketShell): void {
    const { pos, type, palette, scale } = rocket;

    this.sound.playExplosion(type, pos.x, pos.z, Math.min(1.2, scale));
    this.env.triggerExplosionFlash(pos, palette.primary, scale);

    // Tạo nguồn sáng phản chiếu xuống mặt hồ (cân chỉnh dịu để giữ trọn sắc màu)
    this.waterLightsPool.push({
      pos: pos.clone(),
      color: palette.primary.clone().multiplyScalar(0.68 * scale),
      age: 0,
      duration: type === 'willow' ? 3.2 : 2.1,
      intensity: 0.68 * scale,
    });

    // Chớp sáng tâm nổ ban đầu vừa phải, không gây lóa trắng vùng rộng
    this.spawnFlashCore(pos, palette.primary, 3.2 * scale);

    switch (type) {
      case 'chrysanthemum':
        this.spawnChrysanthemum(pos, palette, scale);
        break;
      case 'peony':
        this.spawnPeony(pos, palette, scale);
        break;
      case 'willow':
        this.spawnWillow(pos, palette, scale);
        break;
      case 'ring':
        this.spawnRing(pos, palette, scale, false);
        break;
      case 'double_ring':
        this.spawnRing(pos, palette, scale, true);
        break;
      case 'heart':
        this.spawnHeart(pos, palette, scale);
        break;
      case 'palm':
        this.spawnPalm(pos, palette, scale);
        break;
      case 'brocade':
        this.spawnBrocade(pos, palette, scale);
        break;
      case 'crossette':
        this.spawnCrossette(pos, palette, scale);
        break;
      case 'saturn':
        this.spawnSaturn(pos, palette, scale);
        break;
      case 'fountain':
        this.spawnChrysanthemum(pos, palette, scale);
        break;
      case 'new_year_text':
        this.spawnNewYearText(pos, scale);
        break;
    }
  }

  private spawnFlashCore(pos: THREE.Vector3, color: THREE.Color, size: number): void {
    this.spawnParticle({
      x: pos.x,
      y: pos.y,
      z: pos.z,
      vx: 0,
      vy: 0,
      vz: 0,
      drag: 0.9,
      gravity: 0,
      maxLife: 0.14,
      size,
      glow: 1.35,
      r1: color.r,
      g1: color.g,
      b1: color.b,
      r2: color.r,
      g2: color.g,
      b2: color.b,
      twinkleFreq: 0,
      trailRate: 0,
      secondaryKind: 0,
    });
  }

  // Phân bố cầu đều Fibonacci cho pháo hoa tròn hoàn hảo trong 3D
  private fibonacciDirection(i: number, total: number, jitter = 0.06): THREE.Vector3 {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / total);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const dx = Math.sin(phi) * Math.cos(theta) + (Math.random() - 0.5) * jitter;
    const dy = Math.cos(phi) + (Math.random() - 0.5) * jitter;
    const dz = Math.sin(phi) * Math.sin(theta) + (Math.random() - 0.5) * jitter;
    return new THREE.Vector3(dx, dy, dz).normalize();
  }

  private spawnChrysanthemum(pos: THREE.Vector3, pal: Palette, scale: number): void {
    const count = 230;
    const speed = (22 + Math.random() * 5) * scale;
    for (let i = 0; i < count; i++) {
      const dir = this.fibonacciDirection(i, count, 0.07);
      const spd = speed * (0.9 + Math.random() * 0.2);
      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: dir.x * spd,
        vy: dir.y * spd,
        vz: dir.z * spd,
        drag: 0.968,
        gravity: -5.4,
        maxLife: 1.85 + Math.random() * 0.55,
        size: 1.55 * scale,
        glow: 1.05,
        r1: pal.primary.r,
        g1: pal.primary.g,
        b1: pal.primary.b,
        r2: pal.secondary.r,
        g2: pal.secondary.g,
        b2: pal.secondary.b,
        twinkleFreq: Math.random() < 0.35 ? 16 + Math.random() * 10 : 0,
        trailRate: 0.048,
        secondaryKind: 0,
      });
    }
  }

  private spawnPeony(pos: THREE.Vector3, pal: Palette, scale: number): void {
    // Lớp ngoài rực rỡ
    const outerCount = 210;
    const outerSpeed = 24 * scale;
    for (let i = 0; i < outerCount; i++) {
      const dir = this.fibonacciDirection(i, outerCount, 0.09);
      const spd = outerSpeed * (0.88 + Math.random() * 0.24);
      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: dir.x * spd,
        vy: dir.y * spd,
        vz: dir.z * spd,
        drag: 0.964,
        gravity: -5.0,
        maxLife: 1.6 + Math.random() * 0.45,
        size: 1.7 * scale,
        glow: 1.12,
        r1: pal.primary.r,
        g1: pal.primary.g,
        b1: pal.primary.b,
        r2: pal.primary.r * 0.85,
        g2: pal.primary.g * 0.85,
        b2: pal.primary.b * 0.85,
        twinkleFreq: 0,
        trailRate: 0.075,
        secondaryKind: 0,
      });
    }

    // Nhụy trong (Pistil) màu tương phản
    const innerCount = 90;
    const innerSpeed = 13.5 * scale;
    for (let i = 0; i < innerCount; i++) {
      const dir = this.fibonacciDirection(i, innerCount, 0.08);
      const spd = innerSpeed * (0.9 + Math.random() * 0.2);
      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: dir.x * spd,
        vy: dir.y * spd,
        vz: dir.z * spd,
        drag: 0.965,
        gravity: -4.8,
        maxLife: 1.45 + Math.random() * 0.35,
        size: 1.6 * scale,
        glow: 1.18,
        r1: pal.secondary.r,
        g1: pal.secondary.g,
        b1: pal.secondary.b,
        r2: pal.core.r,
        g2: pal.core.g,
        b2: pal.core.b,
        twinkleFreq: 14,
        trailRate: 0,
        secondaryKind: 0,
      });
    }
  }

  private spawnWillow(pos: THREE.Vector3, pal: Palette, scale: number): void {
    const count = 180;
    const gold = new THREE.Color('#ffd970');
    const amber = new THREE.Color('#ff8c1a');
    const speed = 21 * scale;

    for (let i = 0; i < count; i++) {
      const dir = this.fibonacciDirection(i, count, 0.08);
      const spd = speed * (0.82 + Math.random() * 0.3);
      const usePaletteMix = Math.random() < 0.25;
      const c1 = usePaletteMix ? pal.primary : gold;
      const c2 = usePaletteMix ? pal.secondary : amber;

      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: dir.x * spd,
        vy: dir.y * spd,
        vz: dir.z * spd,
        drag: 0.952,
        gravity: -4.1,
        maxLife: 2.8 + Math.random() * 0.8,
        size: 1.6 * scale,
        glow: 0.98,
        r1: c1.r,
        g1: c1.g,
        b1: c1.b,
        r2: c2.r,
        g2: c2.g,
        b2: c2.b,
        twinkleFreq: 0,
        trailRate: 0.044,
        secondaryKind: 0,
      });
    }
  }

  private spawnRing(
    pos: THREE.Vector3,
    pal: Palette,
    scale: number,
    isDouble: boolean
  ): void {
    const euler = new THREE.Euler(
      (Math.random() - 0.5) * 0.85,
      (Math.random() - 0.5) * 0.9,
      (Math.random() - 0.5) * 0.5
    );
    const quat = new THREE.Quaternion().setFromEuler(euler);

    const outerCount = 125;
    const outerSpd = 22 * scale;
    const vec = new THREE.Vector3();

    for (let i = 0; i < outerCount; i++) {
      const a = (i / outerCount) * Math.PI * 2;
      vec.set(Math.cos(a), Math.sin(a), (Math.random() - 0.5) * 0.04).applyQuaternion(quat);
      const spd = outerSpd * (0.97 + Math.random() * 0.06);

      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: vec.x * spd,
        vy: vec.y * spd,
        vz: vec.z * spd,
        drag: 0.968,
        gravity: -4.8,
        maxLife: 1.75 + Math.random() * 0.3,
        size: 1.65 * scale,
        glow: 1.15,
        r1: pal.primary.r,
        g1: pal.primary.g,
        b1: pal.primary.b,
        r2: pal.secondary.r,
        g2: pal.secondary.g,
        b2: pal.secondary.b,
        twinkleFreq: 12,
        trailRate: 0.065,
        secondaryKind: 0,
      });
    }

    if (isDouble) {
      const innerCount = 75;
      const innerSpd = 13.5 * scale;
      for (let i = 0; i < innerCount; i++) {
        const a = (i / innerCount) * Math.PI * 2;
        vec.set(Math.cos(a), Math.sin(a), 0).applyQuaternion(quat);
        this.spawnParticle({
          x: pos.x,
          y: pos.y,
          z: pos.z,
          vx: vec.x * innerSpd,
          vy: vec.y * innerSpd,
          vz: vec.z * innerSpd,
          drag: 0.968,
          gravity: -4.8,
          maxLife: 1.65 + Math.random() * 0.25,
          size: 1.55 * scale,
          glow: 1.22,
          r1: pal.secondary.r,
          g1: pal.secondary.g,
          b1: pal.secondary.b,
          r2: pal.core.r,
          g2: pal.core.g,
          b2: pal.core.b,
          twinkleFreq: 16,
          trailRate: 0,
          secondaryKind: 0,
        });
      }
    }
  }

  private spawnHeart(pos: THREE.Vector3, _pal: Palette, scale: number): void {
    const pink = new THREE.Color('#ff3e7f');
    const gold = new THREE.Color('#ffe082');

    const toCamAngle = Math.atan2(this.camera.position.x - pos.x, this.camera.position.z - pos.z);
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), toCamAngle);
    const vec = new THREE.Vector3();

    const count = 145;
    const spdScale = 1.48 * scale;

    for (let i = 0; i < count; i++) {
      const t = (i / count) * Math.PI * 2;
      const hx = 16 * Math.pow(Math.sin(t), 3);
      const hy =
        13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);

      vec.set(hx * spdScale, hy * spdScale, (Math.random() - 0.5) * 2.2).applyQuaternion(quat);

      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: vec.x,
        vy: vec.y,
        vz: vec.z,
        drag: 0.966,
        gravity: -3.6,
        maxLife: 2.0 + Math.random() * 0.35,
        size: 1.85 * scale,
        glow: 1.2,
        r1: pink.r,
        g1: pink.g,
        b1: pink.b,
        r2: gold.r,
        g2: gold.g,
        b2: gold.b,
        twinkleFreq: 13,
        trailRate: 0.068,
        secondaryKind: 0,
      });
    }
  }

  private spawnPalm(pos: THREE.Vector3, pal: Palette, scale: number): void {
    const branches = 18;
    const speed = 26 * scale;

    for (let b = 0; b < branches; b++) {
      const dir = this.fibonacciDirection(b, branches, 0.12);
      dir.y = dir.y * 0.75 + 0.35;
      dir.normalize();

      for (let k = 0; k < 4; k++) {
        const spd = speed * (0.88 + k * 0.045);
        this.spawnParticle({
          x: pos.x,
          y: pos.y,
          z: pos.z,
          vx: dir.x * spd + (Math.random() - 0.5) * 1.1,
          vy: dir.y * spd + (Math.random() - 0.5) * 1.1,
          vz: dir.z * spd + (Math.random() - 0.5) * 1.1,
          drag: 0.962,
          gravity: -6.2,
          maxLife: 2.05 + Math.random() * 0.35,
          size: 2.0 * scale,
          glow: 1.25,
          r1: pal.core.r,
          g1: pal.core.g,
          b1: pal.core.b,
          r2: pal.primary.r,
          g2: pal.primary.g,
          b2: pal.primary.b,
          twinkleFreq: 0,
          trailRate: 0.038,
          secondaryKind: 0,
        });
      }
    }
  }

  private spawnBrocade(pos: THREE.Vector3, pal: Palette, scale: number): void {
    const count = 215;
    const silver = new THREE.Color('#fff5cc');
    const gold = new THREE.Color('#ffb703');
    const speed = 23 * scale;

    for (let i = 0; i < count; i++) {
      const dir = this.fibonacciDirection(i, count, 0.08);
      const spd = speed * (0.84 + Math.random() * 0.28);
      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: dir.x * spd,
        vy: dir.y * spd,
        vz: dir.z * spd,
        drag: 0.958,
        gravity: -4.9,
        maxLife: 2.15 + Math.random() * 0.5,
        size: 1.7 * scale,
        glow: 1.12,
        r1: silver.r,
        g1: silver.g,
        b1: silver.b,
        r2: Math.random() < 0.35 ? pal.primary.r : gold.r,
        g2: Math.random() < 0.35 ? pal.primary.g : gold.g,
        b2: Math.random() < 0.35 ? pal.primary.b : gold.b,
        twinkleFreq: 24 + Math.random() * 14,
        trailRate: 0.052,
        secondaryKind: 2,
      });
    }
  }

  private spawnCrossette(pos: THREE.Vector3, pal: Palette, scale: number): void {
    const count = 40;
    const speed = 23 * scale;

    for (let i = 0; i < count; i++) {
      const dir = this.fibonacciDirection(i, count, 0.1);
      const spd = speed * (0.9 + Math.random() * 0.2);
      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: dir.x * spd,
        vy: dir.y * spd,
        vz: dir.z * spd,
        drag: 0.972,
        gravity: -4.5,
        maxLife: 0.62 + Math.random() * 0.12,
        size: 2.2 * scale,
        glow: 1.35,
        r1: pal.primary.r,
        g1: pal.primary.g,
        b1: pal.primary.b,
        r2: pal.secondary.r,
        g2: pal.secondary.g,
        b2: pal.secondary.b,
        twinkleFreq: 0,
        trailRate: 0.038,
        secondaryKind: 1,
      });
    }
  }

  private spawnSaturn(pos: THREE.Vector3, pal: Palette, scale: number): void {
    const coreCount = 110;
    const coreSpeed = 13 * scale;
    for (let i = 0; i < coreCount; i++) {
      const dir = this.fibonacciDirection(i, coreCount, 0.08);
      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: dir.x * coreSpeed,
        vy: dir.y * coreSpeed,
        vz: dir.z * coreSpeed,
        drag: 0.966,
        gravity: -4.6,
        maxLife: 1.7 + Math.random() * 0.3,
        size: 1.6 * scale,
        glow: 1.1,
        r1: pal.secondary.r,
        g1: pal.secondary.g,
        b1: pal.secondary.b,
        r2: pal.core.r,
        g2: pal.core.g,
        b2: pal.core.b,
        twinkleFreq: 14,
        trailRate: 0,
        secondaryKind: 0,
      });
    }

    const euler = new THREE.Euler(0.45, (Math.random() - 0.5) * 0.8, 0.35);
    const quat = new THREE.Quaternion().setFromEuler(euler);
    const ringCount = 110;
    const ringSpeed = 24.5 * scale;
    const vec = new THREE.Vector3();

    for (let i = 0; i < ringCount; i++) {
      const a = (i / ringCount) * Math.PI * 2;
      vec.set(Math.cos(a), 0, Math.sin(a)).applyQuaternion(quat);
      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: vec.x * ringSpeed,
        vy: vec.y * ringSpeed,
        vz: vec.z * ringSpeed,
        drag: 0.968,
        gravity: -4.6,
        maxLife: 1.9 + Math.random() * 0.3,
        size: 1.7 * scale,
        glow: 1.2,
        r1: pal.primary.r,
        g1: pal.primary.g,
        b1: pal.primary.b,
        r2: pal.primary.r,
        g2: pal.primary.g,
        b2: pal.primary.b,
        twinkleFreq: 10,
        trailRate: 0.062,
        secondaryKind: 0,
      });
    }
  }

  private spawnCrossetteSplit(idx: number): void {
    const px = this.positions[idx * 3];
    const py = this.positions[idx * 3 + 1];
    const pz = this.positions[idx * 3 + 2];
    const cr = this.r2[idx];
    const cg = this.g2[idx];
    const cb = this.b2[idx];

    if (Math.random() < 0.35) {
      this.sound.playSecondaryPop(px, pz);
    }

    const baseAxis = new THREE.Vector3(
      Math.random() - 0.5,
      Math.random() - 0.5,
      Math.random() - 0.5
    ).normalize();
    const perp1 = new THREE.Vector3(1, 0, 0);
    if (Math.abs(baseAxis.x) > 0.8) perp1.set(0, 1, 0);
    perp1.crossVectors(baseAxis, perp1).normalize();
    const perp2 = new THREE.Vector3().crossVectors(baseAxis, perp1).normalize();

    const dirs = [
      perp1,
      perp1.clone().negate(),
      perp2,
      perp2.clone().negate(),
    ];

    const splitSpd = 10.5;
    for (const d of dirs) {
      this.spawnParticle({
        x: px,
        y: py,
        z: pz,
        vx: d.x * splitSpd + this.vx[idx] * 0.25,
        vy: d.y * splitSpd + this.vy[idx] * 0.25,
        vz: d.z * splitSpd + this.vz[idx] * 0.25,
        drag: 0.96,
        gravity: -5.2,
        maxLife: 0.85 + Math.random() * 0.25,
        size: 1.35,
        glow: 1.15,
        r1: 1.0,
        g1: 0.98,
        b1: 0.92,
        r2: cr,
        g2: cg,
        b2: cb,
        twinkleFreq: 18,
        trailRate: 0.055,
        secondaryKind: 0,
      });
    }
  }

  private buildNewYearTextPoints(): { x: number; y: number; line: 0 | 1 }[] {
    const canvas = document.createElement('canvas');
    const width = 920;
    const height = 320;
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 230px "Be Vietnam Pro", "Segoe UI", Arial, sans-serif';
    ctx.fillText('2027', width / 2, height / 2);

    const img = ctx.getImageData(0, 0, width, height).data;
    const raw: { x: number; y: number; line: 0 | 1 }[] = [];

    // Lấy mẫu đều để các nét số hiện rõ, tô vàng bên trái và đỏ bên phải.
    const step = 5;
    const scale = 0.09;
    const halfH = height / 2;

    for (let py = 2; py < height - 2; py += step) {
      for (let px = 2; px < width - 2; px += step) {
        const alpha = img[(py * width + px) * 4 + 3];
        if (alpha > 135) {
          raw.push({
            x: (px - width / 2) * scale,
            y: (halfH - py) * scale,
            line: px < width / 2 ? 0 : 1,
          });
        }
      }
    }

    // Giới hạn tối đa ~1750 điểm nếu mật độ quá dày để giữ chữ thanh thoát
    if (raw.length > 1750) {
      const stride = raw.length / 1750;
      const sampled: { x: number; y: number; line: 0 | 1 }[] = [];
      for (let i = 0; i < 1750; i++) {
        sampled.push(raw[Math.floor(i * stride)]);
      }
      return sampled;
    }

    return raw;
  }

  private spawnNewYearText(pos: THREE.Vector3, scale: number): void {
    const pts = this.newYearTextPoints;
    if (pts.length === 0) return;

    // Hướng mặt chữ về phía camera hiện tại
    const toCamAngle = Math.atan2(
      this.camera.position.x - pos.x,
      this.camera.position.z - pos.z
    );
    const quat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      toCamAngle
    );
    const vec = new THREE.Vector3();

    const gold1 = new THREE.Color('#ffe066');
    const gold2 = new THREE.Color('#ff9f1c');
    const red1 = new THREE.Color('#ff3d71');
    const red2 = new THREE.Color('#ffd166');

    // Vòng hào quang elip bung rộng ra ngoài khung chữ để tôn nét chữ ở giữa
    const ringCount = 68;
    for (let i = 0; i < ringCount; i++) {
      const a = (i / ringCount) * Math.PI * 2;
      vec.set(Math.cos(a) * 66, Math.sin(a) * 34, 0).applyQuaternion(quat);
      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: vec.x,
        vy: vec.y,
        vz: vec.z,
        drag: 0.968,
        gravity: -2.0,
        maxLife: 1.85 + Math.random() * 0.35,
        size: 1.3,
        glow: 0.88,
        r1: gold1.r,
        g1: gold1.g,
        b1: gold1.b,
        r2: red1.r,
        g2: red1.g,
        b2: red1.b,
        twinkleFreq: 14,
        trailRate: 0.085,
        secondaryKind: 0,
      });
    }

    // Các ngôi sao pháo hoa bay từ tâm nổ kết thành số "2027".
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      vec
        .set(pt.x * scale, pt.y * scale, (Math.random() - 0.5) * 0.35)
        .applyQuaternion(quat);

      const c1 = pt.line === 0 ? gold1 : red1;
      const c2 = pt.line === 0 ? gold2 : red2;

      this.spawnParticle({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: (Math.random() - 0.5) * 0.35,
        vy: -0.25 - Math.random() * 0.25,
        vz: (Math.random() - 0.5) * 0.35,
        drag: 0.95,
        gravity: -0.42,
        maxLife: 4.5 + Math.random() * 0.55,
        size: 1.22,
        glow: 0.95,
        r1: c1.r,
        g1: c1.g,
        b1: c1.b,
        r2: c2.r,
        g2: c2.g,
        b2: c2.b,
        twinkleFreq: 10 + Math.random() * 6,
        trailRate: 0.095,
        secondaryKind: 0,
        targetX: pos.x + vec.x,
        targetY: pos.y + vec.y,
        targetZ: pos.z + vec.z,
        assembleTime: 0.44 + Math.random() * 0.14,
      });
    }
  }

  private spawnCrackleSpark(idx: number): void {
    const px = this.positions[idx * 3];
    const py = this.positions[idx * 3 + 1];
    const pz = this.positions[idx * 3 + 2];

    for (let k = 0; k < 2; k++) {
      this.spawnParticle({
        x: px + (Math.random() - 0.5) * 0.8,
        y: py + (Math.random() - 0.5) * 0.8,
        z: pz + (Math.random() - 0.5) * 0.8,
        vx: (Math.random() - 0.5) * 6,
        vy: (Math.random() - 0.5) * 6,
        vz: (Math.random() - 0.5) * 6,
        drag: 0.92,
        gravity: -2.5,
        maxLife: 0.16 + Math.random() * 0.12,
        size: 1.65,
        glow: 1.55,
        r1: 1.0,
        g1: 0.96,
        b1: 0.85,
        r2: this.r2[idx],
        g2: this.g2[idx],
        b2: this.b2[idx],
        twinkleFreq: 35,
        trailRate: 0,
        secondaryKind: 0,
      });
    }
  }

  // Cấp phát hạt vào TypedArray pool (O(1))
  private spawnParticle(opts: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    drag: number;
    gravity: number;
    maxLife: number;
    size: number;
    glow: number;
    r1: number;
    g1: number;
    b1: number;
    r2: number;
    g2: number;
    b2: number;
    twinkleFreq: number;
    trailRate: number;
    secondaryKind: number;
    targetX?: number;
    targetY?: number;
    targetZ?: number;
    assembleTime?: number;
  }): void {
    if (this.freeTop <= 0) return;
    const idx = this.freeStack[--this.freeTop];
    this.activeIndices[this.activeCount++] = idx;

    this.positions[idx * 3] = opts.x;
    this.positions[idx * 3 + 1] = opts.y;
    this.positions[idx * 3 + 2] = opts.z;

    this.vx[idx] = opts.vx;
    this.vy[idx] = opts.vy;
    this.vz[idx] = opts.vz;
    this.drag[idx] = opts.drag;
    this.gravity[idx] = opts.gravity;
    this.age[idx] = 0;
    this.maxLife[idx] = opts.maxLife;
    this.baseSize[idx] = opts.size;
    this.baseGlow[idx] = opts.glow;

    this.r1[idx] = opts.r1;
    this.g1[idx] = opts.g1;
    this.b1[idx] = opts.b1;
    this.r2[idx] = opts.r2;
    this.g2[idx] = opts.g2;
    this.b2[idx] = opts.b2;

    this.colors[idx * 3] = opts.r1;
    this.colors[idx * 3 + 1] = opts.g1;
    this.colors[idx * 3 + 2] = opts.b1;
    this.sizes[idx] = opts.size;
    this.alphas[idx] = 1;
    this.glows[idx] = opts.glow;
    this.twinkles[idx] = 1;

    this.twinkleFreq[idx] = opts.twinkleFreq;
    this.twinklePhase[idx] = Math.random() * Math.PI * 2;
    this.trailRate[idx] = opts.trailRate;
    this.trailTimer[idx] = 0;
    this.secondaryKind[idx] = opts.secondaryKind;

    this.sx[idx] = opts.x;
    this.sy[idx] = opts.y;
    this.sz[idx] = opts.z;
    this.tx[idx] = opts.targetX ?? 0;
    this.ty[idx] = opts.targetY ?? 0;
    this.tz[idx] = opts.targetZ ?? 0;
    this.assembleTime[idx] = opts.assembleTime ?? 0;
  }

  // ============================================================================
  // VÒNG LẶP CẬP NHẬT & BIÊN ĐẠO TRÌNH DIỄN
  // ============================================================================

  private updateChoreography(): void {
    // Thực thi các phát bắn theo lịch (quạt pháo hoa)
    for (let i = this.scheduledQueue.length - 1; i >= 0; i--) {
      if (this.elapsed >= this.scheduledQueue[i].time) {
        const job = this.scheduledQueue[i];
        this.scheduledQueue.splice(i, 1);
        job.fn();
      }
    }

    if (this.showMode === 'manual') return;
    if (this.elapsed < this.textHoldUntil) return;

    // Định kỳ bắn pháo hoa tạo số "2027" trong chế độ tự động.
    if (this.showMode === 'auto' && this.elapsed >= this.nextTextShowTime) {
      this.triggerNewYearTextShow();
      return;
    }

    if (this.elapsed < this.nextAutoShowTime) return;

    const launchers = this.env.launcherPositions;

    if (this.showMode === 'finale') {
      // Cao trào dồn dập
      const pattern = Math.random();
      if (pattern < 0.35) {
        // Quạt 3 hoặc 5 quả
        const count = Math.random() < 0.5 ? 3 : 5;
        const pal = this.pickPalette();
        const type = this.resolveType('random');
        for (let i = 0; i < count; i++) {
          const origin = launchers[i % launchers.length];
          this.scheduleAction(i * 0.13, () => {
            const target = new THREE.Vector3(
              origin.x + (Math.random() - 0.5) * 8,
              32 + Math.random() * 18,
              origin.z + (Math.random() - 0.5) * 8
            );
            this.launchRocket(origin, target, type, pal, 1.08);
          });
        }
        this.nextAutoShowTime = this.elapsed + 0.85 + Math.random() * 0.4;
      } else {
        // Cặp đôi song sinh cực mạnh
        const idxA = Math.floor(Math.random() * 2); // 0 hoặc 1
        const idxB = 4 - idxA;
        const pal = this.pickPalette();
        const type = this.resolveType('random');
        [launchers[idxA], launchers[idxB]].forEach((org) => {
          const target = new THREE.Vector3(
            org.x + (Math.random() - 0.5) * 8,
            35 + Math.random() * 16,
            org.z + (Math.random() - 0.5) * 8
          );
          this.launchRocket(org, target, type, pal, 1.15);
        });
        if (Math.random() < 0.28) {
          this.launchFountain(launchers[2], pal);
        }
        this.nextAutoShowTime = this.elapsed + 0.55 + Math.random() * 0.35;
      }
      return;
    }

    // Chế độ Tự động nghệ thuật (Auto) có xen kẽ cao trào rực rỡ
    const roll = Math.random();
    if (roll < 0.42) {
      // Quả đơn hoành tráng
      const origin = launchers[Math.floor(Math.random() * launchers.length)];
      const target = new THREE.Vector3(
        origin.x + (Math.random() - 0.5) * 16,
        32 + Math.random() * 18,
        origin.z + (Math.random() - 0.5) * 12
      );
      this.launchRocket(origin, target, this.resolveType('random'), this.pickPalette(), 1.1);
      this.nextAutoShowTime = this.elapsed + 0.9 + Math.random() * 0.65;
    } else if (roll < 0.72) {
      // Cặp đối xứng hai bên vịnh
      const pal = this.pickPalette();
      const type = this.resolveType('random');
      const pair = Math.random() < 0.5 ? [1, 3] : [0, 4];
      for (const idx of pair) {
        const origin = launchers[idx];
        const target = new THREE.Vector3(
          origin.x * 0.95,
          34 + Math.random() * 12,
          origin.z + (Math.random() - 0.5) * 6
        );
        this.launchRocket(origin, target, type, pal, 1.08);
      }
      this.nextAutoShowTime = this.elapsed + 1.35 + Math.random() * 0.65;
    } else if (roll < 0.88) {
      // Loạt quạt 3-5 quả nối tiếp sóng ngang
      const pal = this.pickPalette();
      const indices = Math.random() < 0.45 ? [0, 1, 2, 3, 4] : [1, 2, 3];
      indices.forEach((lIdx, step) => {
        this.scheduleAction(step * 0.15, () => {
          const origin = launchers[lIdx];
          const target = new THREE.Vector3(
            origin.x,
            34 + (lIdx === 2 ? 9 : 0),
            origin.z
          );
          this.launchRocket(origin, target, this.resolveType('random'), pal, 1.08);
        });
      });
      this.nextAutoShowTime = this.elapsed + 2.0 + Math.random() * 0.7;
    } else {
      // Đài phun lửa bờ hồ + chùm Liễu Rủ / Vương Miện tầm cao
      const pal = this.pickPalette();
      this.launchFountain(launchers[1], pal);
      this.launchFountain(launchers[3], pal);
      this.scheduleAction(0.35, () => {
        this.launchRocket(
          launchers[2],
          new THREE.Vector3(0, 44, -34),
          Math.random() < 0.5 ? 'willow' : 'brocade',
          pal,
          1.22
        );
      });
      this.nextAutoShowTime = this.elapsed + 2.35;
    }
  }

  private updateRockets(dt: number): void {
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.age += dt;
      r.vel.y += r.gravity * dt;
      r.pos.addScaledVector(r.vel, dt);

      // Rắc tia lửa vàng cam từ đuôi ống pháo khi bay lên
      r.trailTimer += dt;
      while (r.trailTimer >= 0.014) {
        r.trailTimer -= 0.014;
        this.spawnParticle({
          x: r.pos.x + (Math.random() - 0.5) * 0.35,
          y: r.pos.y,
          z: r.pos.z + (Math.random() - 0.5) * 0.35,
          vx: (Math.random() - 0.5) * 2.2 - r.vel.x * 0.05,
          vy: -2.0 - Math.random() * 2.5,
          vz: (Math.random() - 0.5) * 2.2 - r.vel.z * 0.05,
          drag: 0.94,
          gravity: -4.5,
          maxLife: 0.32 + Math.random() * 0.2,
          size: 1.15,
          glow: 1.15,
          r1: 1.0,
          g1: 0.88,
          b1: 0.55,
          r2: 1.0,
          g2: 0.42,
          b2: 0.12,
          twinkleFreq: 0,
          trailRate: 0,
          secondaryKind: 0,
        });
      }

      if (r.age >= r.fuseTime) {
        this.explodeShell(r);
        this.rockets.splice(i, 1);
      }
    }
  }

  private updateFountains(dt: number): void {
    for (let i = this.fountains.length - 1; i >= 0; i--) {
      const f = this.fountains[i];
      f.age += dt;
      f.emitCarry += dt * 135;

      this.sound.playFountainTick(f.pos.x);

      while (f.emitCarry >= 1) {
        f.emitCarry -= 1;
        const spreadX = (Math.random() - 0.5) * 5.2;
        const spreadZ = (Math.random() - 0.5) * 5.2;
        const up = 22 + Math.random() * 14;
        const useSec = Math.random() < 0.35;
        const c = useSec ? f.palette.secondary : f.palette.primary;

        this.spawnParticle({
          x: f.pos.x + (Math.random() - 0.5) * 0.4,
          y: f.pos.y,
          z: f.pos.z + (Math.random() - 0.5) * 0.4,
          vx: spreadX,
          vy: up,
          vz: spreadZ,
          drag: 0.965,
          gravity: -12.5,
          maxLife: 1.15 + Math.random() * 0.5,
          size: 1.25,
          glow: 1.15,
          r1: 1.0,
          g1: 0.95,
          b1: 0.78,
          r2: c.r,
          g2: c.g,
          b2: c.b,
          twinkleFreq: 16,
          trailRate: 0,
          secondaryKind: 0,
        });
      }

      if (f.age >= f.duration) {
        this.fountains.splice(i, 1);
      }
    }
  }

  private updateParticles(dt: number): void {
    const dragFactorScale = dt * 60;

    let i = 0;
    while (i < this.activeCount) {
      const idx = this.activeIndices[i];
      const nextAge = this.age[idx] + dt;
      const lifeMax = this.maxLife[idx];

      if (nextAge >= lifeMax) {
        // Kích hoạt hiệu ứng cấp 2 trước khi xóa
        const sec = this.secondaryKind[idx];
        if (sec === 1) {
          this.spawnCrossetteSplit(idx);
        } else if (sec === 2 && Math.random() < 0.48) {
          this.spawnCrackleSpark(idx);
        }

        // Xóa hạt theo kỹ thuật swap-remove O(1)
        this.alphas[idx] = 0;
        this.sizes[idx] = 0;
        this.freeStack[this.freeTop++] = idx;
        this.activeIndices[i] = this.activeIndices[--this.activeCount];
        continue;
      }

      this.age[idx] = nextAge;
      const progress = nextAge / lifeMax;
      const p3 = idx * 3;
      const aTime = this.assembleTime[idx];

      if (aTime > 0 && nextAge < aTime) {
        // Phase 1 của pháo hoa chữ: bay bung từ tâm nổ tới đúng vị trí chữ
        const u = nextAge / aTime;
        const ease = 1 - Math.pow(1 - u, 3);
        this.positions[p3] = this.sx[idx] + (this.tx[idx] - this.sx[idx]) * ease;
        this.positions[p3 + 1] = this.sy[idx] + (this.ty[idx] - this.sy[idx]) * ease;
        this.positions[p3 + 2] = this.sz[idx] + (this.tz[idx] - this.sz[idx]) * ease;
      } else {
        // Vật lý bình thường (hoặc Phase 2 giữ chữ rơi rất nhẹ nhàng)
        const d = Math.pow(this.drag[idx], dragFactorScale);
        this.vx[idx] *= d;
        this.vy[idx] = this.vy[idx] * d + this.gravity[idx] * dt;
        this.vz[idx] *= d;

        this.positions[p3] += this.vx[idx] * dt;
        this.positions[p3 + 1] += this.vy[idx] * dt;
        this.positions[p3 + 2] += this.vz[idx] * dt;

        if (this.positions[p3 + 1] <= 0.1) {
          this.positions[p3 + 1] = 0.1;
          this.vy[idx] = Math.abs(this.vy[idx]) * 0.25;
          this.age[idx] = Math.max(this.age[idx], lifeMax * 0.88);
        }
      }

      // Sinh hạt đuôi ánh sáng mượt (chữ chỉ sinh đuôi lúc đang bay bung ra)
      const tRate = this.trailRate[idx];
      const allowTrail = aTime > 0 ? nextAge < aTime : progress < 0.82;
      if (tRate > 0 && allowTrail) {
        this.trailTimer[idx] += dt;
        if (this.trailTimer[idx] >= tRate) {
          this.trailTimer[idx] = 0;
          const fadeTrail = 1 - progress * 0.55;
          this.spawnParticle({
            x: this.positions[p3],
            y: this.positions[p3 + 1],
            z: this.positions[p3 + 2],
            vx: this.vx[idx] * 0.08,
            vy: this.vy[idx] * 0.08,
            vz: this.vz[idx] * 0.08,
            drag: 0.92,
            gravity: -1.4,
            maxLife: 0.26 + (1 - progress) * 0.18,
            size: this.baseSize[idx] * 0.6 * fadeTrail,
            glow: 0.65 * fadeTrail,
            r1: this.colors[p3],
            g1: this.colors[p3 + 1],
            b1: this.colors[p3 + 2],
            r2: this.r2[idx],
            g2: this.g2[idx],
            b2: this.b2[idx],
            twinkleFreq: 0,
            trailRate: 0,
            secondaryKind: 0,
          });
        }
      }

      // Nội suy màu sắc từ lõi nóng -> màu 1 -> màu 2
      const colorMix = Math.min(1, progress * 1.35);
      this.colors[p3] = this.r1[idx] + (this.r2[idx] - this.r1[idx]) * colorMix;
      this.colors[p3 + 1] = this.g1[idx] + (this.g2[idx] - this.g1[idx]) * colorMix;
      this.colors[p3 + 2] = this.b1[idx] + (this.b2[idx] - this.b1[idx]) * colorMix;

      // Độ mờ tắt êm ở nửa sau cuộc đời
      const fadeOut = progress < 0.55 ? 1.0 : Math.pow(1.0 - (progress - 0.55) / 0.45, 1.55);
      this.alphas[idx] = fadeOut;
      this.sizes[idx] = this.baseSize[idx] * (0.55 + 0.45 * (1 - progress * 0.65));
      this.glows[idx] = this.baseGlow[idx] * (0.45 + 0.55 * fadeOut);

      // Hiệu ứng nhấp nháy lấp lánh
      const tf = this.twinkleFreq[idx];
      if (tf > 0) {
        const flicker = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(this.elapsed * tf + this.twinklePhase[idx]));
        this.twinkles[idx] = progress > 0.3 ? flicker : 1.0;
      } else {
        this.twinkles[idx] = 1.0;
      }

      i++;
    }

    // Đánh dấu GPU cần cập nhật buffer
    (this.particleGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.attributes.aGlow as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.attributes.aTwinkle as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateWaterLights(dt: number): void {
    this.waterLightScratch.length = 0;

    // Giảm dần ánh sáng các vụ nổ cũ
    for (let i = this.waterLightsPool.length - 1; i >= 0; i--) {
      const wl = this.waterLightsPool[i];
      wl.age += dt;
      if (wl.age >= wl.duration) {
        this.waterLightsPool.splice(i, 1);
        continue;
      }
      const fade = Math.pow(1 - wl.age / wl.duration, 1.45);
      this.waterLightScratch.push({
        position: wl.pos,
        color: wl.color.clone().multiplyScalar(fade),
      });
    }

    // Bổ sung ánh sáng từ rocket đang bay lên (để bóng lửa rocket phản chiếu nhẹ xuống hồ)
    for (const r of this.rockets) {
      if (this.waterLightScratch.length >= 16) break;
      this.waterLightScratch.push({
        position: r.pos,
        color: new THREE.Color(0.36, 0.22, 0.08),
      });
    }

    if (this.waterLightScratch.length > 16) {
      this.waterLightScratch.length = 16;
    }
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.rafId = window.requestAnimationFrame(this.animate);

    const rawDt = this.clock.getDelta();
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.elapsed += dt;

    // Tự động xoay nhẹ camera ngắm cảnh nếu người dùng bật
    if (this.autoCamera) {
      const angle = this.elapsed * 0.14;
      const targetX = Math.sin(angle) * 28;
      const targetZ = 72 - Math.cos(angle * 0.7) * 10;
      const targetY = 14 + Math.sin(angle * 0.9) * 3.5;
      this.camera.position.x += (targetX - this.camera.position.x) * dt * 0.9;
      this.camera.position.z += (targetZ - this.camera.position.z) * dt * 0.9;
      this.camera.position.y += (targetY - this.camera.position.y) * dt * 0.9;
    }

    this.controls.update();

    this.updateChoreography();
    this.updateRockets(dt);
    this.updateFountains(dt);
    this.updateParticles(dt);
    this.updateWaterLights(dt);

    this.env.update(dt, this.elapsed, this.camera.position, this.waterLightScratch);

    this.composer.render();

    // Tính FPS & báo cáo thống kê gọn nhẹ mỗi 0.4 giây
    this.fpsAccum += rawDt;
    this.fpsFrames++;
    if (this.elapsed - this.lastStatsEmit >= 0.4) {
      if (this.fpsAccum > 0) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      }
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      this.lastStatsEmit = this.elapsed;

      this.onStats?.({
        launchedCount: this.launchedCount,
        activeParticles: this.activeCount,
        fps: this.currentFps,
      });
    }
  };

  // ============================================================================
  // SỰ KIỆN TƯƠNG TÁC CHUỘT / CHẠM BẦU TRỜI 3D
  // ============================================================================

  private handlePointerDown = (e: PointerEvent): void => {
    this.isPointerDown = true;
    this.pointerDownPos.set(e.clientX, e.clientY);
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (!this.isPointerDown) return;
    this.isPointerDown = false;

    // Chỉ coi là click bắn pháo nếu chuột không kéo xoay camera quá 6px
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    if (dx * dx + dy * dy > 36) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );

    this.raycaster.setFromCamera(ndc, this.camera);

    // Giao tia với mặt phẳng đứng luôn hướng về camera qua vùng tâm bệ phóng (0, 26, -34)
    const planeNormal = new THREE.Vector3();
    this.camera.getWorldDirection(planeNormal);
    planeNormal.y = 0;
    if (planeNormal.lengthSq() < 0.01) {
      planeNormal.set(0, 0, -1);
    }
    planeNormal.normalize();
    const launchPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
      planeNormal,
      new THREE.Vector3(0, 26, -34)
    );
    const hit = new THREE.Vector3();
    const intersected = this.raycaster.ray.intersectPlane(launchPlane, hit);

    if (!intersected) return;

    // Giới hạn độ cao & chiều ngang hợp lý
    hit.x = Math.max(-72, Math.min(72, hit.x));
    hit.y = Math.max(18, Math.min(64, hit.y));
    hit.z = Math.max(-60, Math.min(-18, hit.z));

    // Chọn bệ phóng gần điểm click nhất theo trục X
    let bestLauncher = this.env.launcherPositions[0];
    let bestDist = Infinity;
    for (const lp of this.env.launcherPositions) {
      const dist = Math.abs(lp.x - hit.x);
      if (dist < bestDist) {
        bestDist = dist;
        bestLauncher = lp;
      }
    }

    const type = this.resolveType(this.selectedType);
    const pal = this.pickPalette();

    if (type === 'fountain') {
      this.launchFountain(bestLauncher, pal);
    } else {
      this.launchRocket(bestLauncher, hit, type, pal, 1.12);
    }
  };

  private handleResize = (): void => {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
    this.particleMat.uniforms.uPixelRatio.value = pixelRatio;
    this.env.setPixelRatio(pixelRatio);
  };

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
    }
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);

    this.controls.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
    this.env.dispose();
    this.composer.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
