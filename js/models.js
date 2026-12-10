import * as THREE from 'three';
import {
  CONFIG,
  worldMetersToDisplayKm,
  formatDisplayDistance,
} from './config.js';

const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();

/**
 * 複数のプリミティブジオメトリを単一の BufferGeometry（position/normal/color）へ結合する。
 * ドローコールを劇的に削減するための軽量化ユーティリティ。
 */
export function mergePartsToGeometry(parts, withVertexColor = true) {
  const prepared = [];
  let totalVerts = 0;

  for (const part of parts) {
    const src = part.geo;
    const g = src.index ? src.toNonIndexed() : src.clone();
    src.dispose();

    _pos.set(part.x || 0, part.y || 0, part.z || 0);
    _euler.set(part.rx || 0, part.ry || 0, part.rz || 0);
    _quat.setFromEuler(_euler);
    _scale.set(part.sx ?? 1, part.sy ?? 1, part.sz ?? 1);
    _mat4.compose(_pos, _quat, _scale);
    g.applyMatrix4(_mat4);

    if (!g.attributes.normal) g.computeVertexNormals();
    const posAttr = g.attributes.position;
    totalVerts += posAttr.count;
    prepared.push({ g, colorHex: part.color ?? 0xffffff });
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = withVertexColor ? new Float32Array(totalVerts * 3) : null;

  let offset = 0;
  for (const item of prepared) {
    const posAttr = item.g.attributes.position;
    const normAttr = item.g.attributes.normal;
    const count = posAttr.count;

    positions.set(posAttr.array, offset * 3);
    normals.set(normAttr.array, offset * 3);

    if (colors) {
      _color.setHex(item.colorHex);
      for (let i = 0; i < count; i++) {
        const idx = (offset + i) * 3;
        colors[idx] = _color.r;
        colors[idx + 1] = _color.g;
        colors[idx + 2] = _color.b;
      }
    }

    offset += count;
    item.g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (colors) {
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 道路リボンの連続テクスチャを生成する
 */
export function createRoadTexture(config, maxAnisotropy = 4) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const totalW = config.laneWidth * 3 + config.roadShoulderWidth * 2;
  const shoulderRatio = config.roadShoulderWidth / totalW;
  const roadStart = shoulderRatio * size;
  const roadEnd = (1 - shoulderRatio) * size;
  const roadPx = roadEnd - roadStart;

  ctx.fillStyle = '#333940';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#474e57';
  ctx.fillRect(roadStart, 0, roadPx, size);

  for (let i = 0; i < 2000; i++) {
    const nx = roadStart + Math.random() * roadPx;
    const ny = Math.random() * size;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.065)';
    ctx.fillRect(nx, ny, 2, 4);
  }

  for (let lane = 0; lane < 3; lane++) {
    const cx = roadStart + ((lane + 0.5) / 3) * roadPx;
    const lanePx = roadPx / 3;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.068)';
    ctx.fillRect(cx - lanePx * 0.24, 0, lanePx * 0.14, size);
    ctx.fillRect(cx + lanePx * 0.1, 0, lanePx * 0.14, size);
  }

  ctx.fillStyle = '#eef2f5';
  ctx.fillRect(roadStart + 3, 0, 7, size);
  ctx.fillRect(roadEnd - 10, 0, 7, size);

  ctx.fillStyle = '#687380';
  ctx.fillRect(0, 0, 6, size);
  ctx.fillRect(size - 6, 0, 6, size);

  ctx.fillStyle = '#f5d25d';
  const dash1X = roadStart + roadPx / 3 - 3;
  const dash2X = roadStart + (roadPx * 2) / 3 - 3;
  for (const y0 of [24, 280]) {
    ctx.fillRect(dash1X, y0, 6, 132);
    ctx.fillRect(dash2X, y0, 6, 132);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 草地テクスチャ
 */
export function createGrassTexture(maxAnisotropy = 2) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#68965b';
  ctx.fillRect(0, 0, 128, 128);

  ctx.fillStyle = '#608c54';
  ctx.fillRect(0, 0, 128, 64);

  for (let i = 0; i < 240; i++) {
    const x = Math.random() * 128;
    const y = Math.random() * 128;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(30,60,25,0.08)';
    ctx.fillRect(x, y, 2, 1.5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 7);
  tex.anisotropy = Math.min(2, maxAnisotropy);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 背景ビル用の共通窓グリッドテクスチャ（白壁ベースなので InstancedMesh.setColorAt で色変え可能）
 */
export function createWindowTexture(rows = 5, cols = 3) {
  const w = 192;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  // 階ごとの水平モール
  ctx.fillStyle = 'rgba(0, 0, 0, 0.07)';
  for (let r = 1; r < rows; r++) {
    ctx.fillRect(0, (h / rows) * r, w, 3);
  }

  const padX = 18;
  const padY = 18;
  const cellW = (w - padX * 2) / cols;
  const cellH = (h - padY * 2) / rows;
  const winW = cellW * 0.64;
  const winH = cellH * 0.56;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = padX + c * cellW + (cellW - winW) / 2;
      const y = padY + r * cellH + (cellH - winH) / 2;
      // 窓枠
      ctx.fillStyle = '#24303c';
      ctx.fillRect(x - 2, y - 2, winW + 4, winH + 4);
      // ガラス面（一部だけほのかに明かりを灯す）
      const lit = (r * 3 + c) % 7 === 2;
      ctx.fillStyle = lit ? '#7d8a72' : '#384858';
      ctx.fillRect(x, y, winW, winH);
      // 空反射ハイライト
      ctx.fillStyle = 'rgba(180, 220, 255, 0.16)';
      ctx.fillRect(x + 1, y + 1, winW - 2, Math.max(3, winH * 0.25));
    }
  }

  // 1階エントランス帯
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  ctx.fillRect(0, h - 10, w, 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 車両接地用のソフトな丸影テクスチャ
 */
export function createContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.52)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.24)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

/**
 * 施設の看板テクスチャ
 */
export function createFacilitySignTexture(facility, isAdvance = false, config = CONFIG) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = isAdvance ? 160 : 180;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = facility.color || '#2e7d4f';
  ctx.fillRect(6, 6, canvas.width - 12, canvas.height - 12);

  ctx.fillStyle = facility.accentColor || '#ffd166';
  ctx.fillRect(6, 6, canvas.width - 12, 10);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';

  const isLeftFac = (config.facilitySide ?? -1) < 0;

  if (isAdvance) {
    const advLabel = formatDisplayDistance(
      worldMetersToDisplayKm(config.facilityAdvanceSignOffset || 100, config)
    );
    ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(isLeftFac ? 'この先 左側路肩へ' : 'この先 右側路肩へ', 128, 46);

    ctx.font = 'bold 38px system-ui, -apple-system, sans-serif';
    ctx.fillText(facility.short, 128, 92);

    ctx.font = 'bold 21px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffe58f';
    ctx.fillText(
      isLeftFac ? `◀ ${facility.name} ${advLabel}先` : `${facility.name} ${advLabel}先 ▶`,
      128,
      130
    );
  } else {
    ctx.font = 'bold 56px system-ui, -apple-system, sans-serif';
    ctx.fillText(facility.short, 128, 82);

    ctx.font = 'bold 23px system-ui, -apple-system, sans-serif';
    ctx.fillText(facility.name, 128, 124);

    ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffe58f';
    ctx.fillText(isLeftFac ? '🅿 左車線から停車OK' : '🅿 右車線から停車OK', 128, 156);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 共通マテリアルキャッシュ（すべて軽量 MeshLambertMaterial / MeshBasicMaterial）
 */
export function createAssetCache() {
  const shadowTex = createContactShadowTexture();
  return {
    vertexLambertMat: new THREE.MeshLambertMaterial({ vertexColors: true }),
    instanceBodyMat: new THREE.MeshLambertMaterial({ color: 0xffffff }),
    shadowGeo: new THREE.PlaneGeometry(2.3, 4.4),
    shadowMat: new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
    }),
  };
}

/**
 * 自車グループ（全パーツを結合し 4 ドローコールに圧縮: 本体+足回り / テールランプ / 影 / マーカー）
 */
export function createPlayerCarModel(cache, carWidth = 1.68) {
  const length = 3.75;
  const lowerH = 0.48;
  const bodyColor = 0xef476f;
  const trimColor = 0x22262b;
  const glassColor = 0x1b2b3a;
  const tireColor = 0x141618;
  const rimColor = 0xcbd3dc;
  const headColor = 0xfff7d1;
  const plateColor = 0xf4f4f0;

  const parts = [
    {
      geo: new THREE.BoxGeometry(carWidth + 0.04, 0.22, length + 0.08),
      y: 0.31,
      color: trimColor,
    },
    {
      geo: new THREE.BoxGeometry(carWidth, lowerH, length),
      y: 0.32 + lowerH / 2,
      color: bodyColor,
    },
    {
      geo: new THREE.BoxGeometry(carWidth * 0.84, 0.46, 1.85),
      y: 0.32 + lowerH + 0.21,
      z: 0.12,
      color: glassColor,
    },
    {
      geo: new THREE.BoxGeometry(carWidth * 0.78, 0.08, 1.37),
      y: 0.32 + lowerH + 0.42,
      z: 0.12,
      color: bodyColor,
    },
    {
      geo: new THREE.BoxGeometry(carWidth * 0.88, 0.07, 0.24),
      y: 0.32 + lowerH + 0.18,
      z: length / 2 - 0.16,
      color: trimColor,
    },
    {
      geo: new THREE.BoxGeometry(0.08, 0.16, 0.12),
      x: -0.52,
      y: 0.32 + lowerH + 0.08,
      z: length / 2 - 0.16,
      color: trimColor,
    },
    {
      geo: new THREE.BoxGeometry(0.08, 0.16, 0.12),
      x: 0.52,
      y: 0.32 + lowerH + 0.08,
      z: length / 2 - 0.16,
      color: trimColor,
    },
    {
      geo: new THREE.BoxGeometry(0.38, 0.16, 0.04),
      y: 0.42,
      z: length / 2 + 0.04,
      color: plateColor,
    },
    // リアガラスの反射ハイライト帯
    {
      geo: new THREE.BoxGeometry(carWidth * 0.72, 0.07, 0.03),
      y: 0.32 + lowerH + 0.33,
      z: 1.05,
      color: 0x4b6e8a,
    },
    // マフラー2本出し
    {
      geo: new THREE.BoxGeometry(0.11, 0.08, 0.14),
      x: -0.48,
      y: 0.24,
      z: length / 2 + 0.02,
      color: rimColor,
    },
    {
      geo: new THREE.BoxGeometry(0.11, 0.08, 0.14),
      x: 0.48,
      y: 0.24,
      z: length / 2 + 0.02,
      color: rimColor,
    },
  ];

  for (const side of [-1, 1]) {
    parts.push({
      geo: new THREE.BoxGeometry(0.16, 0.1, 0.14),
      x: side * (carWidth / 2 + 0.07),
      y: 0.32 + lowerH + 0.04,
      z: -0.45,
      color: bodyColor,
    });
    parts.push({
      geo: new THREE.BoxGeometry(0.32, 0.13, 0.06),
      x: side * (carWidth * 0.33),
      y: 0.32 + lowerH * 0.45,
      z: -length / 2 - 0.02,
      color: headColor,
    });
  }

  const wheelX = carWidth / 2 - 0.04;
  const wheelZ = length * 0.31;
  for (const [wx, wz] of [
    [-wheelX, -wheelZ],
    [wheelX, -wheelZ],
    [-wheelX, wheelZ],
    [wheelX, wheelZ],
  ]) {
    parts.push({
      geo: new THREE.CylinderGeometry(0.32, 0.32, 0.24, 10),
      x: wx,
      y: 0.32,
      z: wz,
      rz: Math.PI / 2,
      color: tireColor,
    });
    parts.push({
      geo: new THREE.CylinderGeometry(0.18, 0.18, 0.255, 8),
      x: wx + Math.sign(wx) * 0.01,
      y: 0.32,
      z: wz,
      rz: Math.PI / 2,
      color: rimColor,
    });
  }

  const group = new THREE.Group();

  const shadow = new THREE.Mesh(cache.shadowGeo, cache.shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.02, 0);
  group.add(shadow);

  const mainMesh = new THREE.Mesh(
    mergePartsToGeometry(parts, true),
    cache.vertexLambertMat
  );
  mainMesh.castShadow = true;
  group.add(mainMesh);

  // テールランプ（ブレーキ時に明るく光るため独立マテリアルで1メッシュに結合）
  const brakeGeo = mergePartsToGeometry(
    [-1, 1].map((s) => ({
      geo: new THREE.BoxGeometry(0.36, 0.14, 0.07),
      x: s * (carWidth * 0.33),
      y: 0.32 + lowerH * 0.56,
      z: length / 2 + 0.02,
    })),
    false
  );
  const brakeMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  const brakeMesh = new THREE.Mesh(brakeGeo, brakeMat);
  group.add(brakeMesh);

  const marker = new THREE.Mesh(
    new THREE.ConeGeometry(0.28, 0.44, 3),
    new THREE.MeshBasicMaterial({ color: 0xffd166 })
  );
  marker.rotation.x = Math.PI;
  marker.position.set(0, 1.85, 0.12);
  group.add(marker);

  group.userData = { brakeMat, marker };
  return group;
}

/**
 * 他車アーキタイプ（sedan / suv / van）の InstancedMesh 用結合ジオメトリを生成
 * 塗装パーツ (bodyGeo) と非塗装パーツ (trimGeo) の2つを返す。
 */
export function createTrafficArchetypeGeometries(kind, carWidth = 1.68) {
  const length = kind === 'van' ? 4.0 : kind === 'suv' ? 3.9 : 3.75;
  const lowerH = kind === 'suv' ? 0.56 : kind === 'van' ? 0.62 : 0.48;

  // 塗装パーツ（InstancedMesh.setColorAt で色変え）
  const bodyParts = [
    {
      geo: new THREE.BoxGeometry(carWidth, lowerH, length),
      y: 0.32 + lowerH / 2,
    },
  ];
  if (kind === 'van') {
    bodyParts.push({
      geo: new THREE.BoxGeometry(carWidth * 0.92, 0.78, length * 0.78),
      y: 0.32 + lowerH + 0.36,
      z: 0.12,
    });
  } else {
    const cabinLen = kind === 'suv' ? 2.25 : 1.85;
    const cabinH = kind === 'suv' ? 0.52 : 0.46;
    const cabinZ = kind === 'suv' ? 0.15 : 0.12;
    bodyParts.push({
      geo: new THREE.BoxGeometry(carWidth * 0.78, 0.08, cabinLen * 0.74),
      y: 0.32 + lowerH + cabinH * 0.9,
      z: cabinZ,
    });
  }
  for (const side of [-1, 1]) {
    bodyParts.push({
      geo: new THREE.BoxGeometry(0.16, 0.1, 0.14),
      x: side * (carWidth / 2 + 0.07),
      y: 0.32 + lowerH + 0.04,
      z: -0.45,
    });
  }

  // 非塗装パーツ（バンパー・窓・タイヤ・ランプ・ナンバー）
  const trimParts = [
    {
      geo: new THREE.BoxGeometry(carWidth + 0.04, 0.22, length + 0.08),
      y: 0.31,
      color: 0x22262b,
    },
    {
      geo: new THREE.BoxGeometry(0.38, 0.16, 0.04),
      y: 0.42,
      z: length / 2 + 0.04,
      color: 0xf4f4f0,
    },
  ];

  if (kind === 'van') {
    trimParts.push({
      geo: new THREE.BoxGeometry(carWidth * 0.78, 0.44, 0.08),
      y: 0.32 + lowerH + 0.38,
      z: length * 0.45 + 0.08,
      color: 0x1b2b3a,
    });
    trimParts.push({
      geo: new THREE.BoxGeometry(carWidth * 0.94, 0.38, length * 0.56),
      y: 0.32 + lowerH + 0.4,
      z: 0.08,
      color: 0x1b2b3a,
    });
  } else {
    const cabinLen = kind === 'suv' ? 2.25 : 1.85;
    const cabinH = kind === 'suv' ? 0.52 : 0.46;
    const cabinZ = kind === 'suv' ? 0.15 : 0.12;
    trimParts.push({
      geo: new THREE.BoxGeometry(carWidth * 0.84, cabinH, cabinLen),
      y: 0.32 + lowerH + cabinH * 0.45,
      z: cabinZ,
      color: 0x1b2b3a,
    });
  }

  const wheelX = carWidth / 2 - 0.04;
  const wheelZ = length * 0.31;
  for (const [wx, wz] of [
    [-wheelX, -wheelZ],
    [wheelX, -wheelZ],
    [-wheelX, wheelZ],
    [wheelX, wheelZ],
  ]) {
    trimParts.push({
      geo: new THREE.CylinderGeometry(0.32, 0.32, 0.24, 10),
      x: wx,
      y: 0.32,
      z: wz,
      rz: Math.PI / 2,
      color: 0x141618,
    });
    trimParts.push({
      geo: new THREE.CylinderGeometry(0.18, 0.18, 0.255, 8),
      x: wx + Math.sign(wx) * 0.01,
      y: 0.32,
      z: wz,
      rz: Math.PI / 2,
      color: 0xcbd3dc,
    });
  }

  for (const s of [-1, 1]) {
    trimParts.push({
      geo: new THREE.BoxGeometry(0.36, 0.14, 0.07),
      x: s * (carWidth * 0.33),
      y: 0.32 + lowerH * 0.56,
      z: length / 2 + 0.02,
      color: 0xef3b30,
    });
    trimParts.push({
      geo: new THREE.BoxGeometry(0.32, 0.13, 0.06),
      x: s * (carWidth * 0.33),
      y: 0.32 + lowerH * 0.45,
      z: -length / 2 - 0.02,
      color: 0xfff7d1,
    });
  }

  return {
    bodyGeo: mergePartsToGeometry(bodyParts, false),
    trimGeo: mergePartsToGeometry(trimParts, true),
  };
}

/**
 * 施設タイプごとの3D建物コンプレックス（2ドローコール: 結合済み建物+舗装 / 看板面）
 * 建物の奥端で停車エリア・舗装を完全に打ち切り、通り過ぎ後に止まれそうな場所が残らないようにする。
 */
export function createFacilityComplex(facility, cache, config = CONFIG) {
  const parkX = facility.parkOffsetX || 4.8;
  const halfZ = facility.buildingHalfZ || 3.5;
  const apronCol = 0x525a63;
  const whiteLine = 0xf1f5f9;
  const bayYellow = 0xffd166;
  const wallCol = 0xf4f6f8;
  const glassCol = 0x7bc8ec;
  const poleCol = 0x2d3748;

  // 駐車エプロンは z = +(halfZ+3) .. -(halfZ+1.5) で建物の奥端にピッタリ揃える
  const apronFront = halfZ + 3;
  const apronBack = -(halfZ + 1.5);
  const apronLen = apronFront - apronBack;
  const apronCenterZ = (apronFront + apronBack) / 2;

  // 進入レーンは config.facilityStopStartDist（統一物差し 1.0表示km = 100m）からエプロン手前まで
  const approachStart = config.facilityStopStartDist || 100;
  const approachLen = Math.max(2, approachStart - apronFront);
  const approachCenterZ = (approachStart + apronFront) / 2;

  const parts = [
    { geo: new THREE.BoxGeometry(15, 0.08, apronLen), x: 7.5, y: 0.01, z: apronCenterZ, color: apronCol },
    { geo: new THREE.BoxGeometry(5.5, 0.08, approachLen), x: 2.75, y: 0.01, z: approachCenterZ, color: apronCol },
    // 進入ゾーンガイドライン（z = +approachStart から建物正面停止枠 z = 0 まで）
    { geo: new THREE.PlaneGeometry(0.28, approachStart), x: 0.35, y: 0.06, z: approachStart / 2, rx: -Math.PI / 2, color: 0x7ae582 },
    // 建物奥端の終了縁石バー（これより先には停車不可）
    { geo: new THREE.BoxGeometry(14.5, 0.14, 0.55), x: 7.5, y: 0.07, z: apronBack + 0.3, color: 0xd93834 },
    // 建物正面(z = 0)の黄色い停止枠
    { geo: new THREE.PlaneGeometry(2.8, 0.2), x: parkX, y: 0.068, z: -2.1, rx: -Math.PI / 2, color: bayYellow },
    { geo: new THREE.PlaneGeometry(2.8, 0.2), x: parkX, y: 0.068, z: 2.1, rx: -Math.PI / 2, color: bayYellow },
    { geo: new THREE.PlaneGeometry(0.2, 4.4), x: parkX + 1.4, y: 0.068, rx: -Math.PI / 2, color: bayYellow },
    // パイロン看板支柱＆板
    { geo: new THREE.CylinderGeometry(0.18, 0.22, 6.6, 8), x: 2.2, y: 3.3, z: halfZ + 1.5, color: poleCol },
    { geo: new THREE.BoxGeometry(4.2, 2.9, 0.28), x: 2.2, y: 6.5, z: halfZ + 1.5, color: 0xffffff },
  ];

  // 駐車マス白線は建物長さに合わせた範囲内のみに配置
  for (let lz = -(halfZ - 0.8); lz <= halfZ - 0.5; lz += 2.6) {
    parts.push({
      geo: new THREE.PlaneGeometry(3.4, 0.14),
      x: 4.8,
      y: 0.06,
      z: lz,
      rx: -Math.PI / 2,
      color: whiteLine,
    });
  }
  const side = config.facilitySide ?? -1;

  // 入口ガイド斜線のみ（出口側の延長斜線は置かない）
  parts.push({
    geo: new THREE.PlaneGeometry(0.35, 3.2),
    x: 0.9,
    y: 0.06,
    z: apronFront - 1.2,
    rx: -Math.PI / 2,
    rz: side < 0 ? 0.5 : -0.5,
    color: 0xf5d25d,
  });

  const depth = halfZ * 2;
  if (facility.type === 'sa') {
    parts.push(
      { geo: new THREE.BoxGeometry(7.2, 4.4, depth), x: 11.6, y: 2.2, color: wallCol },
      { geo: new THREE.BoxGeometry(8.2, 1.1, depth + 0.9), x: 11.6, y: 4.8, color: 0x2e7d4f },
      { geo: new THREE.BoxGeometry(0.2, 2.4, depth * 0.72), x: 7.95, y: 1.4, color: glassCol },
      { geo: new THREE.BoxGeometry(2.6, 0.25, depth * 0.65), x: 6.8, y: 3.1, color: 0xffd166 },
      { geo: new THREE.BoxGeometry(0.28, 2.5, 0.22), x: 7.92, y: 1.4, z: -1.4, color: poleCol },
      { geo: new THREE.BoxGeometry(0.28, 2.5, 0.22), x: 7.92, y: 1.4, z: 1.4, color: poleCol },
      { geo: new THREE.BoxGeometry(2.2, 0.7, 2.2), x: 11.6, y: 5.7, z: -1.6, color: 0x94a3b8 }
    );
  } else if (facility.type === 'conv') {
    parts.push(
      { geo: new THREE.BoxGeometry(6.0, 3.6, depth), x: 11.0, y: 1.8, color: wallCol },
      { geo: new THREE.BoxGeometry(6.3, 0.28, depth + 0.3), x: 11.0, y: 3.75, color: 0xff7b39 },
      { geo: new THREE.BoxGeometry(6.3, 0.28, depth + 0.3), x: 11.0, y: 4.03, color: 0x24a168 },
      { geo: new THREE.BoxGeometry(6.3, 0.28, depth + 0.3), x: 11.0, y: 4.31, color: 0x1f7a8c },
      { geo: new THREE.BoxGeometry(0.18, 2.3, depth * 0.72), x: 7.95, y: 1.3, color: glassCol },
      { geo: new THREE.BoxGeometry(0.24, 2.3, 0.2), x: 7.92, y: 1.3, z: -1.1, color: poleCol },
      { geo: new THREE.BoxGeometry(0.24, 2.3, 0.2), x: 7.92, y: 1.3, z: 1.1, color: poleCol }
    );
  } else if (facility.type === 'gas') {
    parts.push(
      { geo: new THREE.BoxGeometry(8.4, 0.85, depth), x: 7.8, y: 4.7, color: 0xd93834 },
      { geo: new THREE.BoxGeometry(8.5, 0.22, depth + 0.1), x: 7.8, y: 4.2, color: wallCol },
      { geo: new THREE.BoxGeometry(3.8, 3.2, depth * 0.65), x: 13.2, y: 1.6, color: wallCol },
      { geo: new THREE.BoxGeometry(0.18, 1.8, depth * 0.5), x: 11.25, y: 1.3, color: glassCol }
    );
    const pOffset = halfZ * 0.65;
    for (const [px, pz] of [
      [4.5, -pOffset],
      [4.5, pOffset],
      [11.0, -pOffset],
      [11.0, pOffset],
    ]) {
      parts.push({ geo: new THREE.BoxGeometry(0.45, 4.2, 0.45), x: px, y: 2.1, z: pz, color: 0xe2e8f0 });
    }
    for (const pz of [-halfZ * 0.48, 0, halfZ * 0.48]) {
      parts.push({ geo: new THREE.BoxGeometry(0.7, 1.5, 0.85), x: 7.8, y: 0.8, z: pz, color: 0xffffff });
      parts.push({ geo: new THREE.BoxGeometry(0.74, 0.35, 0.89), x: 7.8, y: 1.72, z: pz, color: 0xd93834 });
    }
  } else {
    parts.push(
      { geo: new THREE.BoxGeometry(5.6, 3.4, depth), x: 10.8, y: 1.7, color: wallCol },
      {
        geo: new THREE.ConeGeometry(4.2, 1.7, 4),
        x: 10.8,
        y: 4.25,
        ry: Math.PI / 4,
        sx: 1.0,
        sz: Math.max(0.85, depth / 5.4),
        color: 0x3461a8,
      },
      { geo: new THREE.BoxGeometry(0.18, 2.0, depth * 0.62), x: 7.95, y: 1.2, color: glassCol },
      { geo: new THREE.BoxGeometry(0.65, 1.8, 0.9), x: 7.95, y: 0.9, z: halfZ * 0.68, color: 0x2563eb }
    );
  }

  if (side !== 1) {
    for (const p of parts) {
      if (p.x) p.x *= side;
    }
  }

  const group = new THREE.Group();
  const buildingMesh = new THREE.Mesh(
    mergePartsToGeometry(parts, true),
    cache.vertexLambertMat
  );
  buildingMesh.castShadow = true;
  buildingMesh.receiveShadow = true;
  group.add(buildingMesh);

  const signFace = new THREE.Mesh(
    new THREE.PlaneGeometry(4.0, 2.7),
    new THREE.MeshBasicMaterial({ map: createFacilitySignTexture(facility, false, config) })
  );
  signFace.position.set(2.2 * side, 6.5, halfZ + 1.66);
  group.add(signFace);

  return group;
}

/**
 * 施設の手前予告看板（2ドローコール: 結合済み支柱+枠 / 看板面）
 */
export function createAdvanceSign(facility, cache, config = CONFIG) {
  const side = config.facilitySide ?? -1;
  const parts = [
    { geo: new THREE.CylinderGeometry(0.1, 0.1, 4.5, 6), x: 1.2 * side, y: 2.25, color: 0xb8c2cc },
    { geo: new THREE.CylinderGeometry(0.1, 0.1, 4.5, 6), x: 3.6 * side, y: 2.25, color: 0xb8c2cc },
    { geo: new THREE.BoxGeometry(4.4, 2.6, 0.2), x: 2.4 * side, y: 4.4, color: 0xeef2f5 },
  ];

  const group = new THREE.Group();
  group.add(new THREE.Mesh(mergePartsToGeometry(parts, true), cache.vertexLambertMat));

  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 2.4),
    new THREE.MeshBasicMaterial({ map: createFacilitySignTexture(facility, true, config) })
  );
  face.position.set(2.4 * side, 4.4, 0.12);
  group.add(face);

  return group;
}

