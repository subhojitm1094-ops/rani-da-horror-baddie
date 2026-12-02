import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { Jimp } from 'jimp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';

const OUT_DIR = '/storage/emulated/0/Alarms/rani-da-horror-baddie/public/assets/models';
fs.mkdirSync(OUT_DIR, { recursive: true });

const GLB_SOURCES = [
  {
    src: '/data/user/0/ai.antigem/files/home/.antigem/uploads/719a4152acb74bf0/landscape_forest__mountains.glb',
    out: 'landscape.glb',
    maxTex: 1024,
    mergeStatic: true,
    simplifyRatio: 1.0,
  },
  {
    src: '/data/user/0/ai.antigem/files/home/.antigem/uploads/3899194f8a464528/birch_tree.glb',
    out: 'birch_tree.glb',
    maxTex: 1024,
    mergeStatic: true,
    simplifyRatio: 1.0,
  },
  {
    src: '/data/user/0/ai.antigem/files/home/.antigem/uploads/d19c2a2bb7c94674/tropical_palm_tree.glb',
    out: 'tropical_palm_tree.glb',
    maxTex: 1024,
    mergeStatic: true,
    simplifyRatio: 1.0,
  },
  {
    src: '/data/user/0/ai.antigem/files/home/.antigem/uploads/404a4d315b484f9b/tent_military.glb',
    out: 'tent_military.glb',
    maxTex: 1024,
    mergeStatic: true,
    simplifyRatio: 1.0,
  },
  {
    src: '/data/user/0/ai.antigem/files/home/.antigem/uploads/a43ac60d4fca471c/bonfire.glb',
    out: 'bonfire.glb',
    maxTex: 512,
    mergeStatic: true,
    simplifyRatio: 1.0,
  },
  {
    src: '/data/user/0/ai.antigem/files/home/.antigem/uploads/e69916c28f9246d7/medkit.glb',
    out: 'medkit.glb',
    maxTex: 512,
    mergeStatic: true,
    simplifyRatio: 1.0,
  },
  {
    src: '/data/user/0/ai.antigem/files/home/.antigem/uploads/c5882f4f478c4c56/old_metal_jarry_can._fuel_canister.glb',
    out: 'fuel_canister.glb',
    maxTex: 512,
    mergeStatic: true,
    simplifyRatio: 1.0,
  },
  {
    src: '/data/user/0/ai.antigem/files/home/.antigem/uploads/fe8ca3a839dd49fd/simple_flashlight_game-ready.glb',
    out: 'flashlight.glb',
    maxTex: 512,
    mergeStatic: true,
    simplifyRatio: 1.0,
  },
  {
    src: '/data/user/0/ai.antigem/files/home/.antigem/uploads/e7f0c999ff7542f2/sport_waterbottle.glb',
    out: 'waterbottle.glb',
    maxTex: 512,
    mergeStatic: false,
    simplifyRatio: 1.0,
  },
  {
    src: '/data/user/0/ai.antigem/files/home/.antigem/uploads/8bf8f4b62564430e/bat_attack.glb',
    out: 'bat_attack.glb',
    maxTex: 512,
    mergeStatic: false,
    simplifyRatio: 1.0,
  },
];

const FBX_RANI_SRC = '/data/user/0/ai.antigem/files/home/.antigem/uploads/a281724069be4bf6/Rani+blend.fbx';

function hasAlphaChannel(jimpImg) {
  const { data } = jimpImg.bitmap;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 245) return true;
  }
  return false;
}

async function optimizeTextures(doc, maxDim) {
  const textures = doc.getRoot().listTextures();
  for (const tex of textures) {
    const raw = tex.getImage();
    if (!raw || raw.byteLength === 0) continue;
    try {
      const img = await Jimp.read(Buffer.from(raw));
      const w = img.width;
      const h = img.height;
      const maxSide = Math.max(w, h);
      if (maxSide > maxDim) {
        const scale = maxDim / maxSide;
        const nw = Math.max(32, Math.round(w * scale));
        const nh = Math.max(32, Math.round(h * scale));
        img.resize({ w: nw, h: nh });
      }
      const alpha = hasAlphaChannel(img);
      let outBuf;
      let outMime;
      if (!alpha) {
        outBuf = await img.getBuffer('image/jpeg', { quality: 84 });
        outMime = 'image/jpeg';
      } else {
        outBuf = await img.getBuffer('image/png');
        outMime = 'image/png';
      }
      if (outBuf.byteLength < raw.byteLength || maxSide > maxDim) {
        tex.setImage(new Uint8Array(outBuf));
        tex.setMimeType(outMime);
      }
    } catch (err) {
      console.warn(`  [warn] texture resize failed (${tex.getName()}):`, err.message);
    }
  }
}

