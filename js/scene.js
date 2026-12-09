import * as THREE from 'three';
import { CONFIG, curveOffsetAt, curveSlopeAt, curveHeadingAt } from './config.js';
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
 * Three.js 3Dシーン（単一連続リボン道路 + 厳密車線中央追従 + 物理追突 + 建物前停車）
 *
 * 1. roadCenterAtRel(rel) で描画済みリボン頂点の実中心を線形補間し、自車・他車を車線中央へ厳密配置。
 * 2. 他車とは車体サイズ分の車間を保ち、追突時は他車速度まで減速して背後に追随（車線変更で追い抜き可）。
 * 3. 施設停車時は建物の前（右路肩駐車マス）まで進入→停車休憩→合流レーンから本線復帰する。
 */
export class ThreeDriveScene {
  constructor(container, config = CONFIG) {
    this.container = container;
    this.config = config;

    const width = Math.max(320, container.clientWidth || 360);
    const height = Math.max(240, container.clientHeight || 420);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, config.maxPixelRatio)
    );
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9ec8e8);
    this.scene.fog = new THREE.Fog(0x9ec8e8, 85, 390);

    this.camera = new THREE.PerspectiveCamera(
      config.cameraFov,
      width / height,
      0.2,
      800
    );
    this.camera.position.set(0, config.cameraHeight, config.cameraBack);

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

    this.playerCar = createCarModel(
      'player',
      0xef476f,
      true,
      this.assets,
      config.carWidth
    );
    this.scene.add(this.playerCar);

    this.reset();
  }

  reset() {
    this.distance = 0;
    this.speed = this.config.scrollSpeed * 0.4;
    this.playerLane = 0; // -1 | 0 | 1 の離散車線
    this._playerX = 0;
    this._prevPlayerX = 0;
    this.steerDir = 0;
    this._steerHoldTimer = 0;
    this.shake = 0;
    this._impactPitch = 0;
    this._impactRoll = 0;
    this._pendingCollision = null;
    this.blockedByTraffic = false;
    this.nextTrafficIn = 1.1;

    for (const slot of this.trafficPool) {
      slot.active = false;
      slot.hit = false;
      slot.mesh.visible = false;
    }

    // 初期配置（他車が左右レーンに1台ずつ遠方から現れる）
    this._spawnTrafficAt(155, -1);
    this._spawnTrafficAt(265, 1);
  }

  resize(width, height) {
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(Math.floor(width), Math.floor(height), false);
  }

  /**
   * 離散3車線 (-1, 0, +1) への車線変更。横にいる他車とは重ならず弾かれる。
   */
  steerBy(dir, gameState = 'driving') {
    if (!dir || gameState !== 'driving') return false;
    const nextLane = Math.max(-1, Math.min(1, this.playerLane + Math.sign(dir)));
    if (nextLane === this.playerLane) return false;

    const c = this.config;
    const playerWorldZ = this.distance + c.playerCarZ;

    // 隣接車線の真横に他車がいる場合は横接触として車線変更をブロックする
    for (const car of this.trafficPool) {
      if (!car.active) continue;
      if (car.lane !== nextLane) continue;
      const dz = car.worldZ - playerWorldZ;
      if (dz > -c.sideCollisionBackRange && dz < c.minCarGap - 0.15) {
        this._impactRoll = Math.sign(dir) * 0.13;
        this.shake = c.impactShakeDuration;
        this.speed = Math.max(c.trafficSpeed * 0.72, this.speed * 0.78);
        if (!car.hit) {
          car.hit = true;
          this._pendingCollision = 'sideswipe';
        }
        return false;
      }
    }

    this.playerLane = nextLane;
    return true;
  }

  setHoldSteer(dir, gameState = 'driving') {
    if (dir === this.steerDir) return;
    this.steerDir = dir;
    if (dir !== 0) {
      this.steerBy(dir, gameState);
      this._steerHoldTimer = this.config.laneStepRepeatSec;
    } else {
      this._steerHoldTimer = 0;
    }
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
      const m = new THREE.Mesh(
        new THREE.ConeGeometry(ms, ms * 0.85, 6),
        mountainMat
      );
      m.position.set(mx, ms * 0.36, mz);
      this.scene.add(m);
    }

    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0xf7fbff,
      transparent: true,
      opacity: 0.82,
    });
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
    this._ribbonCenterX = new Float32Array(slices + 1);
    const span = c.roadFarZ - c.roadNearZ;

    for (let i = 0; i <= slices; i++) {
      const t = i / slices;
      const rel = c.roadNearZ + span * Math.pow(t, 1.35);
      this._ribbonRelZ[i] = rel;

      const v = rel / c.roadTileLength;
      const baseV = i * 2;
      uvs[baseV * 2] = 0;
      uvs[baseV * 2 + 1] = v;
      uvs[(baseV + 1) * 2] = 1;
      uvs[(baseV + 1) * 2 + 1] = v;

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

  /**
   * 描画済み道路リボンの頂点列から、前方距離 rel における道路中心 X を線形補間で求める。
   * 道路メッシュと自車・他車の車線位置をサブミリ単位で一致させる。
   */
  roadCenterAtRel(rel) {
    const rels = this._ribbonRelZ;
    const centers = this._ribbonCenterX;
    const lastIdx = rels.length - 1;
    if (rel <= rels[0] || rel >= rels[lastIdx]) {
      return curveOffsetAt(this.distance + rel, this.config);
    }

    let lo = 0;
    let hi = lastIdx;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (rels[mid] <= rel) lo = mid;
      else hi = mid;
    }
    const span = rels[hi] - rels[lo];
    const t = span > 1e-6 ? (rel - rels[lo]) / span : 0;
    return centers[lo] + (centers[hi] - centers[lo]) * t;
  }

  _buildRoadsidePool() {
    const c = this.config;
    this.roadside = [];
    for (let i = 0; i < c.roadsideCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const kind = i % 4 === 2 ? 'pole' : i % 2 === 0 ? 'pine' : 'broad';
      const mesh = createRoadsideProp(kind, this.assets);
      if (side === -1 && kind === 'pole') {
        mesh.rotation.y = Math.PI;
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
      const mesh = createCarModel(
        kind,
        color,
        false,
        this.assets,
        this.config.carWidth
      );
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

    for (const other of this.trafficPool) {
      if (!other.active) continue;
      if (Math.abs(other.worldZ - worldZ) < 18 && other.lane === lane) {
        return;
      }
    }

    slot.active = true;
    slot.lane = lane;
    slot.worldZ = worldZ;
    slot.hit = false;
    slot.mesh.visible = true;
  }

  _facilityParkLaneX(facility) {
    const c = this.config;
    const roadHalf = (c.laneWidth * 3) / 2 + c.roadShoulderWidth;
    const parkOffset = facility?.parkOffsetX ?? 4.8;
    return (roadHalf + parkOffset) / c.laneWidth;
  }

  /**
   * 物理・移動・衝突を1ステップ進める。Gameロジックの worldZ と同期させるため deltaWorldZ を返す。
   */
  stepMotion(dt, game) {
    const c = this.config;
    const driving = game.state === 'driving';
    let impactKind = this._pendingCollision;
    this._pendingCollision = null;

    // 1. 長押し時の離散車線変更リピート
    if (driving && this.steerDir !== 0) {
      this._steerHoldTimer -= dt;
      if (this._steerHoldTimer <= 0) {
        this.steerBy(this.steerDir, game.state);
        this._steerHoldTimer = c.laneStepRepeatSec;
      }
    }

    // 2. 他車の出現・前進（停車中も通常走行）
    if (driving && this.speed > 8) {
      this.nextTrafficIn -= dt;
      if (this.nextTrafficIn <= 0) {
        this._spawnTrafficAt(this.distance + c.trafficSpawnDist);
        this.nextTrafficIn =
          c.trafficIntervalMin +
          Math.random() * (c.trafficIntervalMax - c.trafficIntervalMin);
      }
    }

    for (const car of this.trafficPool) {
      if (!car.active) continue;
      car.worldZ += c.trafficSpeed * dt;
      const rel = car.worldZ - this.distance;
      if (rel < -22) {
        car.active = false;
        car.mesh.visible = false;
      }
    }

    // 3. 自車の前進と物理追突／3フェーズ施設停車
    let dz = 0;
    this.blockedByTraffic = false;

    if (driving) {
      const accelRate = 34;
      this.speed = Math.min(c.scrollSpeed, this.speed + accelRate * dt);
      let proposedDz = Math.max(0, this.speed * dt);
      const currentPlayerZ = this.distance + c.playerCarZ;

      // 同じ車線の前方にいる一番近い他車を探す（すり抜け防止）
      let nearestAhead = null;
      let nearestGap = Infinity;
      for (const car of this.trafficPool) {
        if (!car.active) continue;
        if (Math.abs(car.lane - this._playerX) >= c.collisionLaneRange) continue;
        const gap = car.worldZ - currentPlayerZ;
        if (gap > 0.2 && gap < nearestGap) {
          nearestGap = gap;
          nearestAhead = car;
        }
      }

      if (nearestAhead) {
        const nextGap = nearestGap - proposedDz;
        if (nextGap <= c.minCarGap) {
          // 車体を重ねず最小車間距離で止める
          proposedDz = Math.max(0, nearestGap - c.minCarGap);
          this.blockedByTraffic = true;
          if (!nearestAhead.hit) {
            nearestAhead.hit = true;
            this.speed = c.trafficSpeed * 0.82;
            this.shake = c.impactShakeDuration;
            this._impactPitch = 0.085;
            impactKind = 'rear';
          } else {
            this.speed = Math.min(this.speed, c.trafficSpeed);
          }
        }
      }

      dz = proposedDz;
      this.distance += dz;
    } else if (game.state === 'stopped') {
      const parkLaneX = this._facilityParkLaneX(game.stoppedFacility);

      if (game.stopPhase === 'entering') {
        const targetWorldZ =
          game.stopTargetWorldZ ?? this.distance + c.playerCarZ;
        const currentPlayerZ = this.distance + c.playerCarZ;
        const remZ = Math.max(0, targetWorldZ - currentPlayerZ);
        // 建物前までの残距離に合わせて滑らかに減速しつつ前進
        const desiredSpeed = Math.min(c.scrollSpeed, Math.max(7.5, remZ * 1.45));
        this.speed += Math.sign(desiredSpeed - this.speed) * Math.min(Math.abs(desiredSpeed - this.speed), 55 * dt);
        dz = Math.min(remZ, Math.max(0, this.speed * dt));
        this.distance += dz;

        if (remZ < 0.9 && Math.abs(this._playerX - parkLaneX) < 0.22) {
          this.speed = 0;
          game.completeFacilityEntry();
        }
      } else if (game.stopPhase === 'parked') {
        this.speed = 0;
        dz = 0;
      } else if (game.stopPhase === 'exiting') {
        const targetSpeed = c.scrollSpeed * 0.85;
        this.speed = Math.min(targetSpeed, this.speed + 28 * dt);
        dz = this.speed * dt;
        this.distance += dz;
      }
    } else {
      // gameover: 急減速して停止
      this.speed = Math.max(0, this.speed - 75 * dt);
      dz = this.speed * dt;
      this.distance += dz;
    }

    // 4. 自車の横移動補間（車線中央 or 施設建物前）
    let targetLaneX = this.playerLane;
    let latRate = 10.5;
    if (game.state === 'stopped') {
      if (game.stopPhase === 'entering' || game.stopPhase === 'parked') {
        targetLaneX = this._facilityParkLaneX(game.stoppedFacility);
        latRate = 5.6;
      } else if (game.stopPhase === 'exiting') {
        this.playerLane = 1;
        targetLaneX = 1;
        latRate = 5.2;
      }
    }

    this._prevPlayerX = this._playerX;
    this._playerX += (targetLaneX - this._playerX) * Math.min(1, dt * latRate);
    if (Math.abs(targetLaneX - this._playerX) < 0.004) {
      this._playerX = targetLaneX;
    }

    return {
      deltaWorldZ: dz,
      collided: Boolean(impactKind),
      impactKind,
      blockedByTraffic: this.blockedByTraffic,
    };
  }

  /**
   * 3Dシーンを更新して描画する。
   */
  renderFrame(dt, game) {
    const c = this.config;
    const d = this.distance;
    const driving = game.state === 'driving';
    const roadHalf = (c.laneWidth * 3) / 2 + c.roadShoulderWidth;

    // 1. 連続リボン道路の頂点 X を先に更新（他要素はすべてこの実頂点中心を基準にする）
    const posAttr = this.roadMesh.geometry.attributes.position;
    const arr = posAttr.array;
    const rels = this._ribbonRelZ;
    const centers = this._ribbonCenterX;
    for (let i = 0; i < rels.length; i++) {
      const cx = curveOffsetAt(d + rels[i], c);
      centers[i] = cx;
      const base = i * 6;
      arr[base] = cx - roadHalf;
      arr[base + 3] = cx + roadHalf;
    }
    posAttr.needsUpdate = true;

    this.roadTexture.offset.y = (d / c.roadTileLength) % 1;
    this.grassTexture.offset.y = (d / 56.25) % 1;

    // 2. 施設建物・予告看板配置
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
        node.complex.position.set(this.roadCenterAtRel(rel) + roadHalf, 0, -rel);
        node.complex.rotation.y = curveHeadingAt(fac.worldZ, c);
        node.complex.visible = true;
      }

      const signWorldZ = fac.worldZ - c.facilityAdvanceSignOffset;
      const signRel = signWorldZ - d;
      if (signRel > -12 && signRel < 400) {
        node.advanceSign.position.set(
          this.roadCenterAtRel(signRel) + roadHalf,
          0,
          -signRel
        );
        node.advanceSign.rotation.y = curveHeadingAt(signWorldZ, c);
        node.advanceSign.visible = true;
      }
    }

    // 3. 路側物（木・街灯）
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
          this.roadCenterAtRel(rel) + item.side * (roadHalf + 2.2),
          0,
          -rel
        );
        item.mesh.rotation.y =
          curveHeadingAt(wz, c) + (item.side === -1 ? Math.PI : 0);
      }
    }

    // 4. 背景建物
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
          this.roadCenterAtRel(rel) + b.side * (roadHalf + b.depthOffset),
          0,
          -rel
        );
        b.mesh.rotation.y =
          curveHeadingAt(wz, c) + (b.side === -1 ? Math.PI : 0);
      }
    }

    // 5. 他車配置（道路リボンの実中心 + lane * laneWidth）
    for (const car of this.trafficPool) {
      if (!car.active) continue;
      const rel = car.worldZ - d;
      car.mesh.visible = rel > -14 && rel < 405;
      if (car.mesh.visible) {
        car.mesh.position.set(
          this.roadCenterAtRel(rel) + car.lane * c.laneWidth,
          0,
          -rel
        );
        car.mesh.rotation.y = curveHeadingAt(car.worldZ, c);
      }
    }

    // 6. 自車配置（道路リボンの実中心 + _playerX * laneWidth）
    const lateralVel = (this._playerX - this._prevPlayerX) / Math.max(0.001, dt);
    this._impactPitch *= Math.max(0, 1 - dt * 9);
    this._impactRoll *= Math.max(0, 1 - dt * 10);

    const playerWorldZ = d + c.playerCarZ;
    const playerRoadCenter = this.roadCenterAtRel(c.playerCarZ);
    const px = playerRoadCenter + this._playerX * c.laneWidth;
    const bounce =
      driving && this.speed > 1 ? Math.sin(performance.now() * 0.012) * 0.02 : 0;

    this.playerCar.position.set(px, bounce, -c.playerCarZ);
    this.playerCar.rotation.y =
      curveHeadingAt(playerWorldZ, c) - lateralVel * 0.055;
    this.playerCar.rotation.z = -lateralVel * 0.03 + this._impactRoll;
    this.playerCar.rotation.x = this._impactPitch;

    if (this.playerCar.userData.brakeMat) {
      const braking =
        game.state === 'stopped' ||
        this.blockedByTraffic ||
        this.shake > 0.2;
      this.playerCar.userData.brakeMat.emissiveIntensity = braking ? 2.2 : 0.85;
    }
    if (this.playerCar.userData.marker) {
      this.playerCar.userData.marker.position.y =
        1.85 + Math.sin(performance.now() * 0.006) * 0.07;
    }

    // 7. カメラ追従（道路中心の 1.0 倍基準＋強い自車車線追従で中央に映す）
    let shakeX = 0;
    let shakeY = 0;
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const amp = c.impactShakeAmp * (this.shake / c.impactShakeDuration);
      shakeX = (Math.random() - 0.5) * amp;
      shakeY = (Math.random() - 0.5) * amp;
    }

    const tangentShift =
      curveSlopeAt(playerWorldZ, c) * (c.cameraBack - c.playerCarZ) * 0.45;
    const camFollowRatio = game.state === 'stopped' ? 0.86 : 0.78;
    const lookFollowRatio = game.state === 'stopped' ? 0.72 : 0.58;

    this.camera.position.set(
      playerRoadCenter - tangentShift + this._playerX * c.laneWidth * camFollowRatio + shakeX,
      c.cameraHeight + shakeY,
      c.cameraBack
    );
    this.camera.lookAt(
      this.roadCenterAtRel(28) + this._playerX * c.laneWidth * lookFollowRatio,
      1.15,
      -28
    );

    this.renderer.render(this.scene, this.camera);
  }
}