/**
 * 背景建物用 InstancedMesh アセット（3種類で全背景をカバー = 3ドローコール）
 */
export function createBgBuildingAssets() {
  const aptGeo = new THREE.BoxGeometry(1, 1, 1);
  aptGeo.translate(0, 0.5, 0);
  const aptMat = new THREE.MeshLambertMaterial({ map: createWindowTexture(5, 3) });

  const houseGeo = mergePartsToGeometry(
    [
      { geo: new THREE.BoxGeometry(6.4, 4.2, 6.6), y: 2.1, color: 0xc9c2b2 },
      { geo: new THREE.ConeGeometry(5.3, 2.4, 4), y: 5.3, ry: Math.PI / 4, color: 0x6b5344 },
      { geo: new THREE.BoxGeometry(0.14, 1.5, 1.1), x: -3.22, y: 0.85, z: -1.4, color: 0x5c4738 },
      { geo: new THREE.BoxGeometry(0.14, 1.1, 1.5), x: -3.22, y: 2.2, z: 1.2, color: 0x3b4d5e },
      { geo: new THREE.BoxGeometry(0.14, 1.1, 1.5), x: 3.22, y: 2.2, z: 1.2, color: 0x3b4d5e },
    ],
    true
  );

  const hallGeo = mergePartsToGeometry(
    [
      { geo: new THREE.BoxGeometry(1, 1, 1), y: 0.5, color: 0x727b84 },
      { geo: new THREE.BoxGeometry(1.04, 0.1, 1.04), y: 1.05, color: 0x4b535c },
      { geo: new THREE.BoxGeometry(1.02, 0.18, 0.72), y: 0.62, color: 0x3b4b5c },
    ],
    true
  );

  return { aptGeo, aptMat, houseGeo, hallGeo };
}

