import * as THREE from 'three';
import {
  SKY_FRAGMENT_SHADER,
  SKY_VERTEX_SHADER,
  STAR_FRAGMENT_SHADER,
  STAR_VERTEX_SHADER,
  WATER_FRAGMENT_SHADER,
  WATER_VERTEX_SHADER,
} from './shaders';
import type { SceneTheme } from '../types/fireworks';

export interface WaterLightData {
  position: THREE.Vector3;
  color: THREE.Color;
}

interface DynamicFlashLight {
  light: THREE.PointLight;
  life: number;
  maxLife: number;
  intensity: number;
}

interface HarborBoat {
  group: THREE.Group;
  baseZ: number;
  speed: number;
  phase: number;
}

const LAUNCHER_X_POSITIONS = [-44, -22, 0, 22, 44];
const LAUNCHER_Z = -34;

export class SceneEnvironment {
  public readonly root = new THREE.Group();
  public readonly launcherPositions: THREE.Vector3[] = LAUNCHER_X_POSITIONS.map(
    (x) => new THREE.Vector3(x, 0.9, LAUNCHER_Z)
  );

  private skyUniforms: {
    uTime: { value: number };
    uZenithColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSkyFlashColor: { value: THREE.Color };
    uSkyFlashIntensity: { value: number };
    uMilkyWayStrength: { value: number };
  };

  private waterUniforms: {
    uTime: { value: number };
    uCameraPos: { value: THREE.Vector3 };
    uHorizonColor: { value: THREE.Color };
    uWaterBaseColor: { value: THREE.Color };
    uMoonDir: { value: THREE.Vector3 };
    uCityGlowStrength: { value: number };
    uLightPositions: { value: THREE.Vector3[] };
    uLightColors: { value: THREE.Color[] };
  };

  private starUniforms: {
    uTime: { value: number };
    uPixelRatio: { value: number };
  };

  private starsPoints: THREE.Points;
  private moonGroup: THREE.Group;

  private harborGroup = new THREE.Group();
  private mountainsGroup = new THREE.Group();
  private cosmosGroup = new THREE.Group();
  private launchersGroup = new THREE.Group();

  private beaconMaterials: THREE.MeshBasicMaterial[] = [];
  private lanternMeshes: { mesh: THREE.Mesh; baseX: number; baseZ: number; phase: number }[] = [];
  private boats: HarborBoat[] = [];
  private flashLights: DynamicFlashLight[] = [];
  private skyFlashColor = new THREE.Color(0x000000);
  private skyFlashIntensity = 0;

  private texturesToDispose: THREE.CanvasTexture[] = [];
  private currentTheme: SceneTheme = 'harbor';

  constructor(pixelRatio: number) {
    // 1. Bầu trời đêm shader
    this.skyUniforms = {
      uTime: { value: 0 },
      uZenithColor: { value: new THREE.Color('#020512') },
      uHorizonColor: { value: new THREE.Color('#0b1633') },
      uSkyFlashColor: { value: new THREE.Color('#000000') },
      uSkyFlashIntensity: { value: 0 },
      uMilkyWayStrength: { value: 0.7 },
    };

    const skyGeo = new THREE.SphereGeometry(420, 48, 32);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.root.add(skyDome);

    // 2. Dải sao lung linh 3D
    this.starUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
    };
    this.starsPoints = this.createStarfield();
    this.root.add(this.starsPoints);

    // 3. Mặt trăng bạc dịu dàng
    this.moonGroup = this.createMoon();
    this.root.add(this.moonGroup);

    // 4. Mặt hồ phản chiếu ánh sáng thời gian thực
    const lightPositions = Array.from({ length: 16 }, () => new THREE.Vector3(0, 60, -50));
    const lightColors = Array.from({ length: 16 }, () => new THREE.Color(0, 0, 0));

    this.waterUniforms = {
      uTime: { value: 0 },
      uCameraPos: { value: new THREE.Vector3(0, 14, 72) },
      uHorizonColor: { value: new THREE.Color('#0b1633') },
      uWaterBaseColor: { value: new THREE.Color('#030816') },
      uMoonDir: { value: new THREE.Vector3(-0.38, 0.34, -0.86).normalize() },
      uCityGlowStrength: { value: 1.0 },
      uLightPositions: { value: lightPositions },
      uLightColors: { value: lightColors },
    };

