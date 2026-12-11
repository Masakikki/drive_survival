import * as THREE from 'three';
import {
  CONFIG,
  curveOffsetAt,
  curveSlopeAt,
  curveHeadingAt,
  displayKmToWorldMeters,
  pickSafeTrafficLane,
  computeTrafficCarSpeed,
} from './config.js';
import {
  createRoadTexture,
  createGrassTexture,
  createAssetCache,
  createPlayerCarModel,
  createTrafficArchetypeGeometries,
  createFacilityComplex,
  createAdvanceSign,
  createBgBuildingAssets,
  createRoadsideGeometry,
  createMountainsGeometry,
  createCloudsGeometry,
  createLandmarkGeometryForCheckpoint,
  createRouteSignAssembly,
  updateRouteSignTexture,
} from './models.js';

/**
 * Three.js 3Dシーン（InstancedMesh + ジオメトリ結合 + 連続リボン道路 + 動的解像度 + 軽量シャドウ）
 */
export class ThreeDriveScene {
  constructor(container, config = CONFIG) {
    this.container = container;
    this.config = config;

    const width = Math.max(320, container.clientWidth || 360);
    const height = Math.max(240, container.clientHeight || 420);

    const isMobile =
      window.matchMedia?.('(pointer: coarse)').matches ||
      window.innerWidth <= 600;
    const rawDpr = window.devicePixelRatio || 1;
    const maxDpr = isMobile ? config.mobileMaxPixelRatio : config.maxPixelRatio;
    this._targetMaxDpr = Math.min(rawDpr, maxDpr);
    this._currentDpr = this._targetMaxDpr;
    this._avgFrameMs = 16.7;
    this._dprCheckFrames = 0;
    this._goodPerfStreak = 0;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this._currentDpr);
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = Boolean(config.enableShadows);
    this.renderer.shadowMap.type = THREE.BasicShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9ec8e8);
    this.scene.fog = new THREE.Fog(0x9ec8e8, config.fogNear, config.fogFar);

    this.camera = new THREE.PerspectiveCamera(
      config.cameraFov,
      width / height,
      0.2,
      config.cameraFar
    );
    this.camera.position.set(0, config.cameraHeight, config.cameraBack);

    const hemi = new THREE.HemisphereLight(0xf6fbff, 0x4c6b48, 1.05);
    this.scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xfff9ee, 1.55);
    this.sun.position.set(22, 42, 16);
    this.sun.castShadow = Boolean(config.enableShadows);
    const sSize = config.shadowMapSize || 512;
    this.sun.shadow.mapSize.set(sSize, sSize);
    this.sun.shadow.camera.left = -20;
    this.sun.shadow.camera.right = 20;
    this.sun.shadow.camera.top = 26;
    this.sun.shadow.camera.bottom = -12;
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 95;
    this.sun.shadow.bias = -0.0015;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // 毎フレーム使い回すスクラッチオブジェクト（GCゼロ）
    this._dummy = new THREE.Object3D();
    this._hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    this._tmpColor = new THREE.Color();
    this._skyLandColor = new THREE.Color(0x9ec8e8);
    this._skyFerryColor = new THREE.Color(0x5fa8d3);
    this._groundLandColor = new THREE.Color(0xffffff);
    this._groundFerryColor = new THREE.Color(0x4f9dc4);
    this._ferryBlend = 0;
    this._visibleLandmarks = [];
    this._route = null;
    this._landmarkCheckpoints = [];
    this._landmarkMeshesByOrder = new Map();
    this._lastRenderLap = 1;
    this._lastDistSignKey = '';
    this._lastBorderSignOrder = '';
    this._lastLandmarkSignOrder = '';
    this._idleMotion = {
      deltaWorldZ: 0,
      collided: false,
      impactKind: null,
      blockedByTraffic: false,
    };

    this.assets = createAssetCache();

    this._buildEnvironment();
    this._buildRoadRibbon();
    this._buildRoadsideInstanced();
    this._buildBgBuildingsInstanced();
    this._buildLandmarkRoot();
    this._buildRouteSigns();
    this._buildFacilities();
    this._buildTrafficInstanced();

    this.playerCar = createPlayerCarModel(this.assets, config.carWidth);
    this.scene.add(this.playerCar);

    this.reset();
  }

  reset() {
    this.distance = 0;
    this.speed = this.config.scrollSpeed * 0.4;
    this.playerLane = 0;
    this._playerX = 0;
    this._prevPlayerX = 0;
    this.steerDir = 0;
    this._steerHoldTimer = 0;
    this.shake = 0;
    this._impactPitch = 0;
    this._brakePitch = 0;
    this._impactRoll = 0;
    this._pendingCollision = null;
    this.blockedByTraffic = false;
    this.nextTrafficIn = 1.1;

    this._ferryBlend = 0;
    this._lastRenderLap = 1;
    this._lastDistSignKey = '';
    this._lastBorderSignOrder = '';
    this._lastLandmarkSignOrder = '';
    if (this._skyLandColor && this.groundMat) {
      this.scene.background.copy(this._skyLandColor);
      this.scene.fog.color.copy(this._skyLandColor);
      this.groundMat.color.copy(this._groundLandColor);
    }

    for (const slot of this.trafficPool) {
      slot.active = false;
      slot.hit = false;
    }

    this._spawnTrafficAt(140, -1);
    this._spawnTrafficAt(225, 1);
  }

  /**
   * 1周目エンディング等から次周へ再開する際のシーン整理
   */
  prepareNextLap() {
    this._ferryBlend = 0;
    this._lastDistSignKey = '';
    this._lastBorderSignOrder = '';
    this._lastLandmarkSignOrder = '';
    if (this._skyLandColor && this.groundMat) {
      this.scene.background.copy(this._skyLandColor);
      this.scene.fog.color.copy(this._skyLandColor);
      this.groundMat.color.copy(this._groundLandColor);
    }
    const pz = this.distance + this.config.playerCarZ;
    for (const car of this.trafficPool) {
      if (car.active && Math.abs(car.worldZ - pz) < 60) {
        car.active = false;
      }
    }
  }

  /**
   * ポーズからの再開時に直前他車を避け、安全な徐行速度へ整える
   */
  prepareResume(game) {
    const c = this.config;
    this.steerDir = 0;
    this._steerHoldTimer = 0;
    this.shake = 0;
    this._impactPitch = 0;
    this._impactRoll = 0;
    this._pendingCollision = null;
    this.blockedByTraffic = false;

    const pz = this.distance + c.playerCarZ;
    const clearAhead = c.resumeClearTrafficAhead ?? 80;
    for (const car of this.trafficPool) {
      if (!car.active) continue;
      if (car.worldZ >= pz - 25 && car.worldZ <= pz + clearAhead) {
        car.active = false;
      }
    }

    if (game.state === 'driving') {
      const startSpeed = c.scrollSpeed * (c.resumeStartSpeedFactor ?? 0.45);
      this.speed = Math.min(this.speed, startSpeed);
    } else if (game.state === 'stopped' && game.stopPhase === 'parked') {
      this.speed = 0;
    }
  }

  /**
   * 中断セーブ復元時に 3D シーンの距離・車線・停車位置・ルート表示を同期する
   */
  syncToGameState(game) {
    const c = this.config;
    this.distance = Math.max(0, game.worldZ || 0);
    this.playerLane = game.playerLane ?? 0;
    this.steerDir = 0;
    this._steerHoldTimer = 0;
    this.shake = 0;
    this._impactPitch = 0;
    this._brakePitch = 0;
    this._impactRoll = 0;
    this._pendingCollision = null;
    this.blockedByTraffic = false;
    this.nextTrafficIn = 1.6;

    if (game.state === 'stopped' && game.stoppedFacility && game.stopPhase !== 'exiting') {
      const parkX = this._facilityParkLaneX(game.stoppedFacility);
      this._playerX = parkX;
      this._prevPlayerX = parkX;
      this.speed = 0;
    } else {
      this._playerX = this.playerLane;
      this._prevPlayerX = this.playerLane;
      this.speed =
        game.state === 'driving'
          ? c.scrollSpeed * (c.resumeStartSpeedFactor ?? 0.45)
          : 0;
    }

    this._ferryBlend = game.inFerrySection ? 1 : 0;
    this._lastRenderLap = game.lap || 1;
    this._lastDistSignKey = '';
    this._lastBorderSignOrder = '';
    this._lastLandmarkSignOrder = '';

    for (const slot of this.trafficPool) {
      slot.active = false;
      slot.hit = false;
    }

    const pz = this.distance + c.playerCarZ;
    this._spawnTrafficAt(pz + 125, -1);
    this._spawnTrafficAt(pz + 205, 1);
  }

  resize(width, height) {
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(Math.floor(width), Math.floor(height), false);
  }

  steerBy(dir, gameState = 'driving') {
    if (!dir || gameState !== 'driving') return false;
    const nextLane = Math.max(-1, Math.min(1, this.playerLane + Math.sign(dir)));
    if (nextLane === this.playerLane) return false;

    const c = this.config;
    const playerWorldZ = this.distance + c.playerCarZ;

    for (const car of this.trafficPool) {
      if (!car.active || car.lane !== nextLane) continue;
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

    this.groundMat = new THREE.MeshLambertMaterial({ map: this.grassTexture });
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(420, 340),
      this.groundMat
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.06, -145);
    ground.receiveShadow = true;
    this.scene.add(ground);

    const mountains = new THREE.Mesh(
      createMountainsGeometry(),
      new THREE.MeshLambertMaterial({ color: 0x678aa6 })
    );
    this.scene.add(mountains);

    const clouds = new THREE.Mesh(
      createCloudsGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0xf7fbff,
        transparent: true,
        opacity: 0.82,
      })
    );
    this.scene.add(clouds);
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
      const rel = c.roadNearZ + span * Math.pow(t, 1.4);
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

    this.roadMesh = new THREE.Mesh(
      geo,
      new THREE.MeshLambertMaterial({ map: this.roadTexture })
    );
    this.roadMesh.frustumCulled = false;
    this.roadMesh.receiveShadow = true;
    this.scene.add(this.roadMesh);
  }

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

  _createDynamicInstancedMesh(geo, mat, maxCount, castShadow = false) {
    const im = new THREE.InstancedMesh(geo, mat, maxCount);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.castShadow = castShadow;
    for (let i = 0; i < maxCount; i++) {
      im.setMatrixAt(i, this._hiddenMatrix);
    }
    im.instanceMatrix.needsUpdate = true;
    this.scene.add(im);
    return im;
  }

  _buildRoadsideInstanced() {
    const c = this.config;
    this.roadside = [];
    this.roadsideInstanced = {
      pine: { items: [], mesh: null },
      broad: { items: [], mesh: null },
      pole: { items: [], mesh: null },
    };

    for (let i = 0; i < c.roadsideCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const kind = i % 4 === 2 ? 'pole' : i % 2 === 0 ? 'pine' : 'broad';
      const item = {
        kind,
        side,
        worldZ: i * c.roadsideSpacing,
        cycle: c.roadsideCount * c.roadsideSpacing,
      };
      this.roadside.push(item);
      this.roadsideInstanced[kind].items.push(item);
    }

    for (const kind of Object.keys(this.roadsideInstanced)) {
      const group = this.roadsideInstanced[kind];
      group.mesh = this._createDynamicInstancedMesh(
        createRoadsideGeometry(kind),
        this.assets.vertexLambertMat,
        group.items.length
      );
    }
  }

  _buildBgBuildingsInstanced() {
    const c = this.config;
    const bgAssets = createBgBuildingAssets();
    const aptColors = [0x6e7b88, 0x827b72, 0x6f7c73];

    this.bgGroups = {
      apt: { items: [], mesh: null },
      house: { items: [], mesh: null },
      hall: { items: [], mesh: null },
    };

    for (let i = 0; i < c.bgBuildingCount; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const kindIdx = (i * 3 + (side > 0 ? 1 : 0)) % 4;
      const kind = kindIdx <= 1 ? 'apt' : kindIdx === 2 ? 'house' : 'hall';
      const item = {
        kind,
        side,
        depthOffset: 11.5 + ((i * 7) % 10),
        worldZ: i * c.bgBuildingSpacing + 14,
        cycle: c.bgBuildingCount * c.bgBuildingSpacing,
        sx: kind === 'apt' ? 6.8 + (i % 2) * 1.1 : kind === 'hall' ? 7.2 + (i % 3) * 1.0 : 1,
        sy: kind === 'apt' ? 10.5 + (i % 3) * 2.2 : kind === 'hall' ? 5.2 + (i % 2) * 1.4 : 1,
        sz: kind === 'apt' ? 7.6 + (i % 2) * 1.1 : kind === 'hall' ? 8.2 + (i % 3) * 1.8 : 1,
        colorHex: aptColors[i % aptColors.length],
      };
      this.bgGroups[kind].items.push(item);
    }

    this.bgGroups.apt.mesh = this._createDynamicInstancedMesh(
      bgAssets.aptGeo,
      bgAssets.aptMat,
      this.bgGroups.apt.items.length
    );
    this.bgGroups.apt.items.forEach((it, idx) => {
      this._tmpColor.setHex(it.colorHex);
      this.bgGroups.apt.mesh.setColorAt(idx, this._tmpColor);
    });
    if (this.bgGroups.apt.mesh.instanceColor) {
      this.bgGroups.apt.mesh.instanceColor.needsUpdate = true;
    }

    this.bgGroups.house.mesh = this._createDynamicInstancedMesh(
      bgAssets.houseGeo,
      this.assets.vertexLambertMat,
      this.bgGroups.house.items.length
    );
    this.bgGroups.hall.mesh = this._createDynamicInstancedMesh(
      bgAssets.hallGeo,
      this.assets.vertexLambertMat,
      this.bgGroups.hall.items.length
    );
  }

  _buildLandmarkRoot() {
    this.landmarkRoot = new THREE.Group();
    this.scene.add(this.landmarkRoot);
  }

  _buildRouteSigns() {
    this.distanceSign = createRouteSignAssembly(this.assets, this.config);
    this.distanceSign.group.visible = false;
    this.scene.add(this.distanceSign.group);

    this.borderSign = createRouteSignAssembly(this.assets, this.config);
    this.borderSign.group.visible = false;
    this.scene.add(this.borderSign.group);

    this.landmarkSign = createRouteSignAssembly(this.assets, this.config);
    this.landmarkSign.group.visible = false;
    this.scene.add(this.landmarkSign.group);
  }

  /**
   * ご当地・日本縦断ルートを3Dシーンへ設定し、全20チェックポイントのランドマークを構築する
   */
  setRoute(route) {
    this._route = route || null;
    for (const entry of this._landmarkCheckpoints) {
      this.landmarkRoot.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    }
    this._landmarkCheckpoints = [];
    this._landmarkMeshesByOrder.clear();
    this._lastRenderLap = 1;
    this._lastDistSignKey = '';
    this._lastBorderSignOrder = '';
    this._lastLandmarkSignOrder = '';

    if (!route) return;

    const c = this.config;
    const checkpoints = route.getAllCheckpoints();

    for (let i = 0; i < checkpoints.length; i++) {
      const cp = checkpoints[i];
      const geo = createLandmarkGeometryForCheckpoint(cp);
      const mesh = new THREE.Mesh(geo, this.assets.vertexLambertMat);
      mesh.visible = false;
      this.landmarkRoot.add(mesh);

      const isFarMount = cp.landmark === '富士山' || cp.landmark === '桜島';
      const lateralOffset = isFarMount
        ? c.landmarkFarLateralOffset || 42.0
        : i % 2 === 0
          ? c.landmarkLateralOffset
          : c.landmarkAltLateralOffset;

      const entry = {
        checkpoint: cp,
        mesh,
        lateralOffset,
        isFarMount,
      };
      this._landmarkCheckpoints.push(entry);
      this._landmarkMeshesByOrder.set(cp.order, entry);
    }
  }

  _buildFacilities() {
    this.facilityNodes = new Map();
    for (const fac of this.config.facilities) {
      const complex = createFacilityComplex(fac, this.assets, this.config);
      complex.visible = false;
      this.scene.add(complex);

      const advanceSign = createAdvanceSign(fac, this.assets, this.config);
      advanceSign.visible = false;
      this.scene.add(advanceSign);

      this.facilityNodes.set(fac.type, { complex, advanceSign });
    }
  }

  _buildTrafficInstanced() {
    const kinds = ['sedan', 'suv', 'van'];
    const colors = this.config.trafficColors;
    const perKind = this.config.trafficPoolPerKind || 7;

    this.trafficPool = [];
    this.trafficGroups = {};

    for (const kind of kinds) {
      const { bodyGeo, trimGeo } = createTrafficArchetypeGeometries(
        kind,
        this.config.carWidth
      );
      const bodyMesh = this._createDynamicInstancedMesh(
        bodyGeo,
        this.assets.instanceBodyMat,
        perKind,
        true
      );
      const trimMesh = this._createDynamicInstancedMesh(
        trimGeo,
        this.assets.vertexLambertMat,
        perKind
      );
      this.trafficGroups[kind] = { bodyMesh, trimMesh, slots: [] };
    }

    this.trafficShadowMesh = this._createDynamicInstancedMesh(
      this.assets.shadowGeo,
      this.assets.shadowMat,
      kinds.length * perKind
    );

    let globalIdx = 0;
    for (let k = 0; k < kinds.length; k++) {
      const kind = kinds[k];
      const grp = this.trafficGroups[kind];
      for (let i = 0; i < perKind; i++) {
        const colorHex = colors[globalIdx % colors.length];
        this._tmpColor.setHex(colorHex);
        grp.bodyMesh.setColorAt(i, this._tmpColor);
        const slot = {
          kind,
          localIdx: i,
          shadowIdx: globalIdx,
          active: false,
          lane: 0,
          worldZ: 0,
          speed: this.config.trafficSpeed,
          hit: false,
        };
        grp.slots.push(slot);
        this.trafficPool.push(slot);
        globalIdx += 1;
      }
      if (grp.bodyMesh.instanceColor) {
        grp.bodyMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  _spawnTrafficAt(worldZ, forcedLane = null) {
    let slot = null;
    for (let i = 0; i < this.trafficPool.length; i++) {
      if (!this.trafficPool[i].active) {
        slot = this.trafficPool[i];
        break;
      }
    }
    if (!slot) return null;

    const lane = pickSafeTrafficLane(
      this.trafficPool,
      worldZ,
      this.config,
      Math.random,
      forcedLane
    );
    if (lane === null) return null;

    slot.active = true;
    slot.lane = lane;
    slot.worldZ = worldZ;
    slot.speed = computeTrafficCarSpeed(this.config, Math.random);
    slot.hit = false;
    return lane;
  }

  _facilityApproachLaneX() {
    const c = this.config;
    const side = c.facilitySide ?? -1;
    const roadHalf = (c.laneWidth * 3) / 2 + c.roadShoulderWidth;
    return (side * (roadHalf + 2.4)) / c.laneWidth;
  }

  _facilityParkLaneX(facility) {
    const c = this.config;
    const side = c.facilitySide ?? -1;
    const roadHalf = (c.laneWidth * 3) / 2 + c.roadShoulderWidth;
    const parkOffset = facility?.parkOffsetX ?? 4.8;
    return (side * (roadHalf + parkOffset)) / c.laneWidth;
  }

  stepMotion(dt, game) {
    if (game.state === 'title') {
      this.speed = 0;
      this.distance = 0;
      this.playerLane = 0;
      this._playerX = 0;
      this.blockedByTraffic = false;
      return this._idleMotion;
    }
    if (game.state === 'paused') {
      this.steerDir = 0;
      return this._idleMotion;
    }

    const c = this.config;
    const driving = game.state === 'driving';
    let impactKind = this._pendingCollision;
    this._pendingCollision = null;

    if (driving && this.steerDir !== 0) {
      this._steerHoldTimer -= dt;
      if (this._steerHoldTimer <= 0) {
        this.steerBy(this.steerDir, game.state);
        this._steerHoldTimer = c.laneStepRepeatSec;
      }
    }

    if (driving && this.speed > 8) {
      this.nextTrafficIn -= dt;
      if (this.nextTrafficIn <= 0) {
        const spawnZ = this.distance + c.trafficSpawnDist;
        const firstLane = this._spawnTrafficAt(spawnZ);
        const lap = game.lap || 1;
        // 2周目以降は確率で別車線にもオフセット配置し、1車線以上の逃げ道を確保しつつ交通量を増やす
        const doubleChance = Math.min(
          0.55,
          Math.max(0, lap - 1) * (c.lapDoubleSpawnBaseChance ?? 0.22)
        );
        if (firstLane !== null && doubleChance > 0 && Math.random() < doubleChance) {
          const altLanes = [-1, 0, 1].filter((l) => l !== firstLane);
          const secondLane = altLanes[Math.floor(Math.random() * altLanes.length)];
          this._spawnTrafficAt(spawnZ + 16 + Math.random() * 14, secondLane);
        }
        const lapFactor =
          typeof game.getTrafficIntervalMultiplier === 'function'
            ? game.getTrafficIntervalMultiplier()
            : Math.max(
                c.lapTrafficMinFactor || 0.4,
                Math.pow(c.lapTrafficIntervalFactor || 0.75, Math.max(0, lap - 1))
              );
        this.nextTrafficIn =
          (c.trafficIntervalMin +
            Math.random() * (c.trafficIntervalMax - c.trafficIntervalMin)) *
          lapFactor;
      }
    }

    for (let i = 0; i < this.trafficPool.length; i++) {
      const car = this.trafficPool[i];
      if (!car.active) continue;
      car.worldZ += (car.speed || c.trafficSpeed) * dt;
      if (car.worldZ - this.distance < -20) {
        car.active = false;
      }
    }

    // 速度差で同一車線の後続他車が先行他車をすり抜けないよう車間を保つ
    const minFollowGap = c.trafficMinFollowGap || 6.5;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < this.trafficPool.length; i++) {
        const carA = this.trafficPool[i];
        if (!carA.active) continue;
        for (let j = i + 1; j < this.trafficPool.length; j++) {
          const carB = this.trafficPool[j];
          if (!carB.active || carA.lane !== carB.lane) continue;
          const rear = carA.worldZ <= carB.worldZ ? carA : carB;
          const front = rear === carA ? carB : carA;
          if (front.worldZ - rear.worldZ < minFollowGap) {
            rear.worldZ = front.worldZ - minFollowGap;
            rear.speed = Math.min(rear.speed || c.trafficSpeed, front.speed || c.trafficSpeed);
          }
        }
      }
    }

    let dz = 0;
    this.blockedByTraffic = false;

    if (driving) {
      const braking = Boolean(game.isBrakeActive);
      const resumeRatio =
        typeof game.getResumeSpeedCeilingRatio === 'function'
          ? game.getResumeSpeedCeilingRatio()
          : 1.0;
      const baseTarget = braking
        ? c.scrollSpeed * (c.brakeSpeedFactor ?? 0.4)
        : c.scrollSpeed;
      const targetSpeed = Math.min(baseTarget, c.scrollSpeed * resumeRatio);
      if (this.speed > targetSpeed) {
        this.speed = Math.max(
          targetSpeed,
          this.speed - (c.brakeDecel ?? 68) * dt
        );
      } else if (this.speed < targetSpeed) {
        this.speed = Math.min(
          targetSpeed,
          this.speed + (c.brakeRecoverAccel ?? 45) * dt
        );
      }
      let proposedDz = Math.max(0, this.speed * dt);
      const currentPlayerZ = this.distance + c.playerCarZ;

      let nearestAhead = null;
      let nearestGap = Infinity;
      for (let i = 0; i < this.trafficPool.length; i++) {
        const car = this.trafficPool[i];
        if (!car.active) continue;
        if (Math.abs(car.lane - this._playerX) >= c.collisionLaneRange) continue;
        const gap = car.worldZ - currentPlayerZ;
        if (gap > 0.2 && gap < nearestGap) {
          nearestGap = gap;
          nearestAhead = car;
        }
      }

      if (nearestAhead && nearestGap - proposedDz <= c.minCarGap) {
        proposedDz = Math.max(0, nearestGap - c.minCarGap);
        this.blockedByTraffic = true;
        const aheadSpeed = nearestAhead.speed || c.trafficSpeed;
        if (!nearestAhead.hit) {
          nearestAhead.hit = true;
          this.speed = aheadSpeed * 0.82;
          this.shake = c.impactShakeDuration;
          this._impactPitch = 0.085;
          impactKind = 'rear';
        } else {
          this.speed = Math.min(this.speed, aheadSpeed);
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

        // 建物正面(targetWorldZ)まで走り、残り34m以内から滑らかに減速停止
        const desiredSpeed =
          remZ > 34 ? c.scrollSpeed : Math.max(5.0, remZ * 1.65);
        this.speed +=
          Math.sign(desiredSpeed - this.speed) *
          Math.min(Math.abs(desiredSpeed - this.speed), 95 * dt);
        dz =
          remZ <= 0.25
            ? remZ
            : Math.min(remZ, Math.max(0, this.speed * dt));
        this.distance += dz;

        const nextRemZ = Math.max(0, remZ - dz);
        if (nextRemZ <= 0.25 && Math.abs(this._playerX - parkLaneX) <= 0.14) {
          this.speed = 0;
          this._playerX = parkLaneX;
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
      this.speed = Math.max(0, this.speed - 75 * dt);
      dz = this.speed * dt;
      this.distance += dz;
    }

    let targetLaneX = this.playerLane;
    let latRate = 10.5;
    if (game.state === 'stopped') {
      const parkLaneX = this._facilityParkLaneX(game.stoppedFacility);
      if (game.stopPhase === 'entering') {
        const targetWorldZ =
          game.stopTargetWorldZ ?? this.distance + c.playerCarZ;
        const remZ = Math.max(0, targetWorldZ - (this.distance + c.playerCarZ));
        // まず進入レーンへ寄り、建物前18m以内で建物正面の停止枠へ入る
        targetLaneX = remZ > 18 ? this._facilityApproachLaneX() : parkLaneX;
        latRate = 6.5;
      } else if (game.stopPhase === 'parked') {
        targetLaneX = parkLaneX;
        latRate = 14.0;
      } else if (game.stopPhase === 'exiting') {
        const facLane = c.facilitySide ?? -1;
        this.playerLane = facLane;
        targetLaneX = facLane;
        latRate = 5.5;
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

  _updateDynamicPixelRatio(rawFrameMs) {
    if (rawFrameMs <= 0 || rawFrameMs > 250) return;
    this._avgFrameMs = this._avgFrameMs * 0.92 + rawFrameMs * 0.08;
    this._dprCheckFrames += 1;
    if (this._dprCheckFrames < 45) return;
    this._dprCheckFrames = 0;

    if (this._avgFrameMs > 24) {
      this._goodPerfStreak = 0;
      if (this._currentDpr > this.config.minPixelRatio) {
        this._currentDpr = Math.max(
          this.config.minPixelRatio,
          Number((this._currentDpr - 0.2).toFixed(2))
        );
        this.renderer.setPixelRatio(this._currentDpr);
      } else if (this._avgFrameMs > 30 && this.renderer.shadowMap.enabled) {
        this.renderer.shadowMap.enabled = false;
      }
    } else if (this._avgFrameMs < 18.5) {
      this._goodPerfStreak += 1;
      if (this._goodPerfStreak >= 2 && this._currentDpr < this._targetMaxDpr) {
        this._goodPerfStreak = 0;
        this._currentDpr = Math.min(
          this._targetMaxDpr,
          Number((this._currentDpr + 0.1).toFixed(2))
        );
        this.renderer.setPixelRatio(this._currentDpr);
      }
    } else {
      this._goodPerfStreak = 0;
    }
  }

  renderFrame(dt, game, rawFrameMs = 16.7) {
    this._updateDynamicPixelRatio(rawFrameMs);

    const c = this.config;
    const d = this.distance;
    const driving = game.state === 'driving';
    const roadHalf = (c.laneWidth * 3) / 2 + c.roadShoulderWidth;
    const dummy = this._dummy;

    // 0. フェリー区間の海景色ブレンド（背景・霧・地面色のみ補間、ドローコール増なし）
    const routeProgress = game.routeProgress;
    const targetFerry = routeProgress?.inFerrySection ? 1 : 0;
    if (Math.abs(targetFerry - this._ferryBlend) > 0.002) {
      this._ferryBlend += (targetFerry - this._ferryBlend) * Math.min(1, dt * 2.5);
      if (Math.abs(targetFerry - this._ferryBlend) < 0.005) {
        this._ferryBlend = targetFerry;
      }
      this.scene.background.copy(this._skyLandColor).lerp(this._skyFerryColor, this._ferryBlend);
      this.scene.fog.color.copy(this.scene.background);
      this.groundMat.color.copy(this._groundLandColor).lerp(this._groundFerryColor, this._ferryBlend);
    }

    // 1. 連続リボン道路更新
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
    this.grassTexture.offset.y = (d / 48.5714) % 1;

    const facSide = c.facilitySide ?? -1;
    const lmSide = c.landmarkSide ?? 1;

    // 2. 施設建物・予告看板配置（施設＝左側）
    const visibleFacs = game.visibleFacilities;
    for (const node of this.facilityNodes.values()) {
      node.complex.visible = false;
      node.advanceSign.visible = false;
    }
    for (let i = 0; i < visibleFacs.length; i++) {
      const fac = visibleFacs[i];
      const node = this.facilityNodes.get(fac.type);
      if (!node) continue;

      const rel = fac.worldZ - d;
      if (rel > c.facilityCullDist && rel < c.roadFarZ + 20) {
        node.complex.position.set(
          this.roadCenterAtRel(rel) + facSide * roadHalf,
          0,
          -rel
        );
        node.complex.rotation.y = curveHeadingAt(fac.worldZ, c);
        node.complex.visible = true;
      }

      const signWorldZ = fac.worldZ - c.facilityAdvanceSignOffset;
      const signRel = signWorldZ - d;
      if (signRel > -12 && signRel < c.roadFarZ) {
        node.advanceSign.position.set(
          this.roadCenterAtRel(signRel) + facSide * roadHalf,
          0,
          -signRel
        );
        node.advanceSign.rotation.y = curveHeadingAt(signWorldZ, c);
        node.advanceSign.visible = true;
      }
    }

    // 3. 路側物 InstancedMesh 更新
    for (const kind of Object.keys(this.roadsideInstanced)) {
      const grp = this.roadsideInstanced[kind];
      const items = grp.items;
      const im = grp.mesh;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        let rel = (item.worldZ - d) % item.cycle;
        if (rel < -24) rel += item.cycle;
        const wz = d + rel;
        let clear = rel > -12 && rel < c.roadFarZ;
        if (clear && item.side === facSide) {
          for (let f = 0; f < visibleFacs.length; f++) {
            if (Math.abs(wz - visibleFacs[f].worldZ) < c.roadsideFacilityClearance) {
              clear = false;
              break;
            }
          }
        }
        if (clear) {
          dummy.position.set(
            this.roadCenterAtRel(rel) + item.side * (roadHalf + 2.2),
            0,
            -rel
          );
          dummy.rotation.set(
            0,
            curveHeadingAt(wz, c) + (item.side === -1 ? Math.PI : 0),
            0
          );
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          im.setMatrixAt(i, dummy.matrix);
        } else {
          im.setMatrixAt(i, this._hiddenMatrix);
        }
      }
      im.instanceMatrix.needsUpdate = true;
    }

    // 3.5 全20チェックポイントの有名建物（ランドマーク）更新（周回反転に対応）
    const visLandmarks = this._visibleLandmarks;
    visLandmarks.length = 0;

    for (let i = 0; i < this._landmarkCheckpoints.length; i++) {
      this._landmarkCheckpoints[i].mesh.visible = false;
    }

    if (this._route && routeProgress) {
      const lap = routeProgress.lap || 1;
      if (lap !== this._lastRenderLap) {
        this._lastRenderLap = lap;
        this._lastDistSignKey = '';
        this._lastBorderSignOrder = '';
        this._lastLandmarkSignOrder = '';
      }

      const lapCps = this._route.getLapCheckpoints(lap);
      const lapDistWorldZ = displayKmToWorldMeters(
        routeProgress.lapDisplayKm || 0,
        c
      );
      const lmSignOffset = c.landmarkSignOffset || 65;

      let activeBorder = null;
      let activeLandmarkSign = null;

      for (let i = 0; i < lapCps.length; i++) {
        const cp = lapCps[i];
        const lmWorldZ =
          displayKmToWorldMeters(cp.lapDisplayKm, c) + c.playerCarZ + 12;
        const rel = lmWorldZ - lapDistWorldZ;
        const entry = this._landmarkMeshesByOrder.get(cp.order);

        if (entry && rel > -30 && rel < c.roadFarZ + 25) {
          const wz = d + rel;
          entry.mesh.position.set(
            this.roadCenterAtRel(rel) + lmSide * (roadHalf + entry.lateralOffset),
            0,
            -rel
          );
          entry.mesh.rotation.y =
            curveHeadingAt(wz, c) -
            lmSide * (entry.isFarMount ? 0.08 : Math.PI * 0.14);
          entry.mesh.visible = true;
          visLandmarks.push(rel);
        }

        const cpRel = lmWorldZ - 12 - lapDistWorldZ;
        if (!activeBorder && i > 0 && cpRel > -10 && cpRel < c.roadFarZ) {
          activeBorder = {
            cp,
            prevCp: lapCps[i - 1],
            cpRel,
          };
        }
        const lmSignRel = lmWorldZ - lmSignOffset - lapDistWorldZ;
        if (!activeLandmarkSign && lmSignRel > -10 && lmSignRel < c.roadFarZ) {
          activeLandmarkSign = { cp, lmSignRel };
        }
      }

      // 3.6 ご当地・距離標 / 県境・フェリー / ランドマーク名前看板（左路肩）
      if (activeBorder) {
        const { cp, prevCp, cpRel } = activeBorder;
        const borderKey = `${lap}:${cp.order}`;
        if (this._lastBorderSignOrder !== borderKey) {
          this._lastBorderSignOrder = borderKey;
          const isFerry =
            routeProgress.direction === 'forward'
              ? Boolean(cp.ferryFromPrevious)
              : Boolean(prevCp?.ferryFromPrevious);
          const isPrefChange = cp.prefecture !== prevCp?.prefecture;
          const mbName = cp.activeMeibutsu?.name || cp.meibutsu;
          updateRouteSignTexture(
            this.borderSign.canvas,
            this.borderSign.texture,
            {
              kind: isFerry ? 'ferry' : 'prefecture',
              topText: isFerry
                ? '⛴ 津軽海峡フェリー'
                : isPrefChange
                  ? '県境案内'
                  : 'チェックポイント',
              mainText: isFerry
                ? `${cp.prefecture}・${cp.city}へ上陸！`
                : isPrefChange
                  ? this._route.formatPrefectureEnter(cp.prefecture)
                  : `${cp.city}エリア進入`,
              subText: `名勝: ${cp.landmark} / 名物: ${mbName}`,
            }
          );
        }
        this.borderSign.group.position.set(
          this.roadCenterAtRel(cpRel) + lmSide * roadHalf,
          0,
          -cpRel
        );
        this.borderSign.group.rotation.y = curveHeadingAt(d + cpRel, c);
        this.borderSign.group.visible = true;
      } else {
        this.borderSign.group.visible = false;
      }

      if (activeLandmarkSign) {
        const { cp, lmSignRel } = activeLandmarkSign;
        const lmKey = `${lap}:${cp.order}`;
        if (this._lastLandmarkSignOrder !== lmKey) {
          this._lastLandmarkSignOrder = lmKey;
          updateRouteSignTexture(
            this.landmarkSign.canvas,
            this.landmarkSign.texture,
            {
              kind: 'landmark',
              topText: '🏛 ご当地ランドマーク',
              mainText: this._route.formatLandmarkBoard(cp),
              subText: `${cp.city}・${cp.prefecture}`,
            }
          );
        }
        this.landmarkSign.group.position.set(
          this.roadCenterAtRel(lmSignRel) + lmSide * roadHalf,
          0,
          -lmSignRel
        );
        this.landmarkSign.group.rotation.y = curveHeadingAt(d + lmSignRel, c);
        this.landmarkSign.group.visible = true;
      } else {
        this.landmarkSign.group.visible = false;
      }

      const signCycle = 210;
      let distSignRel = ((120 - d) % signCycle + signCycle) % signCycle - 16;
      if (distSignRel < -12) distSignRel += signCycle;
      const overlapsBorder =
        this.borderSign.group.visible &&
        activeBorder &&
        Math.abs(distSignRel - activeBorder.cpRel) < 22;
      const overlapsLandmarkSign =
        this.landmarkSign.group.visible &&
        activeLandmarkSign &&
        Math.abs(distSignRel - activeLandmarkSign.lmSignRel) < 22;

      if (
        distSignRel > -10 &&
        distSignRel < c.roadFarZ &&
        !overlapsBorder &&
        !overlapsLandmarkSign
      ) {
        const signWz = d + distSignRel;
        const boardMain = this._route.formatDistanceBoard(routeProgress);
        const topTxt = routeProgress.inFerrySection
          ? '⛴ 海上フェリー航路'
          : routeProgress.lapGoalReached
            ? '🏆 日本縦断達成'
            : `${lap}周目 案内`;
        const mbLabel =
          routeProgress.currentMeibutsu?.name ||
          routeProgress.currentCheckpoint.meibutsu;
        const subTxt = routeProgress.nextCheckpoint
          ? `名物: ${mbLabel} / 次: ${routeProgress.nextCheckpoint.landmark}`
          : `全行程 258km 走破！`;
        const signKey = `${lap}|${topTxt}|${boardMain}|${subTxt}`;
        if (this._lastDistSignKey !== signKey) {
          this._lastDistSignKey = signKey;
          updateRouteSignTexture(
            this.distanceSign.canvas,
            this.distanceSign.texture,
            {
              kind: routeProgress.inFerrySection ? 'ferry' : 'distance',
              topText: topTxt,
              mainText: boardMain,
              subText: subTxt,
            }
          );
        }
        this.distanceSign.group.position.set(
          this.roadCenterAtRel(distSignRel) + lmSide * roadHalf,
          0,
          -distSignRel
        );
        this.distanceSign.group.rotation.y = curveHeadingAt(signWz, c);
        this.distanceSign.group.visible = true;
      } else {
        this.distanceSign.group.visible = false;
      }
    } else {
      this.distanceSign.group.visible = false;
      this.borderSign.group.visible = false;
      this.landmarkSign.group.visible = false;
    }

    // 4. 背景建物 InstancedMesh 更新
    for (const kind of Object.keys(this.bgGroups)) {
      const grp = this.bgGroups[kind];
      const items = grp.items;
      const im = grp.mesh;
      for (let i = 0; i < items.length; i++) {
        const b = items[i];
        let rel = (b.worldZ - d) % b.cycle;
        if (rel < -28) rel += b.cycle;
        const wz = d + rel;
        let clear = rel > -22 && rel < c.roadFarZ + 10;
        if (clear && b.side === facSide) {
          for (let f = 0; f < visibleFacs.length; f++) {
            if (Math.abs(wz - visibleFacs[f].worldZ) < c.bgFacilityClearance) {
              clear = false;
              break;
            }
          }
        } else if (clear && b.side === lmSide && visLandmarks.length > 0) {
          for (let l = 0; l < visLandmarks.length; l++) {
            if (Math.abs(rel - visLandmarks[l]) < 16) {
              clear = false;
              break;
            }
          }
        }
        if (clear) {
          dummy.position.set(
            this.roadCenterAtRel(rel) + b.side * (roadHalf + b.depthOffset),
            0,
            -rel
          );
          dummy.rotation.set(
            0,
            curveHeadingAt(wz, c) + (b.side === -1 ? Math.PI : 0),
            0
          );
          dummy.scale.set(b.sx, b.sy, b.sz);
          dummy.updateMatrix();
          im.setMatrixAt(i, dummy.matrix);
        } else {
          im.setMatrixAt(i, this._hiddenMatrix);
        }
      }
      im.instanceMatrix.needsUpdate = true;
    }

    // 5. 他車 InstancedMesh 更新
    for (const kind of Object.keys(this.trafficGroups)) {
      const grp = this.trafficGroups[kind];
      const slots = grp.slots;
      for (let i = 0; i < slots.length; i++) {
        const car = slots[i];
        const rel = car.worldZ - d;
        if (car.active && rel > -14 && rel < c.roadFarZ) {
          dummy.position.set(
            this.roadCenterAtRel(rel) + car.lane * c.laneWidth,
            0,
            -rel
          );
          dummy.rotation.set(0, curveHeadingAt(car.worldZ, c), 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          grp.bodyMesh.setMatrixAt(car.localIdx, dummy.matrix);
          grp.trimMesh.setMatrixAt(car.localIdx, dummy.matrix);

          dummy.position.y = 0.02;
          dummy.rotation.x = -Math.PI / 2;
          dummy.updateMatrix();
          this.trafficShadowMesh.setMatrixAt(car.shadowIdx, dummy.matrix);
        } else {
          grp.bodyMesh.setMatrixAt(car.localIdx, this._hiddenMatrix);
          grp.trimMesh.setMatrixAt(car.localIdx, this._hiddenMatrix);
          this.trafficShadowMesh.setMatrixAt(car.shadowIdx, this._hiddenMatrix);
        }
      }
      grp.bodyMesh.instanceMatrix.needsUpdate = true;
      grp.trimMesh.instanceMatrix.needsUpdate = true;
    }
    this.trafficShadowMesh.instanceMatrix.needsUpdate = true;

    // 6. 自車配置
    const lateralVel = (this._playerX - this._prevPlayerX) / Math.max(0.001, dt);
    this._impactPitch *= Math.max(0, 1 - dt * 9);
    this._impactRoll *= Math.max(0, 1 - dt * 10);

    const playerWorldZ = d + c.playerCarZ;
    const playerRoadCenter = this.roadCenterAtRel(c.playerCarZ);
    const px = playerRoadCenter + this._playerX * c.laneWidth;
    const bounce =
      driving && this.speed > 1 ? Math.sin(performance.now() * 0.012) * 0.02 : 0;

    const targetBrakePitch = game.isBrakeActive ? 0.032 : 0;
    this._brakePitch += (targetBrakePitch - this._brakePitch) * Math.min(1, dt * 10);

    this.playerCar.position.set(px, bounce, -c.playerCarZ);
    this.playerCar.rotation.y =
      curveHeadingAt(playerWorldZ, c) - lateralVel * 0.055;
    this.playerCar.rotation.z = -lateralVel * 0.03 + this._impactRoll;
    this.playerCar.rotation.x = this._impactPitch + this._brakePitch;

    if (this.playerCar.userData.brakeMat) {
      const braking =
        Boolean(game.isBrakeActive) ||
        game.state === 'stopped' ||
        this.blockedByTraffic ||
        this.shake > 0.2;
      this.playerCar.userData.brakeMat.color.setHex(
        game.isBrakeActive ? 0xff8a7a : braking ? 0xff7066 : 0xb81f1a
      );
    }
    if (this.playerCar.userData.marker) {
      this.playerCar.userData.marker.position.y =
        1.85 + Math.sin(performance.now() * 0.006) * 0.07;
    }

    // 7. 太陽光シャドウを自車周辺のみに追従させる
    if (this.renderer.shadowMap.enabled) {
      const focusX = this.roadCenterAtRel(10);
      this.sun.target.position.set(focusX, 0, -10);
      this.sun.position.set(focusX + 22, 42, 6);
    }

    // 8. カメラ追従（停車中は建物正面と自車が見やすいアングルへ）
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
    const isStopped = game.state === 'stopped';
    const camFollowRatio = isStopped ? 0.88 : 0.78;
    const lookFollowRatio = isStopped ? 0.75 : 0.58;
    const buildingLookShift =
      isStopped && game.stopPhase === 'parked' ? facSide * 1.8 : 0;

    this.camera.position.set(
      playerRoadCenter - tangentShift + this._playerX * c.laneWidth * camFollowRatio + shakeX,
      c.cameraHeight + shakeY,
      c.cameraBack
    );
    this.camera.lookAt(
      this.roadCenterAtRel(28) + this._playerX * c.laneWidth * lookFollowRatio + buildingLookShift,
      1.15,
      -28
    );

    this.renderer.render(this.scene, this.camera);
  }
}