/**
 * 路側物（pine / broad / pole）の結合済みジオメトリ（各1ドローコール）
 */
export function createRoadsideGeometry(kind) {
  if (kind === 'pole') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.CylinderGeometry(0.09, 0.13, 6.2, 6), y: 3.1, color: 0xbac3cc },
        { geo: new THREE.BoxGeometry(1.5, 0.1, 0.1), x: -0.65, y: 6.05, color: 0xbac3cc },
        { geo: new THREE.BoxGeometry(0.45, 0.12, 0.22), x: -1.3, y: 5.96, color: 0xfff3c4 },
      ],
      true
    );
  }
  if (kind === 'pine') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.CylinderGeometry(0.16, 0.24, 1.5, 6), y: 0.75, color: 0x6f4b2b },
        { geo: new THREE.ConeGeometry(1.55, 2.7, 6), y: 2.6, color: 0x3a6f36 },
        { geo: new THREE.ConeGeometry(1.15, 2.2, 6), y: 4.0, color: 0x3a6f36 },
      ],
      true
    );
  }
  return mergePartsToGeometry(
    [
      { geo: new THREE.CylinderGeometry(0.18, 0.25, 1.8, 6), y: 0.9, color: 0x6f4b2b },
      { geo: new THREE.DodecahedronGeometry(1.45, 0), y: 3.0, color: 0x4a8742 },
    ],
    true
  );
}