    const waterGeo = new THREE.PlaneGeometry(580, 580, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      uniforms: this.waterUniforms,
    });
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.y = 0;
    this.root.add(waterMesh);

    // 5. Ánh sáng môi trường + 4 PointLight động chiếu sáng công trình khi pháo nổ
    const ambientLight = new THREE.AmbientLight(0x2d3c66, 0.85);
    this.root.add(ambientLight);

    const moonLight = new THREE.DirectionalLight(0xa4c0ff, 0.62);
    moonLight.position.set(-120, 110, -260);
    this.root.add(moonLight);

    for (let i = 0; i < 4; i++) {
      const pt = new THREE.PointLight(0xffffff, 0, 240, 1.35);
      pt.position.set(0, 50, -40);
      this.root.add(pt);
      this.flashLights.push({ light: pt, life: 0, maxLife: 1, intensity: 0 });
    }

    // 6. Dựng 3 chủ đề cảnh + các bệ phóng trên mặt hồ
    this.buildLaunchers();
    this.buildHarborTheme();
    this.buildMountainsTheme();
    this.buildCosmosTheme();

    this.root.add(this.launchersGroup);
    this.root.add(this.harborGroup);
    this.root.add(this.mountainsGroup);
    this.root.add(this.cosmosGroup);

    this.setTheme('harbor');
  }

  public setTheme(theme: SceneTheme): void {
    this.currentTheme = theme;
    this.harborGroup.visible = theme === 'harbor';
    this.mountainsGroup.visible = theme === 'mountains';
    this.cosmosGroup.visible = theme === 'cosmos';

    if (theme === 'harbor') {
      this.skyUniforms.uZenithColor.value.set('#020512');
      this.skyUniforms.uHorizonColor.value.set('#0c1736');
      this.skyUniforms.uMilkyWayStrength.value = 0.62;
      this.waterUniforms.uHorizonColor.value.set('#0c1736');
      this.waterUniforms.uWaterBaseColor.value.set('#030816');
      this.waterUniforms.uCityGlowStrength.value = 1.0;
      this.moonGroup.visible = true;
    } else if (theme === 'mountains') {
      this.skyUniforms.uZenithColor.value.set('#020611');
      this.skyUniforms.uHorizonColor.value.set('#0a1b2e');
      this.skyUniforms.uMilkyWayStrength.value = 0.92;
      this.waterUniforms.uHorizonColor.value.set('#0a1b2e');
      this.waterUniforms.uWaterBaseColor.value.set('#020914');
      this.waterUniforms.uCityGlowStrength.value = 0.14;
      this.moonGroup.visible = true;
    } else {
      this.skyUniforms.uZenithColor.value.set('#02010c');
      this.skyUniforms.uHorizonColor.value.set('#0d0b26');
      this.skyUniforms.uMilkyWayStrength.value = 1.38;
      this.waterUniforms.uHorizonColor.value.set('#0d0b26');
      this.waterUniforms.uWaterBaseColor.value.set('#02020b');
      this.waterUniforms.uCityGlowStrength.value = 0.05;
      this.moonGroup.visible = false;
    }
  }

  public setShowStars(show: boolean): void {
    this.starsPoints.visible = show;
  }

  public setPixelRatio(pixelRatio: number): void {
    this.starUniforms.uPixelRatio.value = pixelRatio;
  }

  public triggerExplosionFlash(pos: THREE.Vector3, color: THREE.Color, strength = 1): void {
    if (strength * 0.55 > this.skyFlashIntensity * 0.7) {
      this.skyFlashColor.copy(color);
      this.skyFlashIntensity = Math.min(1.25, this.skyFlashIntensity + 0.42 * strength);
    }

    let target = this.flashLights[0];
    let minRatio = Infinity;
    for (const fl of this.flashLights) {
      const ratio = fl.life <= 0 ? -1 : fl.life / fl.maxLife;
      if (ratio < minRatio) {
        minRatio = ratio;
        target = fl;
      }
    }

    target.light.position.copy(pos);
    target.light.color.copy(color);
    target.intensity = 190 * strength;
    target.light.intensity = target.intensity;
    target.maxLife = 0.75;
    target.life = 0.75;
  }

  public update(
    dt: number,
    elapsed: number,
    cameraPosition: THREE.Vector3,
    waterLights: WaterLightData[]
  ): void {
    this.skyUniforms.uTime.value = elapsed;
    this.starUniforms.uTime.value = elapsed;
    this.waterUniforms.uTime.value = elapsed;
    this.waterUniforms.uCameraPos.value.copy(cameraPosition);

    if (this.skyFlashIntensity > 0.001) {
      this.skyFlashIntensity = Math.max(0, this.skyFlashIntensity - dt * 1.45);
      this.skyUniforms.uSkyFlashColor.value.copy(this.skyFlashColor);
      this.skyUniforms.uSkyFlashIntensity.value = this.skyFlashIntensity;
    }

    for (const fl of this.flashLights) {
      if (fl.life > 0) {
        fl.life = Math.max(0, fl.life - dt);
        const k = fl.life / fl.maxLife;
        fl.light.intensity = fl.intensity * k * k;
      } else {
        fl.light.intensity = 0;
      }
    }

    const posArr = this.waterUniforms.uLightPositions.value;
    const colArr = this.waterUniforms.uLightColors.value;
    for (let i = 0; i < 16; i++) {
      if (i < waterLights.length) {
        posArr[i].copy(waterLights[i].position);
        colArr[i].copy(waterLights[i].color);
      } else {
        colArr[i].setRGB(0, 0, 0);
      }
    }

    for (let i = 0; i < this.beaconMaterials.length; i++) {
      const pulse = 0.45 + 0.55 * Math.sin(elapsed * 2.6 + i * 1.1);
      this.beaconMaterials[i].color.setRGB(1.4 * pulse, 0.35 * pulse, 0.12 * pulse);
    }

    if (this.currentTheme === 'harbor') {
      for (const boat of this.boats) {
        boat.group.position.x += boat.speed * dt;
        if (boat.group.position.x > 130) boat.group.position.x = -130;
        if (boat.group.position.x < -130) boat.group.position.x = 130;
        boat.group.position.y = 0.25 + Math.sin(elapsed * 1.7 + boat.phase) * 0.08;
        boat.group.position.z = boat.baseZ + Math.sin(elapsed * 0.4 + boat.phase) * 0.45;
      }
    } else if (this.currentTheme === 'mountains') {
      for (const l of this.lanternMeshes) {
        l.mesh.position.x = l.baseX + Math.sin(elapsed * 0.25 + l.phase) * 1.4;
        l.mesh.position.z = l.baseZ + Math.cos(elapsed * 0.2 + l.phase * 1.3) * 0.9;
        l.mesh.position.y = 0.14 + Math.sin(elapsed * 1.8 + l.phase) * 0.04;
      }
    }
  }

  private createStarfield(): THREE.Points {
    const count = 3200;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const speeds = new Float32Array(count);

    const starPalette = [
      new THREE.Color('#ffffff'),
      new THREE.Color('#cfe4ff'),
      new THREE.Color('#ffe8c2'),
      new THREE.Color('#b6d4ff'),
    ];

    for (let i = 0; i < count; i++) {
      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(0.04 + 0.96 * v);
      const r = 360 + Math.random() * 45;

      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const c = starPalette[Math.floor(Math.random() * starPalette.length)];
      const brightness = 0.55 + Math.random() * 0.65;
      colors[i * 3] = c.r * brightness;
      colors[i * 3 + 1] = c.g * brightness;
      colors[i * 3 + 2] = c.b * brightness;

      sizes[i] = 1.4 + Math.pow(Math.random(), 2.5) * 3.8;
      phases[i] = Math.random() * Math.PI * 2;
      speeds[i] = 0.9 + Math.random() * 2.4;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));

    const mat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERTEX_SHADER,
      fragmentShader: STAR_FRAGMENT_SHADER,
      uniforms: this.starUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    return new THREE.Points(geo, mat);
  }

  private createMoon(): THREE.Group {
    const group = new THREE.Group();
    const moonPos = new THREE.Vector3(-115, 102, -260);
    group.position.copy(moonPos);

    const discGeo = new THREE.CircleGeometry(7.2, 32);
    const discMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.45, 1.48, 1.6),
    });
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.lookAt(0, 14, 72);
    group.add(disc);

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 64);
    grad.addColorStop(0, 'rgba(215, 232, 255, 0.55)');
    grad.addColorStop(0.35, 'rgba(145, 180, 245, 0.2)');
    grad.addColorStop(1, 'rgba(100, 140, 220, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    const haloTex = new THREE.CanvasTexture(canvas);
    this.texturesToDispose.push(haloTex);
    const haloMat = new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.set(42, 42, 1);
    group.add(halo);

    return group;
  }

  /**
   * Tạo 3 bộ texture mặt tiền kiến trúc độ phân giải cao (512x1024):
   * 1. Cao ốc kính hiện đại (dải đèn dọc ngang tinh tế)
   * 2. Chung cư/Khách sạn sang trọng (cửa sổ ấm áp + ban công)
   * 3. Nhà phố ven sông ấm cúng (tầng trệt cửa kính sáng rực, tầng trên ấm áp)
   */
  private createArchitecturalTexture(
    style: 'glass' | 'apartment' | 'townhouse'
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;

    if (style === 'glass') {
      ctx.fillStyle = '#091124';
      ctx.fillRect(0, 0, 512, 1024);

      const cols = 12;
      const rows = 36;
      const colW = 512 / cols;
      const rowH = 1024 / rows;

      // Dải khung nhôm dọc mỏng
      ctx.fillStyle = '#111d38';
      for (let c = 0; c < cols; c++) {
        ctx.fillRect(c * colW, 0, 3, 1024);
      }

      const glassColors = ['#93c5fd', '#e0f2fe', '#fde68a', '#bae6fd', '#fed7aa'];
      for (let r = 1; r < rows - 1; r++) {
        const floorActive = Math.random() * 0.55 + 0.12;
        const rowTone = glassColors[Math.floor(Math.random() * glassColors.length)];
        // Đôi khi cả dải văn phòng sáng liền nhau
        const officeStrip = Math.random() < 0.25;
        for (let c = 0; c < cols; c++) {
          if (officeStrip ? Math.random() < 0.78 : Math.random() < floorActive) {
            ctx.fillStyle = officeStrip ? rowTone : glassColors[Math.floor(Math.random() * glassColors.length)];
            ctx.globalAlpha = 0.32 + Math.random() * 0.55;
            ctx.fillRect(c * colW + 5, r * rowH + 5, colW - 9, rowH - 9);
          }
        }
        // Chỉ ngang phân tầng
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = '#060a16';
        ctx.fillRect(0, r * rowH, 512, 3);
      }
      ctx.globalAlpha = 1;
    } else if (style === 'apartment') {
      ctx.fillStyle = '#0d1528';
      ctx.fillRect(0, 0, 512, 1024);

      const cols = 8;
      const rows = 24;
      const padX = 14;
      const cellW = (512 - padX * 2) / cols;
      const cellH = 1024 / rows;

      const warmLights = ['#ffe09e', '#ffd07b', '#fff3d1', '#ffb86c', '#bae6fd'];

      for (let r = 1; r < rows - 1; r++) {
        // Viền ban công ngang dịu
        ctx.fillStyle = '#17233d';
        ctx.fillRect(8, r * cellH + cellH - 6, 496, 5);

        const busy = 0.25 + Math.random() * 0.48;
        for (let c = 0; c < cols; c++) {
          const x = padX + c * cellW + 8;
          const y = r * cellH + 8;
          const w = cellW - 16;
          const h = cellH - 18;

          // Khung cửa tối
          ctx.fillStyle = '#060a14';
          ctx.fillRect(x - 2, y - 2, w + 4, h + 4);

          if (Math.random() < busy) {
            ctx.fillStyle = warmLights[Math.floor(Math.random() * warmLights.length)];
            ctx.globalAlpha = 0.48 + Math.random() * 0.48;
            ctx.fillRect(x, y, w, h);

            // Thanh chia ô cửa sổ chữ thập mảnh
            ctx.globalAlpha = 0.6;
            ctx.fillStyle = '#0d1528';
            ctx.fillRect(x + w / 2 - 1, y, 2, h);
          }
          ctx.globalAlpha = 1;
        }
      }
    } else {
      // Townhouse: nhà phố ven sông 3-4 tầng ấm cúng
      ctx.fillStyle = '#131b2e';
      ctx.fillRect(0, 0, 512, 1024);

      const cols = 4;
      const rows = 4;
      const cellW = 512 / cols;
      const cellH = 1024 / rows;

      for (let r = 0; r < rows; r++) {
        const isGround = r === rows - 1;
        for (let c = 0; c < cols; c++) {
          const x = c * cellW + 22;
          const y = r * cellH + (isGround ? 30 : 42);
          const w = cellW - 44;
          const h = cellH - (isGround ? 44 : 84);

          // Khung cửa
          ctx.fillStyle = '#090e1a';
          ctx.fillRect(x - 4, y - 4, w + 8, h + 8);

          const isLit = isGround ? Math.random() < 0.88 : Math.random() < 0.64;
          if (isLit) {
            const grad = ctx.createLinearGradient(x, y, x, y + h);
            if (isGround) {
              grad.addColorStop(0, '#ffe8b3');
              grad.addColorStop(1, '#ffb357');
            } else {
              grad.addColorStop(0, '#ffdf9e');
              grad.addColorStop(1, '#f59e0b');
            }
            ctx.fillStyle = grad;
            ctx.globalAlpha = isGround ? 0.85 : 0.65;
            ctx.fillRect(x, y, w, h);

            // Đố cửa sổ kiểu Pháp
            ctx.globalAlpha = 0.7;
            ctx.fillStyle = '#131b2e';
            ctx.fillRect(x + w / 2 - 2, y, 4, h);
            ctx.fillRect(x, y + h * 0.45, w, 3);
          }
          ctx.globalAlpha = 1;
        }
        // Chỉ phào ngang phân tầng
        ctx.fillStyle = '#1e2942';
        ctx.fillRect(0, r * cellH, 512, 8);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.texturesToDispose.push(tex);
    return tex;
  }

  private buildLaunchers(): void {
    const baseGeo = new THREE.CylinderGeometry(2.1, 2.5, 0.7, 16);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.6,
      metalness: 0.5,
    });
    const tubeGeo = new THREE.CylinderGeometry(0.28, 0.32, 1.3, 10);
    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.7,
      metalnessMap: null,
      roughness: 0.3,
    });
    const beaconGeo = new THREE.SphereGeometry(0.2, 8, 8);

    this.launcherPositions.forEach((pos) => {
      const barge = new THREE.Group();
      barge.position.set(pos.x, 0.15, pos.z);

      const base = new THREE.Mesh(baseGeo, baseMat);
      barge.add(base);

      for (let t = -1; t <= 1; t++) {
        const tube = new THREE.Mesh(tubeGeo, tubeMat);
        tube.position.set(t * 0.65, 0.65, 0);
        tube.rotation.z = -t * 0.08;
        barge.add(tube);
      }

      const bMat = new THREE.MeshBasicMaterial({ color: 0xff4422 });
      this.beaconMaterials.push(bMat);
      const beacon = new THREE.Mesh(beaconGeo, bMat);
      beacon.position.set(0, 0.48, 1.65);
      barge.add(beacon);

      this.launchersGroup.add(barge);
    });
  }

  private buildHarborTheme(): void {
    const glassTex = this.createArchitecturalTexture('glass');
    const warmTex = this.createArchitecturalTexture('apartment');
    const townTex = this.createArchitecturalTexture('townhouse');

    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x162240,
      emissive: 0xffffff,
      emissiveMap: glassTex,
      emissiveIntensity: 0.78,
      roughness: 0.45,
      metalness: 0.5,
    });

    const warmMat = new THREE.MeshStandardMaterial({
      color: 0x192136,
      emissive: 0xffffff,
      emissiveMap: warmTex,
      emissiveIntensity: 0.82,
      roughness: 0.68,
      metalness: 0.25,
    });

    const townMat = new THREE.MeshStandardMaterial({
      color: 0x1e2538,
      emissive: 0xffffff,
      emissiveMap: townTex,
      emissiveIntensity: 0.86,
      roughness: 0.75,
      metalness: 0.15,
    });

    const darkFrameMat = new THREE.MeshStandardMaterial({
      color: 0x0d1426,
      roughness: 0.82,
      metalness: 0.3,
    });

    const roofTileMats = [
      new THREE.MeshStandardMaterial({ color: 0x3b2322, roughness: 0.82 }),
      new THREE.MeshStandardMaterial({ color: 0x223047, roughness: 0.8 }),
      new THREE.MeshStandardMaterial({ color: 0x2d2a3d, roughness: 0.8 }),
    ];

    const neonTrimColors = [
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.05, 0.84, 0.45) }), // Vàng champagne
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.45, 0.88, 1.15) }), // Xanh băng
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.95, 1.05) }), // Trắng ngọc
    ];

    const beaconTopMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.25, 0.22) });

    // 1. Bờ kè lát đá sang trọng & hàng đèn đại lộ ven bờ (z = -92)
    const promenade = new THREE.Mesh(
      new THREE.BoxGeometry(390, 2.2, 24),
      new THREE.MeshStandardMaterial({ color: 0x0e1629, roughness: 0.88 })
    );
    promenade.position.set(0, 0.9, -102);
    this.harborGroup.add(promenade);

    // Đường viền ánh sáng ấm dọc mép bờ kè
    const curbTrim = new THREE.Mesh(
      new THREE.BoxGeometry(380, 0.18, 0.28),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 0.65, 0.36) })
    );
    curbTrim.position.set(0, 1.9, -90.1);
    this.harborGroup.add(curbTrim);

    // Cột đèn đường ven sông
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.1, 2.8, 6);
    const streetLampGeo = new THREE.SphereGeometry(0.24, 8, 8);
    const streetLampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 1.0, 0.48) });
    for (let sx = -150; sx <= 150; sx += 10) {
      const pole = new THREE.Mesh(poleGeo, darkFrameMat);
      pole.position.set(sx, 3.3, -91.2);
      this.harborGroup.add(pole);

      const bulb = new THREE.Mesh(streetLampGeo, streetLampMat);
      bulb.position.set(sx, 4.7, -91.2);
      this.harborGroup.add(bulb);
    }

    // 2. Dãy nhà phố & biệt thự mái dốc ấm cúng dọc bờ vịnh (z = -96 .. -103)
    for (let i = 0; i < 48; i++) {
      const x = -148 + i * 6.3 + (Math.random() - 0.5) * 1.1;
      const z = -96.5 - Math.random() * 5.2;
      const w = 3.8 + Math.random() * 2.1;
      const d = 3.6 + Math.random() * 1.8;
      const h = 4.2 + Math.random() * 3.8;

      const house = new THREE.Group();
      house.position.set(x, 2.0, z);

      // Thân nhà
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        Math.random() < 0.72 ? townMat : warmMat
      );
      body.position.y = h / 2;
      house.add(body);

      // Mái ngói chóp 4 cạnh hoặc mái giật cấp thanh lịch
      const roofStyle = Math.random();
      if (roofStyle < 0.75) {
        const roofH = 1.6 + Math.random() * 1.2;
        const roofRadius = Math.max(w, d) * 0.76;
        const roof = new THREE.Mesh(
          new THREE.ConeGeometry(roofRadius, roofH, 4),
          roofTileMats[i % roofTileMats.length]
        );
        roof.rotation.y = Math.PI / 4;
        roof.position.y = h + roofH / 2;
        house.add(roof);
      } else {
        // Mái bằng có lan can tầng thượng + vườn mái sáng nhẹ
        const parapet = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.45, d + 0.25), darkFrameMat);
        parapet.position.y = h + 0.22;
        house.add(parapet);
      }

      // Mái hiên tầng trệt phát sáng ấm nhẹ
      const awning = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.3, 0.22, 0.9),
        darkFrameMat
      );
      awning.position.set(0, 1.5, d / 2 + 0.35);
      house.add(awning);

      this.harborGroup.add(house);
    }

    // 3. Các cụm cao ốc đa tầng giật cấp phía sau (z = -114 .. -166)
    for (let i = 0; i < 66; i++) {
      const x = -172 + i * 5.2 + (Math.random() - 0.5) * 2.2;
      const z = -114 - Math.random() * 52;

      // Giữ khoảng thoáng nhẹ ở chính giữa để làm nền đẹp cho pháo hoa & cầu dây văng
      const centerWeight = Math.exp(-Math.pow((Math.abs(x) - 42) / 58, 2));
      const baseW = 4.6 + Math.random() * 5.2;
      const baseD = 4.6 + Math.random() * 5.0;
      const totalH = 12 + Math.random() * (22 + centerWeight * 24);

      const towerGroup = new THREE.Group();
      towerGroup.position.set(x, 0, z);

      const mainMat = Math.random() < 0.56 ? glassMat : warmMat;
      const trimMat = neonTrimColors[i % neonTrimColors.length];
      const isCylindrical = Math.random() < 0.18;

      if (isCylindrical) {
        // Tòa tháp trụ hiện đại
        const radius = baseW * 0.48;
        const body = new THREE.Mesh(
          new THREE.CylinderGeometry(radius * 0.92, radius, totalH, 16),
          mainMat
        );
        body.position.y = totalH / 2;
        towerGroup.add(body);

        const crownRing = new THREE.Mesh(
          new THREE.CylinderGeometry(radius * 0.94, radius * 0.94, 0.45, 16),
          trimMat
        );
        crownRing.position.y = totalH - 0.4;
        towerGroup.add(crownRing);

        const cap = new THREE.Mesh(
          new THREE.CylinderGeometry(radius * 0.45, radius * 0.92, 3.2, 16),
          darkFrameMat
        );
        cap.position.y = totalH + 1.6;
        towerGroup.add(cap);
      } else {
        // Khối đế rộng + thân tháp giật cấp 2 tầng
        const podiumH = Math.min(7.5, totalH * 0.25);
        const podium = new THREE.Mesh(
          new THREE.BoxGeometry(baseW * 1.24, podiumH, baseD * 1.24),
          warmMat
        );
        podium.position.y = podiumH / 2;
        towerGroup.add(podium);

        const midH = totalH * 0.52;
        const mid = new THREE.Mesh(new THREE.BoxGeometry(baseW, midH, baseD), mainMat);
        mid.position.y = podiumH + midH / 2;
        towerGroup.add(mid);

        const upperH = totalH - podiumH - midH;
        const upperW = baseW * 0.74;
        const upperD = baseD * 0.74;
        const upper = new THREE.Mesh(new THREE.BoxGeometry(upperW, upperH, upperD), mainMat);
        upper.position.y = podiumH + midH + upperH / 2;
        towerGroup.add(upper);

        // Viền sáng kiến trúc trên đỉnh mái
        const roofTrim = new THREE.Mesh(
          new THREE.BoxGeometry(upperW + 0.22, 0.38, upperD + 0.22),
          trimMat
        );
        roofTrim.position.y = totalH - 0.22;
        towerGroup.add(roofTrim);

        // Chóp vát hoặc kim tháp
        if (totalH > 26) {
          const spire = new THREE.Mesh(
            new THREE.CylinderGeometry(0.08, 0.26, 6.2, 6),
            darkFrameMat
          );
          spire.position.y = totalH + 3.1;
          towerGroup.add(spire);

          const lightDot = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), beaconTopMat);
          lightDot.position.y = totalH + 6.3;
          towerGroup.add(lightDot);
        }
      }

      this.harborGroup.add(towerGroup);
    }

    // 4. Hai Tòa Tháp Biểu Tượng (Landmarks) cân đối ở hai cánh vịnh
    this.buildLandmarkTower(-58, -124, glassMat, neonTrimColors[0], darkFrameMat, beaconTopMat);
    this.buildLandmarkTower(60, -126, glassMat, neonTrimColors[1], darkFrameMat, beaconTopMat);

    // 5. Cây cầu dây văng vắt ngang mặt vịnh (z = -74)
    const bridgeGroup = new THREE.Group();
    bridgeGroup.position.set(0, 0, -74);

    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x162038,
      roughness: 0.65,
      metalness: 0.35,
    });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(280, 1.3, 4.2), deckMat);
    deck.position.set(0, 6.2, 0);
    bridgeGroup.add(deck);

    const pylonX = [-38, 38];
    const cableMat = new THREE.LineBasicMaterial({
      color: 0x93c5fd,
      transparent: true,
      opacity: 0.38,
    });

    for (const px of pylonX) {
      const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(1.4, 28, 1.6), deckMat);
      leftLeg.position.set(px, 14, -2.1);
      leftLeg.rotation.x = 0.06;
      bridgeGroup.add(leftLeg);

      const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(1.4, 28, 1.6), deckMat);
      rightLeg.position.set(px, 14, 2.1);
      rightLeg.rotation.x = -0.06;
      bridgeGroup.add(rightLeg);

      const topCross = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 3.0), deckMat);
      topCross.position.set(px, 26.5, 0);
      bridgeGroup.add(topCross);

      const topBeacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.3, 8, 8),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 1.4, 1.9) })
      );
      topBeacon.position.set(px, 28.4, 0);
      bridgeGroup.add(topBeacon);

      for (let c = 1; c <= 7; c++) {
        const span = c * 5.2;
        const cablePtsL = [new THREE.Vector3(px, 26.2, 0), new THREE.Vector3(px - span, 6.7, 0)];
        const cablePtsR = [new THREE.Vector3(px, 26.2, 0), new THREE.Vector3(px + span, 6.7, 0)];
        bridgeGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(cablePtsL), cableMat));
        bridgeGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(cablePtsR), cableMat));
      }
    }

    const lampGeo = new THREE.SphereGeometry(0.22, 6, 6);
    const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.0, 0.45) });
    for (let lx = -120; lx <= 120; lx += 8) {
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.position.set(lx, 7.6, 2.1);
      bridgeGroup.add(lamp);
    }

    this.harborGroup.add(bridgeGroup);

    // 6. Hai chiếc du thuyền đêm lững lờ trên mặt vịnh
    this.createNightBoat(-45, -56, 2.1, 0);
    this.createNightBoat(52, -62, -1.7, 2.2);
  }

  private buildLandmarkTower(
    x: number,
    z: number,
    mat: THREE.MeshStandardMaterial,
    trimMat: THREE.MeshBasicMaterial,
    frameMat: THREE.MeshStandardMaterial,
    beaconMat: THREE.MeshBasicMaterial
  ): void {
    const landmark = new THREE.Group();
    landmark.position.set(x, 0, z);

    const tiers = [
      { w: 9.2, h: 16, y: 8 },
      { w: 7.2, h: 16, y: 24 },
      { w: 5.2, h: 14, y: 39 },
      { w: 3.4, h: 10, y: 51 },
    ];

    for (const tier of tiers) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(tier.w, tier.h, tier.w), mat);
      mesh.position.y = tier.y;
      landmark.add(mesh);

      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(tier.w + 0.25, 0.38, tier.w + 0.25),
        trimMat
      );
      trim.position.y = tier.y + tier.h / 2 - 0.2;
      landmark.add(trim);
    }

    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.45, 11, 8), frameMat);
    spire.position.y = 61.5;
    landmark.add(spire);

    const topDot = new THREE.Mesh(new THREE.SphereGeometry(0.34, 8, 8), beaconMat);
    topDot.position.y = 67.2;
    landmark.add(topDot);

    this.harborGroup.add(landmark);
  }

  private createNightBoat(startX: number, z: number, speed: number, phase: number): void {
    const boat = new THREE.Group();
    boat.position.set(startX, 0.25, z);

    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(6.8, 0.9, 2.0),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 })
    );
    boat.add(hull);

    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(3.8, 0.85, 1.4),
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: 0xffc978,
        emissiveIntensity: 0.65,
      })
    );
    cabin.position.set(0, 0.8, 0);
    boat.add(cabin);

    const navLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 6, 6),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 0.95, 0.4) })
    );
    navLight.position.set(speed > 0 ? 3.2 : -3.2, 0.65, 0);
    boat.add(navLight);

    this.harborGroup.add(boat);
    this.boats.push({ group: boat, baseZ: z, speed, phase });
  }

  private buildMountainsTheme(): void {
    const mountainGeo = new THREE.PlaneGeometry(460, 140, 110, 32);
    mountainGeo.rotateX(-Math.PI / 2);

    const posAttr = mountainGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);

      const depthFactor = Math.max(0, (70 - z) / 140);
      const sideValley = 0.55 + 0.45 * Math.abs(Math.sin(x * 0.022));
      const ridge1 = Math.abs(Math.sin(x * 0.032 + z * 0.015)) * 28;
      const ridge2 = Math.abs(Math.cos(x * 0.075 - z * 0.04)) * 11;
      const ridge3 = Math.sin(x * 0.14 + z * 0.11) * 3.5;

      let y = (ridge1 + ridge2 + ridge3) * depthFactor * sideValley - 1.5;
      if (z > 52) y = -2.0;
      posAttr.setY(i, Math.max(-2.0, y));
    }
    mountainGeo.computeVertexNormals();

    const mountainMat = new THREE.MeshStandardMaterial({
      color: 0x0c192c,
      roughness: 0.94,
      metalness: 0.06,
      flatShading: true,
    });

    const mountainMesh = new THREE.Mesh(mountainGeo, mountainMat);
    mountainMesh.position.set(0, 0, -145);
    this.mountainsGroup.add(mountainMesh);

    const ridgeMat = new THREE.MeshStandardMaterial({
      color: 0x081220,
      roughness: 0.95,
      flatShading: true,
    });
    const sideOffsets = [
      { x: -145, z: -70, sy: 1.1 },
      { x: 145, z: -75, sy: 1.0 },
    ];
    for (const s of sideOffsets) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(62, 34 * s.sy, 7), ridgeMat);
      cone.position.set(s.x, 12, s.z);
      this.mountainsGroup.add(cone);
    }

    const lanternBodyGeo = new THREE.CylinderGeometry(0.32, 0.24, 0.34, 6);
    const lanternMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.9, 1.05, 0.35),
    });

    for (let i = 0; i < 18; i++) {
      const mesh = new THREE.Mesh(lanternBodyGeo, lanternMat);
      const baseX = (Math.random() - 0.5) * 86;
      const baseZ = -18 + Math.random() * 52;
      mesh.position.set(baseX, 0.14, baseZ);
      this.mountainsGroup.add(mesh);
      this.lanternMeshes.push({
        mesh,
        baseX,
        baseZ,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  private buildCosmosTheme(): void {
    const ringGeo = new THREE.RingGeometry(46, 46.45, 96);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.55, 0.85, 1.5),
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, 0.08, -34);
    this.cosmosGroup.add(ring);

    const innerRingGeo = new THREE.RingGeometry(24, 24.25, 72);
    innerRingGeo.rotateX(-Math.PI / 2);
    const innerRing = new THREE.Mesh(innerRingGeo, ringMat);
    innerRing.position.set(0, 0.08, -34);
    this.cosmosGroup.add(innerRing);
  }

  public dispose(): void {
    for (const tex of this.texturesToDispose) {
      tex.dispose();
    }
    this.texturesToDispose = [];
  }
}