function getWorldMatrix(node) {
  const chain = [];
  let cur = node;
  while (cur && typeof cur.getMatrix === 'function') {
    chain.push(cur);
    cur = cur.getParentNode ? cur.getParentNode() : null;
  }
  const mat = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  for (let i = chain.length - 1; i >= 0; i--) {
    local.fromArray(chain[i].getMatrix());
    mat.multiply(local);
  }
  return mat;
}

function mergeStaticByMaterial(doc) {
  const root = doc.getRoot();
  if (root.listAnimations().length > 0 || root.listSkins().length > 0) return;

  const scene = root.getDefaultScene() || root.listScenes()[0];
  if (!scene) return;

  const groups = new Map(); // material -> array of { prim, worldMat }
  const nodesToClear = [];

  function walk(node) {
    nodesToClear.push(node);
    const mesh = node.getMesh();
    if (mesh) {
      const worldMat = getWorldMatrix(node);
      for (const prim of mesh.listPrimitives()) {
        if (prim.getMode() !== 4) continue; // TRIANGLES only
        const pos = prim.getAttribute('POSITION');
        if (!pos) continue;
        const matKey = prim.getMaterial() || null;
        if (!groups.has(matKey)) groups.set(matKey, []);
        groups.get(matKey).push({ prim, worldMat });
      }
    }
    for (const child of node.listChildren()) walk(child);
  }

  for (const child of scene.listChildren()) walk(child);
  if (groups.size === 0) return;

  const totalPrimsBefore = Array.from(groups.values()).reduce((a, b) => a + b.length, 0);
  if (totalPrimsBefore <= groups.size * 2) return; // already compact

  const buffer = root.listBuffers()[0] || doc.createBuffer('main');
  const mergedMesh = doc.createMesh('MergedWorld');
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  for (const [material, entries] of groups.entries()) {
    let totalVerts = 0;
    let totalIndices = 0;
    let hasNorm = true;
    let hasUv = true;

    for (const { prim } of entries) {
      const posAcc = prim.getAttribute('POSITION');
      const vCount = posAcc.getCount();
      totalVerts += vCount;
      const idxAcc = prim.getIndices();
      totalIndices += idxAcc ? idxAcc.getCount() : vCount;
      if (!prim.getAttribute('NORMAL')) hasNorm = false;
      if (!prim.getAttribute('TEXCOORD_0')) hasUv = false;
    }

    const outPos = new Float32Array(totalVerts * 3);
    const outNorm = hasNorm ? new Float32Array(totalVerts * 3) : null;
    const outUv = hasUv ? new Float32Array(totalVerts * 2) : null;
    const outIdx = new Uint32Array(totalIndices);

    let vOff = 0;
    let iOff = 0;

    for (const { prim, worldMat } of entries) {
      const posAcc = prim.getAttribute('POSITION');
      const normAcc = hasNorm ? prim.getAttribute('NORMAL') : null;
      const uvAcc = hasUv ? prim.getAttribute('TEXCOORD_0') : null;
      const idxAcc = prim.getIndices();
      const vCount = posAcc.getCount();

      normalMat.getNormalMatrix(worldMat);

      for (let i = 0; i < vCount; i++) {
        posAcc.getElement(i, tmp3);
        v.set(tmp3[0], tmp3[1], tmp3[2]).applyMatrix4(worldMat);
        const o3 = (vOff + i) * 3;
        outPos[o3] = v.x;
        outPos[o3 + 1] = v.y;
        outPos[o3 + 2] = v.z;

        if (outNorm && normAcc) {
          normAcc.getElement(i, tmp3);
          n.set(tmp3[0], tmp3[1], tmp3[2]).applyMatrix3(normalMat).normalize();
          outNorm[o3] = n.x;
          outNorm[o3 + 1] = n.y;
          outNorm[o3 + 2] = n.z;
        }
        if (outUv && uvAcc) {
          uvAcc.getElement(i, tmp2);
          const o2 = (vOff + i) * 2;
          outUv[o2] = tmp2[0];
          outUv[o2 + 1] = tmp2[1];
        }
      }

      if (idxAcc) {
        const iCount = idxAcc.getCount();
        for (let i = 0; i < iCount; i++) {
          outIdx[iOff + i] = idxAcc.getScalar(i) + vOff;
        }
        iOff += iCount;
      } else {
        for (let i = 0; i < vCount; i++) {
          outIdx[iOff + i] = vOff + i;
        }
        iOff += vCount;
      }
      vOff += vCount;
    }

    const prim = doc.createPrimitive();
    if (material) prim.setMaterial(material);
    prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(outPos).setBuffer(buffer));
    if (outNorm) prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(outNorm).setBuffer(buffer));
    if (outUv) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(outUv).setBuffer(buffer));
    const idxArray = totalVerts < 65535 ? new Uint16Array(outIdx) : outIdx;
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(idxArray).setBuffer(buffer));
    mergedMesh.addPrimitive(prim);
  }

  // Clear old nodes/meshes and attach single merged node
  const oldMeshes = root.listMeshes().filter((m) => m !== mergedMesh);
  for (const node of nodesToClear) node.dispose();
  for (const m of oldMeshes) m.dispose();

  const mergedNode = doc.createNode('MergedRoot').setMesh(mergedMesh);
  scene.addChild(mergedNode);
  console.log(`  Merged ${totalPrimsBefore} primitives -> ${mergedMesh.listPrimitives().length} draw calls`);
}

