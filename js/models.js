import * as THREE from 'three';

/**
 * 道路リボンの連続テクスチャを生成する（1枚のリボンジオメトリに貼ることでチラつき・縞々ストロボを完全解消）
 * UV横方向: [左路肩 | 左白線 | 3車線(破線2本) | 右白線 | 右路肩]
 */
export function createRoadTexture(config, maxAnisotropy = 4) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  const totalW = config.laneWidth * 3 + config.roadShoulderWidth * 2;
  const shoulderRatio = config.roadShoulderWidth / totalW;
  const roadStart = shoulderRatio * 512;
  const roadEnd = (1 - shoulderRatio) * 512;
  const roadPx = roadEnd - roadStart;

  // 路肩（やや暗めのアスファルト/砂利縁）
  ctx.fillStyle = '#333940';
  ctx.fillRect(0, 0, 512, 512);

  // 本線アスファルト
  ctx.fillStyle = '#474e57';
  ctx.fillRect(roadStart, 0, roadPx, 512);

  // 微細なアスファルト粒子ノイズ（速度感が出る）
  for (let i = 0; i < 2400; i++) {
    const nx = roadStart + Math.random() * roadPx;
    const ny = Math.random() * 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(nx, ny, 2, 4);
  }

  // タイヤ跡のわずかな陰影（3車線分）
  for (let lane = 0; lane < 3; lane++) {
    const cx = roadStart + ((lane + 0.5) / 3) * roadPx;
    const lanePx = roadPx / 3;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.065)';
    ctx.fillRect(cx - lanePx * 0.24, 0, lanePx * 0.14, 512);
    ctx.fillRect(cx + lanePx * 0.1, 0, lanePx * 0.14, 512);
  }

  // 両端の白線
  ctx.fillStyle = '#eef2f5';
  ctx.fillRect(roadStart + 3, 0, 7, 512);
  ctx.fillRect(roadEnd - 10, 0, 7, 512);

  // 外側の路肩縁石（控えめな赤白/グレーではなく落ち着いた縁取り）
  ctx.fillStyle = '#5f6873';
  ctx.fillRect(0, 0, 6, 512);
  ctx.fillRect(506, 0, 6, 512);

  // 3車線を区切る黄色の破線（1タイル内に2セット配置）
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
 * 草地テクスチャ（地面の遠近感・速度感を補助）
 */
export function createGrassTexture(maxAnisotropy = 4) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#68965b';
  ctx.fillRect(0, 0, 256, 256);

  // 横方向の自然な芝生バンド
  ctx.fillStyle = '#608c54';
  ctx.fillRect(0, 0, 256, 128);

  for (let i = 0; i < 900; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(30,60,25,0.08)';
    ctx.fillRect(x, y, 3, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.anisotropy = Math.min(4, maxAnisotropy);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 背景ビル用の窓グリッドテクスチャ
 */
export function createWindowTexture(wallHex, windowHex, rows = 4, cols = 3) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = wallHex;
  ctx.fillRect(0, 0, 128, 192);

  const padX = 14;
  const padY = 16;
  const cellW = (128 - padX * 2) / cols;
  const cellH = (192 - padY * 2) / rows;
  const winW = cellW * 0.62;
  const winH = cellH * 0.56;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = padX + c * cellW + (cellW - winW) / 2;
      const y = padY + r * cellH + (cellH - winH) / 2;
      ctx.fillStyle = windowHex;
      ctx.fillRect(x, y, winW, winH);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(x + 1, y + 1, winW - 2, 3);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 車両接地用のソフトな丸影テクスチャ
 */
export function createContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.52)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.24)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

/**
 * 施設の看板テクスチャ（本体パイロン看板 / 手前予告看板）
 */
