import * as THREE from 'three';
import { CONFIG, curveOffsetAt, curveHeadingAt } from './config.js';
import {
  createRoadTexture,
  createGrassTexture,
  createAssetCache,
  createCarModel,
  createFacilityComplex,
  createAdvanceSign,
  createBackgroundBuilding,
  createRoadsideProp,
} from './models.js';

/**
 * Three.js 3Dシーン（単一連続リボン道路 + 共通カーブ関数 + 3D施設・背景建物）
 *
 * 道路・他車・施設建物・予告看板・背景建物・路側物がすべて curveOffsetAt(worldZ) に従い、
 * 道路を1枚の BufferGeometry リボンに統合したことで継ぎ目のチラつきやカクつきを解消している。
 */
export class ThreeDriveScene {
  constructor(container, config = CONFIG) {
    this.container = container;
    this.config = config;

    const width = Math.max(320, container.clientWidth || 360);
    const height = Math.max(320, container.clientHeight || 420);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, config.maxPixelRatio));
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9ec8e8);
    this.scene.fog = new THREE.Fog(0x9ec8e8, 85, 390);

    this.camera = new THREE.PerspectiveCamera(config.cameraFov, width / height, 0.2, 800);
    this.camera.position.set(0, config.cameraHeight, config.cameraBack);

    // ライティング
    const hemi = new THREE.HemisphereLight(0xf6fbff, 0x4c6b48, 1.05);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff9ee, 1.75);
    sun.position.set(40, 75, 30);
    this.scene.add(sun);

    this.assets = createAssetCache();

    this._buildEnvironment();
    this._buildRoadRibbon();
    this._buildRoadsidePool();
    this._buildBackgroundBuildings();
    this._buildFacilities();
    this._buildTrafficPool();

    this.playerCar = createCarModel('player', 0xef476f, true, this.assets, config.carWidth);
    this.scene.add(this.playerCar);

    this.reset();
  }

  reset() {
    this.distance = 0;
    this.speed = this.config.scrollSpeed * 0.4; // 発進直後から自然なテンポで加速
    this.playerLane = 0;
    this._playerX = 0;
    this._prevPlayerX = 0;
    this.steerDir = 0;
    this.shake = 0;
    this.nextTrafficIn = 1.1;

    for (const slot of this.trafficPool) {
      slot.active = false;
      slot.hit = false;
      slot.mesh.visible = false;
    }

    // 開始直後の画面が寂しくならないよう遠方に2台先行車を配置
    this._spawnTrafficAt(155, -1);
    this._spawnTrafficAt(265, 1);
  }

  resize(width, height) {
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  steerBy(dir) {
    this.playerLane = Math.max(-1, Math.min(1, Math.round(this.playerLane) + dir));
  }

  _buildEnvironment() {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.grassTexture = createGrassTexture(maxAniso);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(900, 900),
      new THREE.MeshLambertMaterial({ map: this.grassTexture })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.06, -240);
    this.scene.add(ground);

    // 遠景の山並み（霧になじむシルエット）
    const mountainMat = new THREE.MeshLambertMaterial({ color: 0x678aa6 });
    const peaks = [
      [-140, -350, 75],
      [-55, -370, 58],
      [45, -365, 82],
      [145, -340, 64],
      [-220, -310, 55],
      [230, -320, 60],
    ];
    for (const [mx, mz, ms] of peaks) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(ms, ms * 0.85, 6), mountainMat);
      m.position.set(mx, ms * 0.36, mz);
      this.scene.add(m);
    }

    // 遠景の雲
    const cloudMat = new THREE.MeshBasicMaterial({ color: 0xf7fbff, transparent: true, opacity: 0.82 });
    for (const [cx, cy, cz, sx] of [
      [-85, 58, -280, 26],
      [30, 68, -320, 34],
      [115, 52, -260, 22],
      [-15, 62, -240, 18],
    ]) {
      const cloud = new THREE.Mesh(new THREE.BoxGeometry(sx, 6, 12), cloudMat);
      cloud.position.set(cx, cy, cz);
      this.scene.add(cloud);
    }
  }

  /**
   * 連続1枚リボン BufferGeometry の道路（420メッシュ → 1メッシュに統合）
   */
  _buildRoadRibbon() {
    const c = this.config;
    const slices = c.roadRibbonSlices;
    const vertCount = (slices + 1) * 2;
    const ribbonHalfW = (c.laneWidth * 3) / 2 + c.roadShoulderWidth;

    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices = [];

    this._ribbonRelZ = new Float32Array(slices + 1);
    const span = c.roadFarZ - c.roadNearZ;

    for (let i = 0; i <= slices; i++) {
      const t = i / slices;
      // 手前ほど分割を細かくし、手前カーブを滑らかに描く
      const rel = c.roadNearZ + span * Math.pow(t, 1.35);
      this._ribbonRelZ[i] = rel;

      const v = rel / c.roadTileLength;
      const baseV = i * 2;
      uvs[baseV * 2] = 0;
      uvs[baseV * 2 + 1] = v;
      uvs[(baseV + 1) * 2] = 1;
      uvs[(baseV + 1) * 2 + 1] = v;

      // X初期値も設定し、法線は真上 (0, 1, 0) を明示する
      positions[baseV * 3] = -ribbonHalfW;
      positions[baseV * 3 + 1] = 0;
      positions[baseV * 3 + 2] = -rel;
      positions[(baseV + 1) * 3] = ribbonHalfW;
      positions[(baseV + 1) * 3 + 1] = 0;
      positions[(baseV + 1) * 3 + 2] = -rel;

      normals[baseV * 3 + 1] = 1;
      normals[(baseV + 1) * 3 + 1] = 1;

      if (i < slices) {
        const a = i * 2;
        const b = a + 1;
        const cIdx = a + 2;
        const dIdx = a + 3;
        indices.push(a, b, cIdx, b, dIdx, cIdx);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.roadTexture = createRoadTexture(c, maxAniso);

    const mat = new THREE.MeshLambertMaterial({ map: this.roadTexture });
    this.roadMesh = new THREE.Mesh(geo, mat);
    this.roadMesh.frustumCulled = false;
    this.scene.add(this.roadMesh);
  }

  _buildRoadsidePool() {
    const c = this.config;
    this.roadside = [];
    for (let i = 0; i < c.roadsideCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const kind = i % 4 === 2 ? 'pole' : i % 2 === 0 ? 'pine' : 'broad';
      const mesh = createRoadsideProp(kind, this.assets);
      if (side === -1 && kind === 'pole') {
        mesh.rotation.y = Math.PI; // 左側街灯のアームを道路内側へ
      }
      this.scene.add(mesh);
      this.roadside.push({
        mesh,
        side,
        worldZ: i * c.roadsideSpacing,
        cycle: c.roadsideCount * c.roadsideSpacing,
      });
    }
  }

  _buildBackgroundBuildings() {
    const c = this.config;
    this.bgBuildings = [];
    for (let i = 0; i < c.bgBuildingCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const variant = (i * 3 + (side > 0 ? 1 : 0)) % 5;
      const mesh = createBackgroundBuilding(variant, this.assets);
      const depthOffset = 11.5 + ((i * 7) % 10);
      this.scene.add(mesh);
      this.bgBuildings.push({
        mesh,
        side,
        depthOffset,
        worldZ: i * c.bgBuildingSpacing + 14,
        cycle: c.bgBuildingCount * c.bgBuildingSpacing,
      });
    }
  }

  _buildFacilities() {
    this.facilityNodes = new Map();
    for (const fac of this.config.facilities) {
      const complex = createFacilityComplex(fac);
      complex.visible = false;
      this.scene.add(complex);

      const advanceSign = createAdvanceSign(fac);
      advanceSign.visible = false;
      this.scene.add(advanceSign);

      this.facilityNodes.set(fac.type, { complex, advanceSign });
    }
  }

  _buildTrafficPool() {
    const kinds = ['sedan', 'suv', 'van'];
    const colors = this.config.trafficColors;
    this.trafficPool = [];
    for (let i = 0; i < 14; i++) {
      const kind = kinds[i % kinds.length];
      const color = colors[i % colors.length];
      const mesh = createCarModel(kind, color, false, this.assets, this.config.carWidth);
      mesh.visible = false;
      this.scene.add(mesh);
      this.trafficPool.push({
        mesh,
        active: false,
        lane: 0,
        worldZ: 0,
        hit: false,
      });
    }
  }

  _spawnTrafficAt(worldZ, forcedLane = null) {
    const slot = this.trafficPool.find((s) => !s.active);
    if (!slot) return;
    const lane =
      forcedLane !== null
        ? forcedLane
        : [-1, 0, 1][Math.floor(Math.random() * 3)];

    // 他車同士が近接しすぎて3車線封鎖にならないようチェック
    for (const other of this.trafficPool) {
      if (!other.active) continue;
      if (Math.abs(other.worldZ - worldZ) < 16 && other.lane === lane) {
        return;
      }
    }

    slot.active = true;
    slot.lane = lane;
    slot.worldZ = worldZ;
    slot.hit = false;
    slot.mesh.visible = true;
  }

  /**
   * 車両の前進量だけ先に計算して返す（Gameロジックの worldZ と完全一致させる）
   */
  stepMotion(dt, driving) {
    const c = this.config;
    const targetSpeed = driving ? c.scrollSpeed : 0;
    const accelRate = driving ? 34 : 95;
    const diff = targetSpeed - this.speed;
    this.speed += Math.sign(diff) * Math.min(Math.abs(diff), accelRate * dt);
    const dz = this.speed > 0.05 ? this.speed * dt : 0;
    this.distance += dz;
    return dz;
  }

  /**
   * シーン更新＆描画。衝突発生時 true を返す。
   */
  renderFrame(dt, game) {
    const c = this.config;
    const d = this.distance;
    const driving = game.state === 'driving';
    const ribbonHalfW = (c.laneWidth * 3) / 2 + c.roadShoulderWidth;
    const roadHalf = (c.laneWidth * 3) / 2 + c.roadShoulderWidth;

    // 1. 連続リボン道路の X 座標更新 & テクスチャスクロール
    const posAttr = this.roadMesh.geometry.attributes.position;
    const arr = posAttr.array;
    const rels = this._ribbonRelZ;
    for (let i = 0; i < rels.length; i++) {
      const cx = curveOffsetAt(d + rels[i], c);
      const base = i * 6;
      arr[base] = cx - ribbonHalfW;
      arr[base + 3] = cx + ribbonHalfW;
    }
    posAttr.needsUpdate = true;

    this.roadTexture.offset.y = (d / c.roadTileLength) % 1;
    this.grassTexture.offset.y = (d / 56.25) % 1;

    // 2. 施設建物（実距離ベースで右路肩へ配置）と予告看板
    const visibleFacs = game.visibleFacilities;
    for (const node of this.facilityNodes.values()) {
      node.complex.visible = false;
      node.advanceSign.visible = false;
    }
    for (const fac of visibleFacs) {
      const node = this.facilityNodes.get(fac.type);
      if (!node) continue;

      const rel = fac.worldZ - d;
      if (rel > c.facilityCullDist && rel < 420) {
        node.complex.position.set(
          curveOffsetAt(fac.worldZ, c) + roadHalf,
          0,
          -rel
        );
        node.complex.rotation.y = curveHeadingAt(fac.worldZ, c);
        node.complex.visible = true;
      }

      const signWorldZ = fac.worldZ - c.facilityAdvanceSignOffset;
      const signRel = signWorldZ - d;
      if (signRel > -12 && signRel < 400) {
        node.advanceSign.position.set(
          curveOffsetAt(signWorldZ, c) + roadHalf,
          0,
          -signRel
        );
        node.advanceSign.rotation.y = curveHeadingAt(signWorldZ, c);
        node.advanceSign.visible = true;
      }
    }

    // 3. 路側物（木・街灯）— 施設周りは右側だけ非表示にして建物干渉を防ぐ
    for (const item of this.roadside) {
      let rel = (item.worldZ - d) % item.cycle;
      if (rel < -24) rel += item.cycle;
      const wz = d + rel;
      let clear = rel > -12 && rel < 400;
      if (clear && item.side === 1) {
        for (const fac of visibleFacs) {
          if (Math.abs(wz - fac.worldZ) < c.roadsideFacilityClearance) {
            clear = false;
            break;
          }
        }
      }
      item.mesh.visible = clear;
      if (clear) {
        item.mesh.position.set(
          curveOffsetAt(wz, c) + item.side * (roadHalf + 2.2),
          0,
          -rel
        );
        item.mesh.rotation.y =
          curveHeadingAt(wz, c) + (item.side === -1 ? Math.PI : 0);
      }
    }

    // 4. 背景建物（施設と混同しない一般の街並み・家・ビル・倉庫）
    for (const b of this.bgBuildings) {
      let rel = (b.worldZ - d) % b.cycle;
      if (rel < -30) rel += b.cycle;
      const wz = d + rel;
      let clear = rel > -22 && rel < 410;
      if (clear && b.side === 1) {
        for (const fac of visibleFacs) {
          if (Math.abs(wz - fac.worldZ) < c.bgFacilityClearance) {
            clear = false;
            break;
          }
        }
      }
      b.mesh.visible = clear;
      if (clear) {
        b.mesh.position.set(
          curveOffsetAt(wz, c) + b.side * (roadHalf + b.depthOffset),
          0,
          -rel
        );
        b.mesh.rotation.y =
          curveHeadingAt(wz, c) + (b.side === -1 ? Math.PI : 0);
      }
    }

    // 5. 自車移動・ロール・ブレーキライト
    if (this.steerDir !== 0 && driving) {
      this.playerLane = Math.max(
        -c.laneClamp,
        Math.min(c.laneClamp, this.playerLane + this.steerDir * c.steerSpeed * dt)
      );
    }
    const targetLaneX = game.state === 'stopped' ? 2.3 : this.playerLane;
    this._prevPlayerX = this._playerX;
    this._playerX += (targetLaneX - this._playerX) * Math.min(1, dt * 8);
    const lateralVel = (this._playerX - this._prevPlayerX) / Math.max(0.001, dt);

    const playerWorldZ = d + c.playerCarZ;
    const px = curveOffsetAt(playerWorldZ, c) + this._playerX * c.laneWidth;
    const bounce =
      driving && this.speed > 1 ? Math.sin(performance.now() * 0.012) * 0.025 : 0;
    this.playerCar.position.set(px, bounce, -c.playerCarZ);
    this.playerCar.rotation.y =
      curveHeadingAt(playerWorldZ, c) - lateralVel * 0.045;
    this.playerCar.rotation.z = -lateralVel * 0.025;

    if (this.playerCar.userData.brakeMat) {
      this.playerCar.userData.brakeMat.emissiveIntensity =
        game.state === 'stopped' ? 2.1 : 0.85;
    }
    if (this.playerCar.userData.marker) {
      this.playerCar.userData.marker.position.y =
        1.85 + Math.sin(performance.now() * 0.006) * 0.07;
    }

    // 6. 他車の出現・移動・衝突判定
    if (driving && this.speed > 8) {
      this.nextTrafficIn -= dt;
      if (this.nextTrafficIn <= 0) {
        this._spawnTrafficAt(d + c.trafficSpawnDist);
        this.nextTrafficIn =
          c.trafficIntervalMin +
          Math.random() * (c.trafficIntervalMax - c.trafficIntervalMin);
      }
    }

    let collided = false;
    for (const car of this.trafficPool) {
      if (!car.active) continue;
      // プレイヤーが停車中でも他車は通常走行で追い抜いていく
      car.worldZ += c.trafficSpeed * dt;
      const rel = car.worldZ - d;
      if (rel < -18) {
        car.active = false;
        car.mesh.visible = false;
        continue;
      }

      car.mesh.visible = rel > -14 && rel < 405;
      if (car.mesh.visible) {
        car.mesh.position.set(
          curveOffsetAt(car.worldZ, c) + car.lane * c.laneWidth,
          0,
          -rel
        );
        car.mesh.rotation.y = curveHeadingAt(car.worldZ, c);
      }

      if (
        driving &&
        !car.hit &&
        Math.abs(rel - c.playerCarZ) < c.collisionZRange &&
        Math.abs(car.lane - this._playerX) < c.collisionLaneRange
      ) {
        car.hit = true;
        collided = true;
        this.shake = 0.35;
      }
    }

    // 7. カメラ追従（カーブ追従＋自車レーン軽追従＋接触シェイク）
    let shakeX = 0;
    let shakeY = 0;
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const amp = 0.36 * (this.shake / 0.35);
      shakeX = (Math.random() - 0.5) * amp;
      shakeY = (Math.random() - 0.5) * amp;
    }

    this.camera.position.set(
      curveOffsetAt(d, c) * 0.92 + this._playerX * c.laneWidth * 0.45 + shakeX,
      c.cameraHeight + shakeY,
      c.cameraBack
    );
    this.camera.lookAt(
      curveOffsetAt(d + 32, c) + this._playerX * c.laneWidth * 0.28,
      1.15,
      -32
    );

    this.renderer.render(this.scene, this.camera);
    return collided;
  }
}