const tmp3 = [0, 0, 0];
const tmp2 = [0, 0];

function simplifyDoc(doc, ratio) {
  if (ratio >= 0.99) return;
  const root = doc.getRoot();
  if (root.listSkins().length > 0 || root.listAnimations().length > 0) return;

  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4) continue;
      const posAcc = prim.getAttribute('POSITION');
      const idxAcc = prim.getIndices();
      if (!posAcc || !idxAcc) continue;
      const idxCount = idxAcc.getCount();
      if (idxCount < 600) continue;

      const posArr = new Float32Array(posAcc.getCount() * 3);
      for (let i = 0; i < posAcc.getCount(); i++) {
        posAcc.getElement(i, tmp3);
        posArr[i * 3] = tmp3[0];
        posArr[i * 3 + 1] = tmp3[1];
        posArr[i * 3 + 2] = tmp3[2];
      }
      const idxArr = new Uint32Array(idxCount);
      for (let i = 0; i < idxCount; i++) idxArr[i] = idxAcc.getScalar(i);

      const targetCount = Math.max(300, Math.floor((idxCount * ratio) / 3) * 3);
      const [dst] = MeshoptSimplifier.simplify(idxArr, posArr, 3, targetCount, 0.02);
      if (dst.length > 0 && dst.length < idxCount) {
        const finalArr = posAcc.getCount() < 65535 ? new Uint16Array(dst) : new Uint32Array(dst);
        idxAcc.setArray(finalArr);
      }
    }
  }
}

function pruneUnused(doc) {
  const root = doc.getRoot();
  const usedAccessors = new Set();
  const usedMaterials = new Set();
  const usedTextures = new Set();

  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (prim.getIndices()) usedAccessors.add(prim.getIndices());
      for (const attr of prim.listAttributes()) usedAccessors.add(attr);
      const mat = prim.getMaterial();
      if (mat) usedMaterials.add(mat);
    }
  }
  for (const skin of root.listSkins()) {
    if (skin.getInverseBindMatrices()) usedAccessors.add(skin.getInverseBindMatrices());
  }
  for (const anim of root.listAnimations()) {
    for (const sampler of anim.listSamplers()) {
      if (sampler.getInput()) usedAccessors.add(sampler.getInput());
      if (sampler.getOutput()) usedAccessors.add(sampler.getOutput());
    }
  }
  for (const acc of root.listAccessors()) {
    if (!usedAccessors.has(acc)) acc.dispose();
  }
  for (const mat of root.listMaterials()) {
    if (!usedMaterials.has(mat)) mat.dispose();
  }
}