export function createFacilitySignTexture(facility, isAdvance = false) {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = isAdvance ? 192 : 220;
  const ctx = canvas.getContext('2d');

  // 縁取り付きの高速道路標識風パネル
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = facility.color || '#2e7d4f';
  ctx.fillRect(8, 8, canvas.width - 16, canvas.height - 16);

  ctx.fillStyle = facility.accentColor || '#ffd166';
  ctx.fillRect(8, 8, canvas.width - 16, 12);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';

  if (isAdvance) {
    ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('この先 右側路肩へ', 160, 56);

    ctx.font = 'bold 46px system-ui, -apple-system, sans-serif';
    ctx.fillText(facility.short, 160, 112);

    ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffe58f';
    ctx.fillText(`${facility.name} 100m先 ▶`, 160, 158);
  } else {
    ctx.font = 'bold 70px system-ui, -apple-system, sans-serif';
    ctx.fillText(facility.short, 160, 102);

    ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
    ctx.fillText(facility.name, 160, 152);

    ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffe58f';
    ctx.fillText('🅿 停車OK', 160, 190);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 共有ジオメトリ・マテリアルキャッシュ（GCスパイク防止）
 */
export function createAssetCache() {
  return {
    shadowTex: createContactShadowTexture(),
    shadowMat: null,
    glassMat: new THREE.MeshStandardMaterial({
      color: 0x1b2b3a,
      roughness: 0.18,
      metalness: 0.45,
    }),
    darkTrimMat: new THREE.MeshStandardMaterial({
      color: 0x22262b,
      roughness: 0.8,
    }),
    tireMat: new THREE.MeshStandardMaterial({
      color: 0x141618,
      roughness: 0.9,
    }),
    rimMat: new THREE.MeshStandardMaterial({
      color: 0xcbd3dc,
      roughness: 0.35,
      metalness: 0.7,
    }),
    headlightMat: new THREE.MeshBasicMaterial({ color: 0xfff7d1 }),
    plateMat: new THREE.MeshBasicMaterial({ color: 0xf4f4f0 }),
    bodyMats: new Map(),
    wheelGeo: new THREE.CylinderGeometry(0.32, 0.32, 0.24, 14),
    rimGeo: new THREE.CylinderGeometry(0.18, 0.18, 0.255, 10),
    shadowGeo: new THREE.PlaneGeometry(2.3, 4.4),
  };
}

function getBodyMaterial(cache, color) {
  if (!cache.bodyMats.has(color)) {
    cache.bodyMats.set(
      color,
      new THREE.MeshStandardMaterial({
        color,
        roughness: 0.36,
        metalness: 0.25,
      })
    );
  }
  return cache.bodyMats.get(color);
}

/**
 * 立体感のある車両モデルを生成（自車スポーツハッチバック / セダン / SUV / 商用バン）
 * 進行方向は Three.js の -Z（背面が +Z 側に見える）
 */
export function createCarModel(kind, color, isPlayer, cache, carWidth = 1.68) {
  const group = new THREE.Group();
  const bodyMat = getBodyMaterial(cache, color);

  if (!cache.shadowMat) {
    cache.shadowMat = new THREE.MeshBasicMaterial({
      map: cache.shadowTex,
      transparent: true,
      depthWrite: false,
    });
  }

  // 接地シャドウ
  const shadow = new THREE.Mesh(cache.shadowGeo, cache.shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.02, 0);
  group.add(shadow);

  const length = kind === 'van' ? 4.0 : kind === 'suv' ? 3.9 : 3.75;
  const lowerH = kind === 'suv' ? 0.56 : kind === 'van' ? 0.62 : 0.48;

  // バンパー・アンダーボディ
  const bumper = new THREE.Mesh(
    new THREE.BoxGeometry(carWidth + 0.04, 0.22, length + 0.08),
    cache.darkTrimMat
  );
  bumper.position.set(0, 0.31, 0);
  group.add(bumper);

  // メインボディ
  const lowerBody = new THREE.Mesh(
    new THREE.BoxGeometry(carWidth, lowerH, length),
    bodyMat
  );
  lowerBody.position.set(0, 0.32 + lowerH / 2, 0);
  group.add(lowerBody);

  // キャビン（車種ごとに形状を変える）
  if (kind === 'van') {
    const roofBox = new THREE.Mesh(
      new THREE.BoxGeometry(carWidth * 0.92, 0.78, length * 0.78),
      bodyMat
    );
    roofBox.position.set(0, 0.32 + lowerH + 0.36, 0.12);
    group.add(roofBox);

    const rearGlass = new THREE.Mesh(
      new THREE.BoxGeometry(carWidth * 0.78, 0.44, 0.08),
      cache.glassMat
    );
    rearGlass.position.set(0, 0.32 + lowerH + 0.38, length * 0.45 + 0.08);
    group.add(rearGlass);

    const sideGlass = new THREE.Mesh(
      new THREE.BoxGeometry(carWidth * 0.94, 0.38, length * 0.56),
      cache.glassMat
    );
    sideGlass.position.set(0, 0.32 + lowerH + 0.4, 0.08);
    group.add(sideGlass);
  } else {
    const cabinLen = kind === 'suv' ? 2.25 : 1.85;
    const cabinH = kind === 'suv' ? 0.52 : 0.46;
    const cabinZ = kind === 'suv' ? 0.15 : 0.12;

    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(carWidth * 0.84, cabinH, cabinLen),
      cache.glassMat
    );
    cabin.position.set(0, 0.32 + lowerH + cabinH * 0.45, cabinZ);
    group.add(cabin);

    // ルーフパネル（同色）
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(carWidth * 0.78, 0.08, cabinLen * 0.74),
      bodyMat
    );
    roof.position.set(0, 0.32 + lowerH + cabinH * 0.9, cabinZ);
    group.add(roof);

    // スポイラー（自車のみ）
    if (isPlayer) {
      const spoiler = new THREE.Mesh(
        new THREE.BoxGeometry(carWidth * 0.88, 0.07, 0.24),
        cache.darkTrimMat
      );
      spoiler.position.set(0, 0.32 + lowerH + 0.18, length / 2 - 0.16);
      group.add(spoiler);

      for (const sx of [-0.52, 0.52]) {
        const strut = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 0.16, 0.12),
          cache.darkTrimMat
        );
        strut.position.set(sx, 0.32 + lowerH + 0.08, length / 2 - 0.16);
        group.add(strut);
      }
    }
  }

  // サイドミラー
  for (const side of [-1, 1]) {
    const mirror = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.1, 0.14),
      bodyMat
    );
    mirror.position.set(
      side * (carWidth / 2 + 0.07),
      0.32 + lowerH + 0.04,
      -0.45
    );
    group.add(mirror);
  }

  // ホイール4輪 + アルミホイール
  const wheelX = carWidth / 2 - 0.04;
  const wheelZ = length * 0.31;
  for (const [wx, wz] of [
    [-wheelX, -wheelZ],
    [wheelX, -wheelZ],
    [-wheelX, wheelZ],
    [wheelX, wheelZ],
  ]) {
    const tire = new THREE.Mesh(cache.wheelGeo, cache.tireMat);
    tire.rotation.z = Math.PI / 2;
    tire.position.set(wx, 0.32, wz);
    group.add(tire);

    const rim = new THREE.Mesh(cache.rimGeo, cache.rimMat);
    rim.rotation.z = Math.PI / 2;
    rim.position.set(wx + Math.sign(wx) * 0.01, 0.32, wz);
    group.add(rim);
  }

  // テールランプ（後続視点で一番よく見える部位：ブレーキ時に明るく光る）
  const brakeMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xaa1111,
    emissiveIntensity: isPlayer ? 0.9 : 0.7,
    roughness: 0.25,
  });
  for (const s of [-1, 1]) {
    const tail = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.14, 0.07),
      brakeMat
    );
    tail.position.set(s * (carWidth * 0.33), 0.32 + lowerH * 0.56, length / 2 + 0.02);
    group.add(tail);

    // フロントヘッドライト（前方側 -Z）
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.13, 0.06),
      cache.headlightMat
    );
    head.position.set(s * (carWidth * 0.33), 0.32 + lowerH * 0.45, -length / 2 - 0.02);
    group.add(head);
  }

  // ナンバープレート
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.16, 0.04),
    cache.plateMat
  );
  plate.position.set(0, 0.42, length / 2 + 0.04);
  group.add(plate);

  // 自車マーカー（視認用シェブロン）
  let marker = null;
  if (isPlayer) {
    marker = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.44, 3),
      new THREE.MeshBasicMaterial({ color: 0xffd166 })
    );
    marker.rotation.x = Math.PI;
    marker.position.set(0, 1.85, 0.12);
    group.add(marker);
  }

  group.userData = { brakeMat, marker, isPlayer };
  return group;
}