/**
 * 遠景の山・雲の結合済みジオメトリ（各1ドローコール）
 */
export function createMountainsGeometry() {
  const peaks = [
    [-125, -265, 68],
    [-48, -280, 52],
    [40, -275, 74],
    [130, -255, 58],
    [-195, -240, 50],
    [200, -245, 54],
  ];
  return mergePartsToGeometry(
    peaks.map(([mx, mz, ms]) => ({
      geo: new THREE.ConeGeometry(ms, ms * 0.85, 6),
      x: mx,
      y: ms * 0.36,
      z: mz,
    })),
    false
  );
}

export function createCloudsGeometry() {
  const clouds = [
    [-85, 54, -220, 24],
    [28, 62, -250, 32],
    [108, 48, -210, 20],
    [-14, 56, -195, 16],
  ];
  return mergePartsToGeometry(
    clouds.map(([cx, cy, cz, sx]) => ({
      geo: new THREE.BoxGeometry(sx, 5.5, 11),
      x: cx,
      y: cy,
      z: cz,
    })),
    false
  );
}

/**
 * 各チェックポイントの造形メモ (landmarkModel) に基づいた専用3Dジオメトリを生成する
 */
export function createLandmarkGeometryForCheckpoint(checkpoint) {
  const name = checkpoint?.landmark || '';

  const buildCastle = (wallCol, roofCol, accentCol = 0x737980, scaleMul = 1.0, goldShachi = false) => {
    const s = scaleMul;
    const parts = [
      { geo: new THREE.CylinderGeometry(6.2 * s, 8.2 * s, 3.8 * s, 4), y: 1.9 * s, ry: Math.PI / 4, color: accentCol },
      { geo: new THREE.BoxGeometry(7.2 * s, 3.0 * s, 7.2 * s), y: 5.2 * s, color: wallCol },
      { geo: new THREE.ConeGeometry(6.5 * s, 1.5 * s, 4), y: 7.4 * s, ry: Math.PI / 4, color: roofCol },
      { geo: new THREE.BoxGeometry(5.0 * s, 2.4 * s, 5.0 * s), y: 8.9 * s, color: wallCol },
      { geo: new THREE.ConeGeometry(4.6 * s, 1.3 * s, 4), y: 10.7 * s, ry: Math.PI / 4, color: roofCol },
      { geo: new THREE.BoxGeometry(3.1 * s, 2.0 * s, 3.1 * s), y: 12.1 * s, color: wallCol },
      { geo: new THREE.ConeGeometry(3.2 * s, 1.6 * s, 4), y: 13.8 * s, ry: Math.PI / 4, color: roofCol },
    ];
    if (goldShachi) {
      parts.push(
        { geo: new THREE.BoxGeometry(0.42 * s, 1.15 * s, 0.42 * s), x: -0.75 * s, y: 14.8 * s, color: 0xfacc15 },
        { geo: new THREE.BoxGeometry(0.42 * s, 1.15 * s, 0.42 * s), x: 0.75 * s, y: 14.8 * s, color: 0xfacc15 }
      );
    } else {
      parts.push({ geo: new THREE.BoxGeometry(0.4 * s, 0.9 * s, 0.4 * s), y: 14.7 * s, color: 0xf4c430 });
    }
    return mergePartsToGeometry(parts, true);
  };

  if (name === '桜島') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.PlaneGeometry(34, 24), x: -2, y: 0.08, rx: -Math.PI / 2, color: 0x2b6cb0 },
        { geo: new THREE.ConeGeometry(16, 13.5, 9), y: 6.75, color: 0x3b424c },
        { geo: new THREE.ConeGeometry(7.5, 4.5, 8), y: 11.4, color: 0x525a65 },
        { geo: new THREE.DodecahedronGeometry(2.8, 0), x: 0.4, y: 15.6, color: 0xd8e0e8 },
        { geo: new THREE.DodecahedronGeometry(3.6, 0), x: 2.2, y: 18.6, z: -1.0, color: 0xe6edf4 },
      ],
      true
    );
  }
  if (name === '熊本城') return buildCastle(0x1f242b, 0x2d353e, 0x6f757c, 1.05, false);
  if (name === '岡山城') return buildCastle(0x1a1d22, 0x252a32, 0x666c74, 1.0, true);
  if (name === '姫路城') return buildCastle(0xf8fafc, 0x334155, 0x828890, 1.28, false);
  if (name === '大阪城') return buildCastle(0xf1f5f9, 0x238662, 0x767c84, 1.1, true);
  if (name === '名古屋城') return buildCastle(0xf1f5f9, 0x2a946e, 0x757b82, 1.12, true);
  if (name === '青葉城') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.BoxGeometry(13.5, 5.2, 11.5), y: 2.6, color: 0x5f6b5a },
        { geo: new THREE.CylinderGeometry(4.8, 6.2, 2.8, 4), y: 6.4, ry: Math.PI / 4, color: 0x7c828a },
        { geo: new THREE.BoxGeometry(4.8, 2.8, 4.8), y: 9.0, color: 0xf1f5f9 },
        { geo: new THREE.ConeGeometry(4.4, 1.5, 4), y: 11.0, ry: Math.PI / 4, color: 0x2d3748 },
        { geo: new THREE.BoxGeometry(0.9, 1.8, 1.6), x: 3.8, y: 6.1, z: 1.5, color: 0x2b3137 },
      ],
      true
    );
  }
  if (name === '福岡タワー') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.CylinderGeometry(1.1, 3.2, 21, 3), y: 10.5, color: 0xc8d8e8 },
        { geo: new THREE.CylinderGeometry(1.55, 1.8, 1.8, 3), y: 15.8, color: 0x4ca6d6 },
        { geo: new THREE.CylinderGeometry(0.16, 0.4, 5.0, 6), y: 23.0, color: 0xe63946 },
      ],
      true
    );
  }
  if (name === '関門橋') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.PlaneGeometry(24, 32), y: 0.08, rx: -Math.PI / 2, color: 0x2574a9 },
        { geo: new THREE.BoxGeometry(1.1, 14.5, 1.2), x: -2.8, y: 7.25, z: -5.0, color: 0xd0d8e0 },
        { geo: new THREE.BoxGeometry(1.1, 14.5, 1.2), x: 2.8, y: 7.25, z: -5.0, color: 0xd0d8e0 },
        { geo: new THREE.BoxGeometry(6.6, 1.0, 1.0), y: 11.8, z: -5.0, color: 0xd0d8e0 },
        { geo: new THREE.BoxGeometry(1.1, 14.5, 1.2), x: -2.8, y: 7.25, z: 5.0, color: 0xd0d8e0 },
        { geo: new THREE.BoxGeometry(1.1, 14.5, 1.2), x: 2.8, y: 7.25, z: 5.0, color: 0xd0d8e0 },
        { geo: new THREE.BoxGeometry(6.6, 1.0, 1.0), y: 11.8, z: 5.0, color: 0xd0d8e0 },
        { geo: new THREE.BoxGeometry(6.0, 0.9, 22.0), y: 5.0, color: 0x475569 },
        { geo: new THREE.BoxGeometry(0.24, 0.24, 19.0), x: -2.6, y: 10.0, color: 0xe2e8f0 },
        { geo: new THREE.BoxGeometry(0.24, 0.24, 19.0), x: 2.6, y: 10.0, color: 0xe2e8f0 },
      ],
      true
    );
  }
  if (name === '原爆ドーム') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.BoxGeometry(8.6, 5.2, 6.2), y: 2.6, color: 0xc29b82 },
        { geo: new THREE.CylinderGeometry(2.6, 2.7, 2.2, 10), y: 6.2, color: 0xc9ab95 },
        { geo: new THREE.SphereGeometry(2.55, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), y: 7.3, color: 0x4ca896 },
      ],
      true
    );
  }
  if (name === '五重塔') {
    const parts = [{ geo: new THREE.BoxGeometry(6.2, 0.9, 6.2), y: 0.45, color: 0x7c828a }];
    for (let floor = 0; floor < 5; floor++) {
      const w = 3.8 - floor * 0.45;
      const rw = w + 1.8;
      const baseY = 1.6 + floor * 2.55;
      parts.push({ geo: new THREE.BoxGeometry(w, 1.55, w), y: baseY, color: 0xc93b2b });
      parts.push({ geo: new THREE.ConeGeometry(rw * 0.78, 0.9, 4), y: baseY + 1.15, ry: Math.PI / 4, color: 0x262b31 });
    }
    parts.push({ geo: new THREE.CylinderGeometry(0.14, 0.26, 3.2, 6), y: 15.2, color: 0xf4c430 });
    return mergePartsToGeometry(parts, true);
  }
  if (name === '富士山') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.ConeGeometry(28, 22, 12), y: 11, color: 0x3b4d63 },
        { geo: new THREE.ConeGeometry(13.2, 9.5, 12), y: 17.3, color: 0xf8fafc },
      ],
      true
    );
  }
  if (name === 'ランドマークタワー') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.BoxGeometry(7.2, 6.0, 7.2), y: 3.0, color: 0x64748b },
        { geo: new THREE.BoxGeometry(5.6, 12.0, 5.6), y: 12.0, color: 0x94a3b8 },
        { geo: new THREE.BoxGeometry(4.2, 7.0, 4.2), y: 21.5, color: 0xbcd0e2 },
        { geo: new THREE.BoxGeometry(2.6, 2.2, 2.6), y: 26.1, color: 0x38bdf8 },
      ],
      true
    );
  }
  if (name === 'スカイツリー') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.CylinderGeometry(1.6, 3.2, 6.0, 6), y: 3.0, color: 0x8ea4ba },
        { geo: new THREE.CylinderGeometry(0.85, 1.6, 15.0, 6), y: 13.5, color: 0xdde7f2 },
        { geo: new THREE.CylinderGeometry(2.1, 1.9, 1.4, 8), y: 17.5, color: 0x38bdf8 },
        { geo: new THREE.CylinderGeometry(1.5, 1.4, 1.0, 8), y: 21.6, color: 0x7dd3fc },
        { geo: new THREE.CylinderGeometry(0.14, 0.36, 7.5, 6), y: 25.6, color: 0xe63946 },
      ],
      true
    );
  }
  if (name === '日光東照宮') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.BoxGeometry(10.5, 0.9, 6.2), y: 0.45, color: 0x8b8f94 },
        { geo: new THREE.BoxGeometry(7.8, 3.8, 3.6), y: 2.8, color: 0xd63826 },
        { geo: new THREE.BoxGeometry(5.8, 2.2, 2.6), y: 6.4, color: 0xf8fafc },
        { geo: new THREE.ConeGeometry(6.8, 2.0, 4), y: 5.1, ry: Math.PI / 4, sx: 1.25, sz: 0.72, color: 0x262b30 },
        { geo: new THREE.ConeGeometry(5.4, 1.8, 4), y: 8.3, ry: Math.PI / 4, sx: 1.2, sz: 0.68, color: 0xf4c430 },
      ],
      true
    );
  }
  if (name === '磐梯山') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.ConeGeometry(16, 11.5, 7), y: 5.75, color: 0x4b6b53 },
        { geo: new THREE.ConeGeometry(10, 8.0, 7), x: -5.5, y: 4.0, z: 2.0, color: 0x5c7d64 },
      ],
      true
    );
  }
  if (name === '岩手山') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.ConeGeometry(12.5, 16.5, 6), y: 8.25, color: 0x4e6073 },
        { geo: new THREE.ConeGeometry(4.2, 5.2, 6), y: 14.0, color: 0xeaf1f7 },
      ],
      true
    );
  }
  if (name === 'アスパム') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.ConeGeometry(5.5, 18.0, 3), y: 9.0, ry: Math.PI / 6, color: 0x5b7f9e },
        { geo: new THREE.BoxGeometry(2.6, 5.2, 3.8), y: 2.6, color: 0x334155 },
      ],
      true
    );
  }
  if (name === '五稜郭タワー') {
    return mergePartsToGeometry(
      [
        { geo: new THREE.CylinderGeometry(8.5, 9.2, 0.7, 5), y: 0.35, color: 0x2b7cb3 },
        { geo: new THREE.CylinderGeometry(6.2, 6.8, 1.1, 5), y: 0.75, color: 0x5a8c5a },
        { geo: new THREE.CylinderGeometry(0.9, 1.5, 17.5, 5), y: 9.0, color: 0xcbd5e1 },
        { geo: new THREE.CylinderGeometry(2.6, 2.2, 1.8, 5), y: 17.8, color: 0x38bdf8 },
        { geo: new THREE.CylinderGeometry(0.15, 0.35, 3.5, 6), y: 20.2, color: 0xe63946 },
      ],
      true
    );
  }
  // 札幌・時計台（デフォルト）
  return mergePartsToGeometry(
    [
      { geo: new THREE.BoxGeometry(8.4, 4.4, 6.6), y: 2.2, color: 0xf8fafc },
      { geo: new THREE.ConeGeometry(6.6, 2.2, 4), y: 5.5, ry: Math.PI / 4, sx: 1.05, sz: 0.9, color: 0xb83b3b },
      { geo: new THREE.BoxGeometry(2.4, 4.0, 2.4), x: -1.8, y: 7.4, color: 0xf8fafc },
      { geo: new THREE.ConeGeometry(2.1, 2.0, 4), x: -1.8, y: 10.3, ry: Math.PI / 4, color: 0xb83b3b },
      { geo: new THREE.CylinderGeometry(0.75, 0.75, 0.2, 10), x: -1.8, y: 8.2, z: 1.25, rx: Math.PI / 2, color: 0xfacc15 },
    ],
    true
  );
}