async function optimizeGlb(io, item) {
  const srcSize = fs.statSync(item.src).size;
  console.log(`\nOptimizing ${path.basename(item.src)} (${(srcSize / 1e6).toFixed(2)} MB) -> ${item.out}`);
  const doc = await io.read(item.src);

  await optimizeTextures(doc, item.maxTex);
  if (item.mergeStatic) mergeStaticByMaterial(doc);
  simplifyDoc(doc, item.simplifyRatio);
  pruneUnused(doc);

  const outPath = path.join(OUT_DIR, item.out);
  await io.write(outPath, doc);
  const outSize = fs.statSync(outPath).size;
  console.log(`  Done: ${(outSize / 1e6).toFixed(2)} MB (${((1 - outSize / srcSize) * 100).toFixed(1)}% smaller)`);
}

async function convertRaniFbx(io) {
  const srcSize = fs.statSync(FBX_RANI_SRC).size;
  console.log(`\nConverting Rani+blend.fbx (${(srcSize / 1e6).toFixed(2)} MB) -> rani.glb`);

  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  if (typeof globalThis.document === 'undefined') {
    globalThis.document = {
      createElementNS: (_ns, tag) => ({ tagName: tag, style: {} }),
      createElement: (tag) => ({ tagName: tag, style: {}, getContext: () => null }),
    };
  }
  if (typeof globalThis.FileReader === 'undefined') {
    globalThis.FileReader = class FileReader {
      readAsArrayBuffer(blob) {
        blob.arrayBuffer().then((buf) => {
          this.result = buf;
          if (this.onloadend) this.onloadend({ target: this });
          if (this.onload) this.onload({ target: this });
        });
      }
      readAsDataURL(blob) {
        blob.arrayBuffer().then((buf) => {
          const b64 = Buffer.from(buf).toString('base64');
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
          if (this.onloadend) this.onloadend({ target: this });
          if (this.onload) this.onload({ target: this });
        });
      }
    };
  }

  const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');

  const origWarn = console.warn;
  const origError = console.error;
  console.warn = (...args) => {
    const msg = String(args[0] || '');
    if (msg.includes('3ds max Textures') || msg.includes('FBXLoader')) return;
    origWarn(...args);
  };
  console.error = (...args) => {
    const msg = String(args[0] || '');
    if (msg.includes('3ds max Textures') || msg.includes('ImageLoader')) return;
    origError(...args);
  };

  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.includes('3ds max') || url.includes('\\') || /\.(jpg|jpeg|png|tga|bmp)$/i.test(url)) {
      return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    }
    return url;
  });

  THREE.ImageLoader.prototype.load = function (_url, onLoad) {
    const dummy = { width: 1, height: 1, complete: true, naturalWidth: 1, naturalHeight: 1 };
    if (onLoad) setTimeout(() => onLoad(dummy), 0);
    return dummy;
  };

  const fbxBytes = fs.readFileSync(FBX_RANI_SRC);
  const fbxBuf = fbxBytes.buffer.slice(fbxBytes.byteOffset, fbxBytes.byteOffset + fbxBytes.byteLength);
  const loader = new FBXLoader(manager);
  const group = loader.parse(fbxBuf, '');

  let meshCount = 0;
  group.traverse((obj) => {
    if (obj.isMesh) {
      meshCount++;
      // Drop morph targets to save massive RAM on 2GB phones
      if (obj.geometry?.morphAttributes) {
        obj.geometry.morphAttributes = {};
        obj.morphTargetInfluences = undefined;
        obj.morphTargetDictionary = undefined;
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const stdMats = mats.map((m) => {
        if (!m) return m;
        let hex = m.color ? m.color.getHex() : 0x9a8278;
        let emissive = 0x000000;
        let emissiveIntensity = 0;
        if (m.name && /cornea|pupil|iris|eye/i.test(m.name)) {
          hex = 0x160406;
          emissive = 0xaa0016;
          emissiveIntensity = 0.85;
        } else if (m.name && /coin|ornament|border/i.test(m.name)) {
          hex = 0xb8892c;
        } else if (m.name && /skirt|top|saree/i.test(m.name)) {
          hex = 0x690c16;
        } else if (m.name && /hair/i.test(m.name)) {
          hex = 0x0b090d;
        } else if (hex === 0xffffff) {
          hex = 0x9a8278;
        }
        return new THREE.MeshStandardMaterial({
          name: m.name || 'rani_mat',
          color: hex,
          emissive,
          emissiveIntensity,
          roughness: 0.72,
          metalness: m.name && /coin|ornament/i.test(m.name) ? 0.45 : 0.08,
          side: m.side ?? THREE.FrontSide,
        });
      });
      obj.material = Array.isArray(obj.material) ? stdMats : stdMats[0];
    }
  });

  // Strip morphTargetInfluences animation tracks (keep all skeletal bone tracks!)
  if (Array.isArray(group.animations)) {
    for (const clip of group.animations) {
      clip.tracks = clip.tracks.filter((tr) => !tr.name.includes('morphTargetInfluences'));
    }
  }

  console.log(`  Parsed FBX: ${meshCount} meshes, ${group.animations?.length || 0} animations`);

  const exporter = new GLTFExporter();
  const glbBuffer = await new Promise((resolve, reject) => {
    exporter.parse(
      group,
      (res) => resolve(res),
      (err) => reject(err),
      { binary: true, animations: group.animations || [] }
    );
  });

  console.warn = origWarn;
  console.error = origError;

  const outPath = path.join(OUT_DIR, 'rani.glb');
  fs.writeFileSync(outPath, Buffer.from(glbBuffer));

  await compactAndSimplifyRaniFile(io, outPath, srcSize);
}