/**
 * 施設タイプごとの3D建物コンプレックス（駐車エプロン＋建物＋大型パイロン看板）
 * ローカル座標: x=0 が道路右端。施設建物・駐車場は +X（道路の右側）へ展開する。
 */
export function createFacilityComplex(facility) {
  const group = new THREE.Group();

  // 1. 路肩引き込み駐車場（舗装エプロン + 白線枠 + 減速アプローチレーン + 合流レーン）
  const apronMat = new THREE.MeshLambertMaterial({ color: 0x525a63 });
  const apron = new THREE.Mesh(new THREE.BoxGeometry(15, 0.08, 34), apronMat);
  apron.position.set(7.5, 0.01, 0);
  group.add(apron);

  // 手前(z = +17〜+62)からの減速・進入レーン
  const approachLane = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.08, 45), apronMat);
  approachLane.position.set(2.75, 0.01, 39.5);
  group.add(approachLane);

  // 先方(z = -17〜-58)への本線合流レーン
  const exitLane = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.08, 41), apronMat);
  exitLane.position.set(2.75, 0.01, -37.5);
  group.add(exitLane);

  // 建物前の自車停止マス（黄色い停車枠）
  const parkX = facility.parkOffsetX || 4.8;
  const bayMat = new THREE.MeshBasicMaterial({ color: 0xffd166 });
  for (const bz of [-2.4, 2.4]) {
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.18), bayMat);
    bar.rotation.x = -Math.PI / 2;
    bar.position.set(parkX, 0.065, bz);
    group.add(bar);
  }
  const frontStopBar = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 4.9), bayMat);
  frontStopBar.rotation.x = -Math.PI / 2;
  frontStopBar.position.set(parkX + 1.3, 0.065, 0);
  group.add(frontStopBar);

  const lineMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f9 });
  for (const lz of [-11, -5.5, 0, 5.5, 11]) {
    const slot = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.14), lineMat);
    slot.rotation.x = -Math.PI / 2;
    slot.position.set(4.8, 0.06, lz);
    group.add(slot);
  }

  // 進入・合流の黄斜線ガイド
  const guideMat = new THREE.MeshBasicMaterial({ color: 0xf5d25d });
  for (const gz of [-15.5, 15.5]) {
    const guide = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 3.2), guideMat);
    guide.rotation.x = -Math.PI / 2;
    guide.rotation.z = gz < 0 ? 0.5 : -0.5;
    guide.position.set(0.9, 0.06, gz);
    group.add(guide);
  }

  // 共通マテリアル
  const wallWhite = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.75 });
  const glassGlow = new THREE.MeshStandardMaterial({
    color: 0x9be2ff,
    emissive: 0x3b7ea1,
    emissiveIntensity: 0.55,
    roughness: 0.2,
  });
  const darkRoof = new THREE.MeshStandardMaterial({ color: 0x2d3748, roughness: 0.65 });

  // 2. 施設タイプごとの建物本体
  if (facility.type === 'sa') {
    // SA: 横長の大型休憩棟 + 切妻風屋根 + エントランス庇 + 自販機コーナー
    const hall = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.4, 20), wallWhite);
    hall.position.set(11.6, 2.2, 0);
    group.add(hall);

    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(8.2, 1.1, 21),
      new THREE.MeshStandardMaterial({ color: 0x2e7d4f, roughness: 0.55 })
    );
    roof.position.set(11.6, 4.8, 0);
    group.add(roof);

    const storefront = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.4, 14), glassGlow);
    storefront.position.set(7.95, 1.4, 0);
    group.add(storefront);

    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.25, 12),
      new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.45 })
    );
    canopy.position.set(6.8, 3.1, 0);
    group.add(canopy);
  } else if (facility.type === 'conv') {
    // コンビニ: 白い店舗 + トリコロール屋根帯 + 明るいガラス前面
    const store = new THREE.Mesh(new THREE.BoxGeometry(6.0, 3.6, 13), wallWhite);
    store.position.set(11.0, 1.8, 0);
    group.add(store);

    const fasciaMat = [0xff7b39, 0x24a168, 0x1f7a8c];
    fasciaMat.forEach((col, idx) => {
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(6.3, 0.28, 13.3),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.45 })
      );
      band.position.set(11.0, 3.75 + idx * 0.28, 0);
      group.add(band);
    });

    const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.3, 9.6), glassGlow);
    frontGlass.position.set(7.95, 1.3, 0);
    group.add(frontGlass);
  } else if (facility.type === 'gas') {
    // ガソリンスタンド: 赤いキャノピー屋根 + 柱4本 + 給油機3基 + 管理棟
    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(8.4, 0.85, 16),
      new THREE.MeshStandardMaterial({ color: 0xd93834, roughness: 0.42 })
    );
    canopy.position.set(7.8, 4.7, 0);
    group.add(canopy);

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(8.5, 0.22, 16.1),
      wallWhite
    );
    trim.position.set(7.8, 4.2, 0);
    group.add(trim);

    const pillarMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5 });
    for (const [px, pz] of [
      [4.5, -5.5],
      [4.5, 5.5],
      [11.0, -5.5],
      [11.0, 5.5],
    ]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 4.2, 0.45), pillarMat);
      pillar.position.set(px, 2.1, pz);
      group.add(pillar);
    }

    // 給油機島
    const pumpMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
    const pumpHeadMat = new THREE.MeshStandardMaterial({ color: 0xd93834, roughness: 0.4 });
    for (const pz of [-4.2, 0, 4.2]) {
      const pump = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.5, 0.9), pumpMat);
      pump.position.set(7.8, 0.8, pz);
      group.add(pump);

      const pumpTop = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.35, 0.94), pumpHeadMat);
      pumpTop.position.set(7.8, 1.72, pz);
      group.add(pumpTop);
    }

    // 奥のオフィス棟
    const office = new THREE.Mesh(new THREE.BoxGeometry(3.8, 3.2, 8.5), wallWhite);
    office.position.set(13.2, 1.6, 0);
    group.add(office);

    const officeGlass = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.8, 6.2), glassGlow);
    officeGlass.position.set(11.25, 1.3, 0);
    group.add(officeGlass);
  } else {
    // PA: モダンな青スレート屋根の小休憩棟 + ウッド調柱 + 自販機
    const booth = new THREE.Mesh(new THREE.BoxGeometry(5.6, 3.4, 12), wallWhite);
    booth.position.set(10.8, 1.7, 0);
    group.add(booth);

    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(7.2, 1.8, 4),
      new THREE.MeshStandardMaterial({ color: 0x3461a8, roughness: 0.55 })
    );
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(0.75, 1, 1.45);
    roof.position.set(10.8, 4.3, 0);
    group.add(roof);

    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.0, 7.0), glassGlow);
    glass.position.set(7.95, 1.2, 0);
    group.add(glass);
  }

  // 3. 建物手前の高いパイロン看板（遠方からでも施設種別がすぐ分かる）
  const signTex = createFacilitySignTexture(facility, false);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 6.6, 8), darkRoof);
  pole.position.set(2.2, 3.3, 12.5);
  group.add(pole);

  const signBoard = new THREE.Mesh(
    new THREE.BoxGeometry(4.2, 2.9, 0.28),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 })
  );
  signBoard.position.set(2.2, 6.5, 12.5);
  group.add(signBoard);

  const signFace = new THREE.Mesh(
    new THREE.PlaneGeometry(4.0, 2.7),
    new THREE.MeshBasicMaterial({ map: signTex })
  );
  // プレイヤーが -Z 方向に向かって走るので看板面は +Z（手前）を向く
  signFace.position.set(2.2, 6.5, 12.66);
  group.add(signFace);

  return group;
}