/**
 * ご当地距離標・県境・ランドマーク・フェリー看板アセンブリ（2ドローコール）
 */
export function createRouteSignAssembly(cache, config = CONFIG) {
  const side = config.landmarkSide ?? 1;
  const parts = [
    { geo: new THREE.CylinderGeometry(0.1, 0.12, 5.2, 6), x: 1.4 * side, y: 2.6, color: 0xb0bac4 },
    { geo: new THREE.CylinderGeometry(0.1, 0.12, 5.2, 6), x: 3.8 * side, y: 2.6, color: 0xb0bac4 },
    { geo: new THREE.BoxGeometry(4.6, 2.5, 0.2), x: 2.6 * side, y: 4.8, color: 0xe6ecf2 },
  ];

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const group = new THREE.Group();
  group.add(new THREE.Mesh(mergePartsToGeometry(parts, true), cache.vertexLambertMat));

  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(4.4, 2.3),
    new THREE.MeshBasicMaterial({ map: texture })
  );
  face.position.set(2.6 * side, 4.8, 0.12);
  group.add(face);

  return { group, canvas, texture };
}

/**
 * ルート案内・ランドマーク看板の CanvasTexture 内容を描画・更新する
 */
export function updateRouteSignTexture(canvas, texture, { kind = 'distance', topText = '', mainText = '', subText = '' }) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  let bg = '#146c43';
  let band = '#ffd166';
  let subCol = '#d8f3dc';
  if (kind === 'prefecture') {
    bg = '#1b4965';
    band = '#62b6cb';
    subCol = '#bee9e8';
  } else if (kind === 'ferry') {
    bg = '#0369a1';
    band = '#38bdf8';
    subCol = '#e0f2fe';
  } else if (kind === 'landmark') {
    bg = '#6b4226';
    band = '#f6c453';
    subCol = '#fde68a';
  }

  ctx.fillStyle = bg;
  ctx.fillRect(6, 6, w - 12, h - 12);
  ctx.fillStyle = band;
  ctx.fillRect(6, 6, w - 12, 10);

  ctx.textAlign = 'center';
  ctx.fillStyle = band;
  ctx.font = 'bold 19px system-ui, -apple-system, sans-serif';
  ctx.fillText(topText, w / 2, 42);

  ctx.fillStyle = '#ffffff';
  const mainFontSize = mainText.length > 13 ? 20 : mainText.length > 10 ? 24 : 28;
  ctx.font = `bold ${mainFontSize}px system-ui, -apple-system, sans-serif`;
  ctx.fillText(mainText, w / 2, 86);

  ctx.fillStyle = subCol;
  ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
  ctx.fillText(subText, w / 2, 120);

  texture.needsUpdate = true;
}