function compactAndSimplifyRaniDoc(doc) {
  const root = doc.getRoot();
  const buffer = root.listBuffers()[0] || doc.createBuffer('main');
  let totalTrisBefore = 0;
  let totalTrisAfter = 0;

  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      if (prim.getMode() !== 4) continue;
      const posAcc = prim.getAttribute('POSITION');
      if (!posAcc) continue;

      const idxAcc = prim.getIndices();
      const rawIdxCount = idxAcc ? idxAcc.getCount() : posAcc.getCount();
      totalTrisBefore += rawIdxCount / 3;

      // 1. Compact & weld vertices actually used by this primitive
      const normAcc = prim.getAttribute('NORMAL');
      const uvAcc = prim.getAttribute('TEXCOORD_0');
      const jntAcc = prim.getAttribute('JOINTS_0');
      const wgtAcc = prim.getAttribute('WEIGHTS_0');

      const weldMap = new Map();
      const keptVertIndices = [];
      const newIndices = new Uint32Array(rawIdxCount);

      const p3 = [0, 0, 0];
      const n3 = [0, 0, 0];
      const u2 = [0, 0];
      const j4 = [0, 0, 0, 0];
      const w4 = [0, 0, 0, 0];

      for (let i = 0; i < rawIdxCount; i++) {
        const oldVi = idxAcc ? idxAcc.getScalar(i) : i;
        posAcc.getElement(oldVi, p3);
        const key = `${Math.round(p3[0] * 2000)}_${Math.round(p3[1] * 2000)}_${Math.round(p3[2] * 2000)}`;
        let newVi = weldMap.get(key);
        if (newVi === undefined) {
          newVi = keptVertIndices.length;
          weldMap.set(key, newVi);
          keptVertIndices.push(oldVi);
        }
        newIndices[i] = newVi;
      }

      const vCount = keptVertIndices.length;
      const posArr = new Float32Array(vCount * 3);
      for (let i = 0; i < vCount; i++) {
        posAcc.getElement(keptVertIndices[i], p3);
        posArr[i * 3] = p3[0];
        posArr[i * 3 + 1] = p3[1];
        posArr[i * 3 + 2] = p3[2];
      }

      // 2. Gentle simplification only on ultra-dense meshes (> 25k tris per primitive) so shape stays intact
      let finalIndices = newIndices;
      if (rawIdxCount > 75000) {
        const targetTris = Math.floor((rawIdxCount / 3) * 0.55);
        const targetIdxCount = targetTris * 3;
        const [simplified] = MeshoptSimplifier.simplify(newIndices, posArr, 3, targetIdxCount, 0.01);
        if (simplified.length > 0 && simplified.length < rawIdxCount) {
          finalIndices = simplified;
        }
      }

      // 3. Re-compact after simplification so unused vertices are dropped
      const usedRemap = new Int32Array(vCount).fill(-1);
      const finalOrigVerts = [];
      const remappedIndices = new Uint32Array(finalIndices.length);
      for (let i = 0; i < finalIndices.length; i++) {
        const vi = finalIndices[i];
        let rvi = usedRemap[vi];
        if (rvi === -1) {
          rvi = finalOrigVerts.length;
          usedRemap[vi] = rvi;
          finalOrigVerts.push(keptVertIndices[vi]);
        }
        remappedIndices[i] = rvi;
      }

      const fvCount = finalOrigVerts.length;
      const fPos = new Float32Array(fvCount * 3);
      const fNorm = normAcc ? new Float32Array(fvCount * 3) : null;
      const fUv = uvAcc ? new Float32Array(fvCount * 2) : null;
      const fJnt = jntAcc ? new Uint16Array(fvCount * 4) : null;
      const fWgt = wgtAcc ? new Float32Array(fvCount * 4) : null;

      for (let i = 0; i < fvCount; i++) {
        const oldVi = finalOrigVerts[i];
        posAcc.getElement(oldVi, p3);
        fPos[i * 3] = p3[0];
        fPos[i * 3 + 1] = p3[1];
        fPos[i * 3 + 2] = p3[2];

        if (fNorm) {
          normAcc.getElement(oldVi, n3);
          fNorm[i * 3] = n3[0];
          fNorm[i * 3 + 1] = n3[1];
          fNorm[i * 3 + 2] = n3[2];
        }
        if (fUv) {
          uvAcc.getElement(oldVi, u2);
          fUv[i * 2] = u2[0];
          fUv[i * 2 + 1] = u2[1];
        }
        if (fJnt) {
          jntAcc.getElement(oldVi, j4);
          fJnt[i * 4] = j4[0];
          fJnt[i * 4 + 1] = j4[1];
          fJnt[i * 4 + 2] = j4[2];
          fJnt[i * 4 + 3] = j4[3];
        }
        if (fWgt) {
          wgtAcc.getElement(oldVi, w4);
          fWgt[i * 4] = w4[0];
          fWgt[i * 4 + 1] = w4[1];
          fWgt[i * 4 + 2] = w4[2];
          fWgt[i * 4 + 3] = w4[3];
        }
      }

      prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(fPos).setBuffer(buffer));
      if (fNorm) prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(fNorm).setBuffer(buffer));
      if (fUv) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(fUv).setBuffer(buffer));
      if (fJnt) prim.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(fJnt).setBuffer(buffer));
      if (fWgt) prim.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(fWgt).setBuffer(buffer));

      const finalIdxArr = fvCount < 65535 ? new Uint16Array(remappedIndices) : remappedIndices;
      prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(finalIdxArr).setBuffer(buffer));
      totalTrisAfter += remappedIndices.length / 3;
    }
  }

  console.log(`  Rani mesh triangles: ${Math.round(totalTrisBefore)} -> ${Math.round(totalTrisAfter)}`);
}