/**
 * 施設の115m手前に立てる道路標識タイプの予告看板
 */
export function createAdvanceSign(facility) {
  const group = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xb8c2cc, roughness: 0.5, metalness: 0.4 });
  for (const px of [1.2, 3.6]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 4.5, 8), poleMat);
    pole.position.set(px, 2.25, 0);
    group.add(pole);
  }

  const board = new THREE.Mesh(
    new THREE.BoxGeometry(4.4, 2.6, 0.2),
    new THREE.MeshStandardMaterial({ color: 0xeef2f5, roughness: 0.5 })
  );
  board.position.set(2.4, 4.4, 0);
  group.add(board);

  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 2.4),
    new THREE.MeshBasicMaterial({ map: createFacilitySignTexture(facility, true) })
  );
  face.position.set(2.4, 4.4, 0.12);
  group.add(face);

  return group;
}

/**
 * 背景ビル・民家・商店・倉庫（施設と混同しない落ち着いた配色＆看板なし）
 */
export function createBackgroundBuilding(variant, cache) {
  if (!cache.bgAssets) {
    cache.bgAssets = {
      aptWallMat: new THREE.MeshStandardMaterial({
        map: createWindowTexture('#687482', '#394654', 5, 3),
        roughness: 0.85,
      }),
      aptWallMat2: new THREE.MeshStandardMaterial({
        map: createWindowTexture('#7c766e', '#3e4852', 4, 3),
        roughness: 0.85,
      }),
      houseWallMat: new THREE.MeshStandardMaterial({ color: 0xc9c2b2, roughness: 0.85 }),
      houseRoofMat: new THREE.MeshStandardMaterial({ color: 0x6b5344, roughness: 0.8 }),
      shopWallMat: new THREE.MeshStandardMaterial({
        map: createWindowTexture('#8a8377', '#424c56', 2, 3),
        roughness: 0.85,
      }),
      shopAwningMat: new THREE.MeshStandardMaterial({ color: 0x5c6f7e, roughness: 0.75 }),
      warehouseMat: new THREE.MeshStandardMaterial({ color: 0x6f7780, roughness: 0.85 }),
      roofCapMat: new THREE.MeshStandardMaterial({ color: 0x4b535c, roughness: 0.8 }),
    };
  }
  const a = cache.bgAssets;
  const g = new THREE.Group();

  if (variant === 0) {
    // 中層マンション・オフィスビル
    const w = 7.5;
    const h = 13.5;
    const d = 8.5;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), a.aptWallMat);
    body.position.y = h / 2;
    g.add(body);

    const pent = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.5, 3.2), a.roofCapMat);
    pent.position.set(0.6, h + 0.75, 0);
    g.add(pent);
  } else if (variant === 1) {
    // 別色の中高層ビル
    const w = 6.8;
    const h = 10.5;
    const d = 7.8;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), a.aptWallMat2);
    body.position.y = h / 2;
    g.add(body);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.5, d + 0.3), a.roofCapMat);
    trim.position.y = h + 0.25;
    g.add(trim);
  } else if (variant === 2) {
    // 郊外の住宅
    const w = 6.4;
    const h = 4.2;
    const d = 6.6;
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), a.houseWallMat);
    base.position.y = h / 2;
    g.add(base);

    const roof = new THREE.Mesh(new THREE.ConeGeometry(5.3, 2.4, 4), a.houseRoofMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = h + 1.1;
    g.add(roof);
  } else if (variant === 3) {
    // 落ち着いた街の店舗（2階建て）
    const w = 6.5;
    const h = 6.4;
    const d = 7.2;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), a.shopWallMat);
    body.position.y = h / 2;
    g.add(body);

    const awning = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.35, d + 0.2), a.shopAwningMat);
    awning.position.set(-w / 2 - 0.5, 2.7, 0);
    g.add(awning);
  } else {
    // 低層の倉庫・工場
    const w = 9.0;
    const h = 5.4;
    const d = 12.0;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), a.warehouseMat);
    body.position.y = h / 2;
    g.add(body);

    const ridge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.6, d + 0.4), a.roofCapMat);
    ridge.position.y = h + 0.3;
    g.add(ridge);
  }

  return g;
}

/**
 * 路側の木・街灯
 */
export function createRoadsideProp(kind, cache) {
  if (!cache.propAssets) {
    cache.propAssets = {
      trunkMat: new THREE.MeshStandardMaterial({ color: 0x6f4b2b, roughness: 0.9 }),
      pineMat: new THREE.MeshStandardMaterial({ color: 0x3a6f36, roughness: 0.85 }),
      broadMat: new THREE.MeshStandardMaterial({ color: 0x4a8742, roughness: 0.85 }),
      poleMat: new THREE.MeshStandardMaterial({ color: 0xbac3cc, roughness: 0.45, metalness: 0.5 }),
      bulbMat: new THREE.MeshBasicMaterial({ color: 0xfff3c4 }),
    };
  }
  const a = cache.propAssets;
  const g = new THREE.Group();

  if (kind === 'pole') {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 6.2, 6), a.poleMat);
    pole.position.y = 3.1;
    g.add(pole);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.1, 0.1), a.poleMat);
    arm.position.set(-0.65, 6.05, 0);
    g.add(arm);

    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.12, 0.22), a.bulbMat);
    lamp.position.set(-1.3, 5.96, 0);
    g.add(lamp);
  } else if (kind === 'pine') {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 1.5, 6), a.trunkMat);
    trunk.position.y = 0.75;
    const cone1 = new THREE.Mesh(new THREE.ConeGeometry(1.55, 2.7, 7), a.pineMat);
    cone1.position.y = 2.6;
    const cone2 = new THREE.Mesh(new THREE.ConeGeometry(1.15, 2.2, 7), a.pineMat);
    cone2.position.y = 4.0;
    g.add(trunk, cone1, cone2);
  } else {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 1.8, 6), a.trunkMat);
    trunk.position.y = 0.9;
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(1.45, 0), a.broadMat);
    crown.position.y = 3.0;
    g.add(trunk, crown);
  }

  return g;
}