async function compactAndSimplifyRaniFile(io, outPath, srcSize) {
  const doc = await io.read(outPath);
  compactAndSimplifyRaniDoc(doc);
  pruneUnused(doc);
  await io.write(outPath, doc);

  const outSize = fs.statSync(outPath).size;
  console.log(`  Done rani.glb: ${(outSize / 1e6).toFixed(2)} MB (${((1 - outSize / srcSize) * 100).toFixed(1)}% smaller)`);
}

async function main() {
  await MeshoptSimplifier.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

  const raniOnly = process.argv.includes('--rani-only');
  const simplifyRaniOnly = process.argv.includes('--simplify-rani');
  const glbsOnly = process.argv.includes('--glbs-only');
  if (!raniOnly && !simplifyRaniOnly) {
    for (const item of GLB_SOURCES) {
      if (fs.existsSync(item.src)) {
        await optimizeGlb(io, item);
      } else {
        console.warn(`Missing source: ${item.src}`);
      }
    }
  }

  if (glbsOnly) {
    // Keep already-compacted rani.glb
  } else if (simplifyRaniOnly) {
    const outPath = path.join(OUT_DIR, 'rani.glb');
    await compactAndSimplifyRaniFile(io, outPath, fs.statSync(FBX_RANI_SRC).size);
  } else if (fs.existsSync(FBX_RANI_SRC)) {
    await convertRaniFbx(io);
  } else {
    console.warn(`Missing Rani FBX: ${FBX_RANI_SRC}`);
  }

  console.log('\n=== Final Optimized Models Summary ===');
  let total = 0;
  for (const f of fs.readdirSync(OUT_DIR).sort()) {
    const s = fs.statSync(path.join(OUT_DIR, f)).size;
    total += s;
    console.log(`  ${f.padEnd(26)} ${(s / 1e6).toFixed(2)} MB`);
  }
  console.log(`TOTAL MODELS SIZE: ${(total / 1e6).toFixed(2)} MB`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
