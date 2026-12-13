// 3D exercise demos: Quaternius CC0 characters, posed procedurally with two-bone IK.
import * as THREE from "three";
import { GLTFLoader } from "./vendor/jsm/loaders/GLTFLoader.js";

const BASE = new URL(".", import.meta.url).href;
const D2R = Math.PI / 180;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, u) => a + (b - a) * u;
const wave = t => (1 - Math.cos(2 * Math.PI * t)) / 2;         // 0 → 1 → 0 over one cycle
const ease = u => u * u * (3 - 2 * u);

const OUTFIT = {
  male:   { body: "models/male.glb",   hair: "models/hair_parted.glb", hairColor: 0x2b1d14, top: 0x2563eb, bottom: 0x1f2937, shoe: 0xf1f5f9, sole: 0x475569, sleeves: true,  leggings: false },
  female: { body: "models/female.glb", hair: "models/hair_buns.glb",   hairColor: 0x3b2417, top: 0xdb2777, bottom: 0x312e81, shoe: 0xf1f5f9, sole: 0x475569, sleeves: false, leggings: true },
};

/* ---------- loading & dressing ---------- */
const loader = new GLTFLoader();
const cache = {};
function load(gender){
  if (!cache[gender]) cache[gender] = build(gender).catch(e => { delete cache[gender]; throw e; });
  return cache[gender];
}
async function build(gender){
  const O = OUTFIT[gender];
  const [body, hair] = await Promise.all([loader.loadAsync(BASE + O.body), loader.loadAsync(BASE + O.hair)]);
  const root = body.scene;
  root.updateMatrixWorld(true);
  const bones = {};
  root.traverse(o => { if (o.isBone) bones[o.name] = o; });
  let skeleton = null, bodyMesh = null;
  root.traverse(o => { if (o.isSkinnedMesh){ skeleton = skeleton || o.skeleton; o.frustumCulled = false; o.castShadow = true; if (/superhero/i.test(o.name)) bodyMesh = o; } });
  // re-bind the hair mesh onto the body's skeleton (same bone names)
  hair.scene.updateMatrixWorld(true);
  hair.scene.traverse(o => {
    if (!o.isSkinnedMesh) return;
    const sk = new THREE.Skeleton(o.skeleton.bones.map(b => bones[b.name]), o.skeleton.boneInverses);
    const m = new THREE.SkinnedMesh(o.geometry, o.material);
    m.bind(sk, o.bindMatrix); m.frustumCulled = false; m.castShadow = true;
    m.material.color = new THREE.Color(O.hairColor);
    bodyMesh.parent.add(m);
  });
  root.traverse(o => { if (o.isMesh && /hair/i.test(o.material.name || "")) o.material.color = new THREE.Color(O.hairColor); });

  // rest data (world space, model at origin, T-pose, facing +Z, left = +X)
  const rest = {};
  for (const [n, b] of Object.entries(bones)) rest[n] = { q: b.getWorldQuaternion(new THREE.Quaternion()), p: b.getWorldPosition(V()), lq: b.quaternion.clone(), lp: b.position.clone() };
  const P = n => rest[n].p;
  const K = {
    thigh: P("thigh_l").distanceTo(P("calf_l")), calf: P("calf_l").distanceTo(P("foot_l")),
    ua: P("upperarm_l").distanceTo(P("lowerarm_l")), fa: P("lowerarm_l").distanceTo(P("hand_l")),
    pelvisH: P("pelvis").y, ankleH: P("foot_l").y, hipHalf: Math.abs(P("thigh_l").x - P("pelvis").x),
    shHalf: Math.abs(P("upperarm_l").x - P("pelvis").x), shoulderH: P("upperarm_l").y,
  };
  K.leg = K.thigh + K.calf; K.arm = K.ua + K.fa;
  K.torso = P("pelvis").distanceTo(P("upperarm_l").clone().add(P("upperarm_r")).multiplyScalar(.5));
  dress(bodyMesh, O, rest);
  const limbs = {
    legL: limb(bones, rest, "thigh_l", "calf_l", "foot_l", V(0, 0, 1)), legR: limb(bones, rest, "thigh_r", "calf_r", "foot_r", V(0, 0, 1)),
    armL: limb(bones, rest, "upperarm_l", "lowerarm_l", "hand_l", V(0, 0, -1)), armR: limb(bones, rest, "upperarm_r", "lowerarm_r", "hand_r", V(0, 0, -1)),
  };
  return { root, bones, rest, K, limbs, gender };
}

// Paint clothing procedurally from the bind-pose position of each vertex.
function dress(mesh, O, rest){
  // everything in rest-pose world metres: x = lateral, y = up (model faces +Z)
  const loc = n => rest[n].p.clone();
  const origin = loc("pelvis"), up = V(0, 1, 0), lat = V(1, 0, 0), fwd = V(0, 0, 1);
  const f = n => { const d = loc(n).sub(origin); return { x: d.dot(lat), y: d.dot(up), z: d.dot(fwd) }; };
  const neck = f("neck_01").y, sh = Math.abs(f("upperarm_l").x), shY = f("upperarm_l").y, el = Math.abs(f("lowerarm_l").x);
  const knee = f("calf_l").y, ankle = f("foot_l").y, ground = f("ball_l").y - .015, chest = f("spine_03").y;
  const U = {
    uOrigin: { value: origin }, uRestM: { value: mesh.matrixWorld.clone() }, uUp: { value: up }, uLat: { value: lat }, uFwd: { value: fwd },
    uTop: { value: new THREE.Color(O.top) }, uBottom: { value: new THREE.Color(O.bottom) }, uShoe: { value: new THREE.Color(O.shoe) }, uSole: { value: new THREE.Color(O.sole) },
    // waist, neckline, sleeve end, shorts/leggings end, shoe top, sole top, shoulder y, armpit
    uA: { value: new THREE.Vector4(.06, neck - .045, O.sleeves ? sh + .42 * (el - sh) : sh * .62, O.leggings ? ankle + .045 : knee + .42 * (0 - knee)) },
    uB: { value: new THREE.Vector4(ankle + .035, ground + .02, shY, chest) },
  };
  const m = mesh.material;
  m.onBeforeCompile = sh0 => {
    Object.assign(sh0.uniforms, U);
    sh0.vertexShader = "uniform mat4 uRestM;\nvarying vec3 vRest;\n" + sh0.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvRest = (uRestM * vec4(position, 1.0)).xyz;");
    sh0.fragmentShader = `varying vec3 vRest; uniform vec3 uOrigin, uUp, uLat, uFwd, uTop, uBottom, uShoe, uSole; uniform vec4 uA, uB;\n` +
      sh0.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
      {
        vec3 d = vRest - uOrigin; float X = abs(dot(d, uLat)), Y = dot(d, uUp);
        float lum = dot(diffuseColor.rgb, vec3(.3,.59,.11));
        vec3 cloth = vec3(-1.);
        bool torso = Y > uA.x - .03 && Y < (X < .075 ? uA.y : uA.y + .11) && ${O.sleeves ? "X < uA.z" : "(Y < uB.z - .07 ? X < .18 : X < .115)"};
        if (torso) cloth = uTop;
        else if (Y < uA.x && Y > uA.w) cloth = uBottom;
        if (Y < uB.x) cloth = Y < uB.y ? uSole : uShoe;
        if (cloth.r >= 0.) diffuseColor.rgb = cloth * (.9 + .12 * clamp(lum - .45, -.2, .15));
      }`);
  };
  m.customProgramCacheKey = () => "fit-cloth-" + (O.sleeves ? "tee" : "tank");
  m.roughness = .82; m.needsUpdate = true;
}

/* ---------- two-bone IK with twist-correct frames ---------- */
const _m = new THREE.Matrix4();
const frameQ = (u, n) => { const nn = n.clone().sub(u.clone().multiplyScalar(n.dot(u))).normalize(); return new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(u, nn, new THREE.Vector3().crossVectors(u, nn))); };
function limb(bones, rest, a, b, c, bulge0){
  const A = rest[a].p, B = rest[b].p, C = rest[c].p;
  const u0 = B.clone().sub(A).normalize(), v0 = C.clone().sub(B).normalize();
  const n0 = new THREE.Vector3().crossVectors(C.clone().sub(A).normalize(), bulge0).normalize();
  return { a: bones[a], b: bones[b], c: bones[c], l1: A.distanceTo(B), l2: B.distanceTo(C),
    fa: frameQ(u0, n0).invert().multiply(rest[a].q.clone()), fb: frameQ(v0, n0).invert().multiply(rest[b].q.clone()) };
}
function setWorldQ(bone, q){ const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion()); bone.quaternion.copy(pq.invert().multiply(q)); bone.updateMatrixWorld(true); }
function solve(L, target, pole){
  const A = L.a.getWorldPosition(V());
  let d = target.clone().sub(A), dist = clamp(d.length(), 1e-4, L.l1 + L.l2 - 1e-4); const dn = d.normalize();
  const cos = clamp((L.l1 * L.l1 + dist * dist - L.l2 * L.l2) / (2 * L.l1 * dist), -1, 1), sin = Math.sqrt(1 - cos * cos);
  const p = pole.clone().normalize(); let bend = p.sub(dn.clone().multiplyScalar(p.dot(dn)));
  if (bend.lengthSq() < 1e-8) bend = new THREE.Vector3(0, 0, 1).sub(dn.clone().multiplyScalar(dn.z));
  bend.normalize();
  const Bp = A.clone().add(dn.clone().multiplyScalar(cos * L.l1)).add(bend.clone().multiplyScalar(sin * L.l1));
  const T = A.clone().add(dn.clone().multiplyScalar(dist));
  const n = new THREE.Vector3().crossVectors(dn, bend).normalize();
  setWorldQ(L.a, frameQ(Bp.clone().sub(A).normalize(), n).multiply(L.fa));
  setWorldQ(L.b, frameQ(T.clone().sub(Bp).normalize(), n).multiply(L.fb));
}

/* ---------- applying a pose ---------- */
const eul = (p, y, r) => new THREE.Quaternion().setFromEuler(new THREE.Euler(p * D2R, y * D2R, r * D2R, "YXZ"));
function apply(M, P){
  const { bones: B, rest: R, K, limbs } = M;
  for (const [n, b] of Object.entries(B)){ b.quaternion.copy(R[n].lq); b.position.copy(R[n].lp); }
  M.root.updateMatrixWorld(true);
  const tor = P.torso || [0, 0, 0], pf = P.pf ?? .4;
  // pelvis position + rotation
  const pel = B.pelvis, pw = V(...P.pelvis);
  pel.position.copy(pel.parent.worldToLocal(pw.clone()));
  setWorldQ(pel, eul(tor[0] * pf, tor[1], tor[2] * pf).multiply(R.pelvis.q.clone()));
  [["spine_01", .65], ["spine_02", .85], ["spine_03", 1]].forEach(([n, k]) => setWorldQ(B[n], eul(lerp(tor[0] * pf, tor[0], k), tor[1], lerp(tor[2] * pf, tor[2], k)).multiply(R[n].q.clone())));
  const hp = P.head || 0;
  setWorldQ(B.neck_01, eul(tor[0] + hp * .5, tor[1], tor[2]).multiply(R.neck_01.q.clone()));
  setWorldQ(B.Head, eul(tor[0] + hp, tor[1], tor[2]).multiply(R.Head.q.clone()));
  for (const s of ["clavicle_l", "clavicle_r"]) B[s].updateMatrixWorld(true);
  // legs
  for (const [k, side] of [["legL", "l"], ["legR", "r"]]){
    const F = P[side === "l" ? "fl" : "fr"];
    solve(limbs[k], V(...F.at), V(...(F.knee || [side === "l" ? .2 : -.2, 0, 1])));
    setWorldQ(B["foot_" + side], eul(F.pitch || 0, F.yaw || 0, 0).multiply(R["foot_" + side].q.clone()));
  }
  // arms
  for (const [k, side] of [["armL", "l"], ["armR", "r"]]){
    const H = P[side === "l" ? "hl" : "hr"], sh = B["upperarm_" + side].getWorldPosition(V());
    const tgt = H.at ? V(...H.at) : sh.clone().add(V(...H.dir).normalize().multiplyScalar(K.arm * (H.ext ?? .97)));
    solve(limbs[k], tgt, V(...(H.elbow || [side === "l" ? .4 : -.4, -.2, -1])));
    if (H.palm === "down") setWorldQ(B["hand_" + side], eul(0, (side === "l" ? -1 : 1) * (H.turn ?? 80), 0).multiply(R["hand_" + side].q.clone()));
  }
}

/* ---------- exercises: pose(t, K) for t in [0,1) ---------- */
const X = {
  squat: { dur: 2.6, yaw: 55, pose(t, K){
    const d = ease(wave(t)), fx = K.hipHalf + .05;
    return { pelvis: [0, lerp(K.pelvisH - .01, K.ankleH + K.calf * .98, d), lerp(0, -.26, d)], torso: [lerp(4, 40, d), 0, 0], head: lerp(0, -26, d),
      fl: { at: [fx, K.ankleH, .0], yaw: -8, knee: [.35, 0, 1] }, fr: { at: [-fx, K.ankleH, .0], yaw: 8, knee: [-.35, 0, 1] },
      hl: { dir: [lerp(.12, .05, d), lerp(-1, .05, d), lerp(.1, 1, d)], elbow: [.3, -1, -.3] }, hr: { dir: [lerp(-.12, -.05, d), lerp(-1, .05, d), lerp(.1, 1, d)], elbow: [-.3, -1, -.3] } };
  } },
  jack: { dur: 1.05, yaw: 18, pose(t, K){
    const o = ease(wave(t)), hop = .05 * Math.abs(Math.sin(2 * Math.PI * t)), air = Math.max(0, hop - .01);
    const fx = lerp(K.hipHalf - .01, K.hipHalf + .3, o);
    return { pelvis: [0, K.pelvisH - .025 - o * .03 + hop, 0], torso: [2, 0, 0],
      fl: { at: [fx, K.ankleH + air, 0], yaw: -lerp(4, 14, o), knee: [.5, 0, 1] }, fr: { at: [-fx, K.ankleH + air, 0], yaw: lerp(4, 14, o), knee: [-.5, 0, 1] },
      hl: { dir: [lerp(.18, .45, o), lerp(-1, 1, o), lerp(.02, .1, o)], ext: .985, elbow: [.6, -.6, -.6] }, hr: { dir: [lerp(-.18, -.45, o), lerp(-1, 1, o), lerp(.02, .1, o)], ext: .985, elbow: [-.6, -.6, -.6] } };
  } },
  pushup: { dur: 1.9, yaw: 68, floor: true, pose(t, K){
    const d = ease(wave(t)), handH = .035, hx = K.shHalf + .1, zH = .55, toes = .07;
    const topH = Math.sqrt(Math.max(.01, K.arm * K.arm * .94 - .01)) + handH, botH = .2;
    const Hs = lerp(topH, botH, d), D = K.leg + K.torso;
    const dyTop = topH - toes, zF = zH - Math.sqrt(D * D - dyTop * dyTop);         // feet fixed where the top position puts them
    const dy = Hs - toes, zS = zF + Math.sqrt(Math.max(.01, D * D - dy * dy));
    const k = K.leg / D, pel = [0, toes + dy * k, zF + (zS - zF) * k];
    const pitch = Math.atan2(zS - zF, dy) / D2R;
    return { pf: 1, pelvis: pel, torso: [pitch, 0, 0], head: lerp(-24, -18, d),
      fl: { at: [.07, toes, zF], pitch: 68, knee: [0, -1, .2] }, fr: { at: [-.07, toes, zF], pitch: 68, knee: [0, -1, .2] },
      hl: { at: [hx, handH, zH], elbow: [.7, .5, -1], palm: "down" }, hr: { at: [-hx, handH, zH], elbow: [-.7, .5, -1], palm: "down" } };
  } },
};

/* stand ↔ wide squat helpers shared by the squat variations */
function wideSquat(K, d, o){
  // d = squat depth 0..1, o = {x: pelvis x shift, lean, hands: "chest" | "down"}
  const y = lerp(K.pelvisH - .01, K.ankleH + K.calf * .95 + .07, d);
  const z = lerp(0, -.15, d), lean = lerp(3, o.lean ?? 28, d);
  const chestY = y + .36, chestZ = z + .3;
  const hand = side => o.hands === "chest"
    ? [lerp(side * (K.hipHalf + .13), side * .06, d), lerp(y - .03, chestY, d), lerp(.04, chestZ, d)]
    : [side * (K.hipHalf + .13), y - .03, .04];
  return { pelvis: [o.x || 0, y, z], torso: [lean, 0, 0], head: -lean * .55,
    hl: { at: hand(1), elbow: [.7, -.4, -.5] }, hr: { at: hand(-1), elbow: [-.7, -.4, -.5] } };
}
Object.assign(X, {
  squatjack: { dur: 1.3, yaw: 20, pose(t, K){
    const o = ease(wave(t)), hop = .06 * Math.abs(Math.sin(2 * Math.PI * t)), air = Math.max(0, hop - .015);
    const P = wideSquat(K, o * .9, { hands: "chest", lean: 22 });
    P.pelvis[1] += hop;
    const fx = lerp(K.hipHalf - .01, K.hipHalf + .32, o), ty = lerp(4, 24, o);
    P.fl = { at: [fx, K.ankleH + air, 0], yaw: -ty, knee: [.6, 0, 1] };
    P.fr = { at: [-fx, K.ankleH + air, 0], yaw: ty, knee: [-.6, 0, 1] };
    return P;
  } },
  sidestepsquat: { dur: 3.2, yaw: 22, pose(t, K){
    const seg = t < .5 ? 0 : 1, u = (t * 2) % 1, d = ease(wave(u)), s = seg ? -1 : 1;
    const step = .36 * d, lift = .05 * Math.sin(Math.PI * clamp(d / .7, 0, 1)) * (d < .7 ? 1 : 0);
    const P = wideSquat(K, d * .85, { hands: "chest", lean: 26, x: s * step / 2 });
    const moving = [s * (K.hipHalf + step), K.ankleH + lift, 0], still = [-s * K.hipHalf, K.ankleH, 0];
    const L = s > 0 ? moving : still, R = s > 0 ? still : moving;
    P.fl = { at: L, yaw: -lerp(4, 18, d), knee: [.6, 0, 1] };
    P.fr = { at: R, yaw: lerp(4, 18, d), knee: [-.6, 0, 1] };
    return P;
  } },
  squattoe: { dur: 4.8, yaw: 50, pose(t, K){
    const seg = Math.floor(t * 4) % 4, u = (t * 4) % 1, w = ease(wave(u));
    if (seg === 0 || seg === 2) return X.squat.pose(u, K);
    // kick: seg 1 = right leg + left hand, seg 3 = left leg + right hand
    const s = seg === 1 ? -1 : 1, ang = lerp(0, 82, w) * D2R, lean = lerp(4, 24, w);
    const y = K.pelvisH - .015, hipX = s * K.hipHalf;
    const foot = [hipX * 1.05, y - Math.cos(ang) * K.leg * .97, Math.sin(ang) * K.leg * .97];
    const support = [-hipX, K.ankleH, 0];
    const reach = [foot[0] * .6, foot[1] + .1, foot[2]];
    const kick = { at: foot, pitch: lerp(0, -25, w), knee: [0, .4, 1] }, stand = { at: support, knee: [0, 0, 1] };
    const reachArm = { at: [lerp(-s * (K.hipHalf + .13), reach[0], w), lerp(y - .03, reach[1], w), lerp(.04, reach[2], w)], elbow: [-s * .3, -.6, -.6] };
    const otherArm = { dir: [s * .45, -1, lerp(.05, -.45, w)], elbow: [s * .3, -.6, -.6] };
    return { pelvis: [-hipX * .15 * w, y, -.03 * w], torso: [lean, s * -14 * w, 0], head: -lean * .4,
      fl: s > 0 ? kick : stand, fr: s > 0 ? stand : kick,
      hl: s > 0 ? otherArm : reachArm, hr: s > 0 ? reachArm : otherArm };
  } },
});

/* ---------- batch 2: shared building blocks ---------- */
function mix(a, b, u){
  if (Array.isArray(a)) return a.map((v, i) => lerp(v, b[i], u));
  if (typeof a === "number") return typeof b === "number" ? lerp(a, b, u) : a;
  if (a && typeof a === "object"){ const o = {}; for (const k of Object.keys(a)) o[k] = b && k in b ? mix(a[k], b[k], u) : a[k]; return o; }
  return u < .5 ? a : b;
}
function seq(t, keys){
  let i = 0; while (i < keys.length - 2 && t >= keys[i + 1][0]) i++;
  const [t0, A] = keys[i], [t1, B] = keys[i + 1], u = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 0;
  return { P: mix(A, B, ease(u)), i, u };
}
const standPose = K => ({ pf: .4, pelvis: [0, K.pelvisH - .01, 0], torso: [3, 0, 0], head: 0,
  fl: { at: [K.hipHalf, K.ankleH, 0], pitch: 0, yaw: -4, knee: [.3, 0, 1] }, fr: { at: [-K.hipHalf, K.ankleH, 0], pitch: 0, yaw: 4, knee: [-.3, 0, 1] },
  hl: { at: [K.hipHalf + .13, K.pelvisH - .04, .04], elbow: [.5, -.3, -.6] }, hr: { at: [-(K.hipHalf + .13), K.pelvisH - .04, .04], elbow: [-.5, -.3, -.6] } });
function plankTop(K, zH = .55){
  const handH = .035, toes = .07, topH = Math.sqrt(Math.max(.01, K.arm * K.arm * .94 - .01)) + handH, D = K.leg + K.torso;
  const dy = topH - toes, zF = zH - Math.sqrt(D * D - dy * dy), k = K.leg / D;
  return { pelvis: [0, toes + dy * k, zF + (zH - zF) * k], pitch: Math.atan2(zH - zF, dy) / D2R, zF, zH, toes, handH, hx: K.shHalf + .1 };
}
const plankPose = (K, pt) => ({ pf: 1, pelvis: pt.pelvis.slice(), torso: [pt.pitch, 0, 0], head: -22,
  fl: { at: [.07, pt.toes, pt.zF], pitch: 68, yaw: 0, knee: [0, -1, .2] }, fr: { at: [-.07, pt.toes, pt.zF], pitch: 68, yaw: 0, knee: [0, -1, .2] },
  hl: { at: [pt.hx, pt.handH, pt.zH], elbow: [.7, .5, -1], palm: "down" }, hr: { at: [-pt.hx, pt.handH, pt.zH], elbow: [-.7, .5, -1], palm: "down" } });
function forearmPlank(K){
  const toes = .07, shY = K.ua + .045, zS = .35, D = K.leg + K.torso, dy = shY - toes, zF = zS - Math.sqrt(D * D - dy * dy), k = K.leg / D;
  return { pelvis: [0, toes + dy * k, zF + (zS - zF) * k], pitch: Math.atan2(zS - zF, dy) / D2R, zF, zS, toes };
}
function revPlank(K, elbow){
  const heel = .075, shY = elbow ? K.ua + .045 : Math.sqrt(Math.max(.01, K.arm * K.arm * .96)) + .035;
  const D = K.leg + K.torso, dy = shY - heel, dz = Math.sqrt(D * D - dy * dy), zA = dz * .5, zS = -dz * .5, k = K.leg / D;
  return { pelvis: [0, heel + dy * k, zA - dz * k], pitch: -Math.atan2(dz, dy) / D2R, zA, zS, heel };
}
const revPlankPose = (K, r, elbow) => ({ pf: 1, pelvis: r.pelvis.slice(), torso: [r.pitch, 0, 0], head: 20,
  fl: { at: [.08, r.heel, r.zA], pitch: -60, yaw: 0, knee: [0, 1, 0] }, fr: { at: [-.08, r.heel, r.zA], pitch: -60, yaw: 0, knee: [0, 1, 0] },
  hl: elbow ? { at: [K.shHalf - .04, .04, r.zS + K.fa * .9], elbow: [.2, -1, -.6] } : { at: [K.shHalf + .02, .035, r.zS - .03], elbow: [.4, 0, -1] },
  hr: elbow ? { at: [-(K.shHalf - .04), .04, r.zS + K.fa * .9], elbow: [-.2, -1, -.6] } : { at: [-(K.shHalf + .02), .035, r.zS - .03], elbow: [-.4, 0, -1] } });
function kneeRun(K, t, o = {}){
  const a = Math.sin(2 * Math.PI * t), kl = ease(Math.max(0, a)), kr = ease(Math.max(0, -a)), lift = o.lift ?? 1;
  const y = K.pelvisH - .02 + .02 * Math.abs(a) * lift;
  const P = standPose(K); P.pelvis = [0, y, 0]; P.torso = [o.lean ?? 2, 0, 0];
  const knee = (x, k) => ({ at: [x, lerp(K.ankleH, y - .44, k * lift), lerp(0, .36, k * lift)], pitch: 25 * k, yaw: 0, knee: [0, .6, 1] });
  P.fl = knee(K.hipHalf, kl); P.fr = knee(-K.hipHalf, kr);
  return { P, a, kl, kr, y };
}
function latLunge(K, t, touch){
  const s = t < .5 ? 1 : -1, u = (t * 2) % 1, d = ease(wave(u));
  const y = lerp(K.pelvisH - .01, .6, d), lean = lerp(3, touch ? 48 : 30, d);
  const P = standPose(K); P.pelvis = [s * .28 * d, y, -.12 * d]; P.torso = [lean, 0, 0]; P.head = -lean * .5;
  const bent = { at: [s * (K.hipHalf + .32 * d), K.ankleH, .02 * d], pitch: 0, yaw: -s * 12 * d, knee: [s * .35, 0, 1] };
  const straight = { at: [-s * (K.hipHalf + .42 * d), K.ankleH, 0], pitch: 0, yaw: s * 6 * d, knee: [-s * .1, .2, 1] };
  P.fl = s > 0 ? bent : straight; P.fr = s > 0 ? straight : bent;
  const low = side => [side * (K.hipHalf + .13), y - .03, .04];
  const hand = touch
    ? side => ({ at: mix(low(side), [s * (K.hipHalf + .3) + side * .05, .05, .34], d), elbow: [side * .4, -.3, -.6] })
    : side => ({ at: mix(low(side), [side * .07, y + .36, .3 + P.pelvis[2]], d), elbow: [side * .7, -.4, -.5] });
  P.hl = hand(1); P.hr = hand(-1);
  return P;
}

Object.assign(X, {
  lunge: { dur: 3.4, yaw: 62, pose(t, K){
    const s = t < .5 ? 1 : -1, u = (t * 2) % 1, d = wave(u);
    const step = ease(clamp(d * 1.7, 0, 1)), drop = ease(clamp((d - .3) / .7, 0, 1)), lift = .05 * Math.sin(Math.PI * step) * (1 - drop);
    const y = lerp(K.pelvisH - .01, K.ankleH + K.calf + .05, drop), fz = .66 * step;
    const P = standPose(K); P.pelvis = [0, y, fz * .42 - .02 * drop]; P.torso = [4, 0, 0];
    const front = { at: [s * K.hipHalf * .95, K.ankleH + lift, fz], pitch: 0, yaw: -s * 4, knee: [s * .1, 0, 1] };
    const back = { at: [-s * K.hipHalf * .95, K.ankleH + .05 * drop, -.06 * drop], pitch: 45 * drop, yaw: s * 4, knee: [0, -.4, 1] };
    P.fl = s > 0 ? front : back; P.fr = s > 0 ? back : front;
    const hip = side => ({ at: [side * (K.hipHalf + .11), y + .1, P.pelvis[2] + .02], elbow: [side, -.2, -1] });
    P.hl = hip(1); P.hr = hip(-1);
    return P;
  } },
  latlunge: { dur: 3.4, yaw: 18, pose: (t, K) => latLunge(K, t, false) },
  latlungetouch: { dur: 3.6, yaw: 22, pose: (t, K) => latLunge(K, t, true) },
  climber: { dur: .9, yaw: 70, floor: true, pose(t, K){
    const pt = plankTop(K), P = plankPose(K, pt), kl = ease(clamp(.5 + 2.5 * Math.sin(2 * Math.PI * t), 0, 1)), kr = 1 - kl;
    const drive = (x, k) => ({ at: [x, pt.toes + .13 * Math.sin(Math.PI * k) + .05 * k, lerp(pt.zF, pt.pelvis[2] + .05, k)], pitch: lerp(68, 25, k), yaw: 0, knee: [0, -.35, 1] });
    P.fl = drive(.08, kl); P.fr = drive(-.08, kr);
    P.pelvis[1] += .02 * Math.abs(kl - .5);
    return P;
  } },
  plank: { dur: 3.2, yaw: 72, floor: true, pose(t, K){
    const f = forearmPlank(K), b = .006 * Math.sin(2 * Math.PI * t), ex = K.shHalf - .1;
    return { pf: 1, pelvis: [0, f.pelvis[1] + b, f.pelvis[2]], torso: [f.pitch, 0, 0], head: -18,
      fl: { at: [.07, f.toes, f.zF], pitch: 68, yaw: 0, knee: [0, -1, .2] }, fr: { at: [-.07, f.toes, f.zF], pitch: 68, yaw: 0, knee: [0, -1, .2] },
      hl: { at: [ex, .045, f.zS + K.fa * .93], elbow: [.2, -1, -.4], palm: "down", turn: 30 }, hr: { at: [-ex, .045, f.zS + K.fa * .93], elbow: [-.2, -1, -.4], palm: "down", turn: 30 } };
  } },
  plankjack: { dur: 1.0, yaw: 35, floor: true, pose(t, K){
    const pt = plankTop(K), P = plankPose(K, pt), o = ease(wave(t)), hop = .04 * Math.abs(Math.sin(2 * Math.PI * t)), fx = lerp(.07, .3, o);
    P.fl.at = [fx, pt.toes + hop, pt.zF + .03 * o]; P.fr.at = [-fx, pt.toes + hop, pt.zF + .03 * o];
    P.fl.knee = [.3, -1, .2]; P.fr.knee = [-.3, -1, .2]; P.pelvis[1] += hop * .6;
    return P;
  } },
  buttkick: { dur: .75, yaw: 72, pose(t, K){
    const a = Math.sin(2 * Math.PI * t), kl = ease(Math.max(0, a)), kr = ease(Math.max(0, -a)), y = K.pelvisH - .02 + .015 * Math.abs(a);
    const P = standPose(K); P.pelvis = [0, y, 0]; P.torso = [6, 0, 0];
    const kick = (x, k) => ({ at: [x, lerp(K.ankleH, y - .2, k), lerp(0, -.24, k)], pitch: 40 * k, yaw: 0, knee: [0, -1, .25] });
    P.fl = kick(K.hipHalf, kl); P.fr = kick(-K.hipHalf, kr);
    const arm = (side, f) => ({ at: [side * (K.hipHalf + .1), y + .22 + .05 * Math.max(0, f), .16 * f], elbow: [side * .3, -.6, -1] });
    P.hl = arm(1, -a); P.hr = arm(-1, a);
    return P;
  } },
  highknee: { dur: .7, yaw: 65, pose(t, K){
    const { P, a, y } = kneeRun(K, t);
    const arm = (side, f) => ({ at: [side * (K.hipHalf + .1), y + .24 + .1 * Math.max(0, f), .2 * f], elbow: [side * .3, -.6, -1] });
    P.hl = arm(1, -a); P.hr = arm(-1, a); return P;
  } },
  jog: { dur: .6, yaw: 65, pose(t, K){
    const { P, a, y } = kneeRun(K, t, { lift: .45, lean: 5 });
    const arm = (side, f) => ({ at: [side * (K.hipHalf + .1), y + .2, .14 * f], elbow: [side * .3, -.6, -1] });
    P.hl = arm(1, -a); P.hr = arm(-1, a); return P;
  } },
  highkneeclap: { dur: .95, yaw: 50, pose(t, K){
    const { P, kl, kr, y } = kneeRun(K, t), k = Math.max(kl, kr), sx = kl >= kr ? 1 : -1;
    P.torso = [2 + 22 * k, 0, 0];
    const hand = side => ({ at: mix([side * .14, y + .42, .2], [sx * K.hipHalf + side * .03, y - .04, .34], k), elbow: [side * .6, -.3, -.6] });
    P.hl = hand(1); P.hr = hand(-1); return P;
  } },
  kneetap: { dur: 1.1, yaw: 40, pose(t, K){
    const { P, kl, kr, y } = kneeRun(K, t, { lift: .85 }), k = Math.max(kl, kr);
    P.torso = [2 + 18 * k, (kl - kr) * 12, 0];
    const kneePt = side => [side * K.hipHalf, y + .12, .4], rest = side => [side * (K.hipHalf + .12), y + .2, .05];
    P.hl = { at: mix(rest(1), kneePt(-1), kr), elbow: [.6, -.5, -.5] };
    P.hr = { at: mix(rest(-1), kneePt(1), kl), elbow: [-.6, -.5, -.5] };
    return P;
  } },
  frontkick: { dur: 2.0, yaw: 58, pose(t, K){
    const s = t < .5 ? 1 : -1, u = (t * 2) % 1, w = ease(wave(u)), y = K.pelvisH - .015, hipX = s * K.hipHalf, ang = 82 * w * D2R;
    const P = standPose(K); P.pelvis = [-hipX * .12 * w, y, -.02 * w]; P.torso = [lerp(3, -6, w), 0, 0];
    const kick = { at: [hipX, y - Math.cos(ang) * K.leg * .97, Math.sin(ang) * K.leg * .97], pitch: -20 * w, yaw: 0, knee: [0, .4, 1] };
    const stand = { at: [-hipX, K.ankleH, 0], pitch: 0, yaw: s * 4, knee: [0, 0, 1] };
    P.fl = s > 0 ? kick : stand; P.fr = s > 0 ? stand : kick;
    const guard = side => ({ at: [side * .13, y + .4, .24], elbow: [side * .5, -1, -.3] });
    P.hl = guard(1); P.hr = guard(-1); return P;
  } },
  burpee: { dur: 3.3, yaw: 60, floor: true, pose(t, K){
    const st = standPose(K), zH = .48, pt = plankTop(K, zH), pl = plankPose(K, pt);
    const crouch = { pf: .5, pelvis: [0, .40, -.06], torso: [76, 0, 0], head: -20,
      fl: { at: [K.hipHalf, K.ankleH, 0], pitch: 0, yaw: -4, knee: [.3, 0, 1] }, fr: { at: [-K.hipHalf, K.ankleH, 0], pitch: 0, yaw: 4, knee: [-.3, 0, 1] },
      hl: { at: [pt.hx, pt.handH, zH], elbow: [.7, .5, -1], palm: "down" }, hr: { at: [-pt.hx, pt.handH, zH], elbow: [-.7, .5, -1], palm: "down" } };
    const top = K.pelvisH + .1 + K.torso + .42;
    const jump = { pf: .4, pelvis: [0, K.pelvisH + .1, 0], torso: [0, 0, 0], head: 0,
      fl: { at: [K.hipHalf, K.ankleH + .12, 0], pitch: 30, yaw: -4, knee: [.3, 0, 1] }, fr: { at: [-K.hipHalf, K.ankleH + .12, 0], pitch: 30, yaw: 4, knee: [-.3, 0, 1] },
      hl: { at: [.2, top, .06], elbow: [.6, -.3, -.6] }, hr: { at: [-.2, top, .06], elbow: [-.6, -.3, -.6] } };
    const { P, i, u } = seq(t, [[0, st], [.14, crouch], [.3, pl], [.42, pl], [.56, crouch], [.72, jump], [.86, st], [1, st]]);
    if (i === 1 || i === 3){ const h = .1 * Math.sin(Math.PI * u); P.fl.at[1] += h; P.fr.at[1] += h; }
    return P;
  } },
  revplank: { dur: 3.2, yaw: 80, floor: true, pose(t, K){ const P = revPlankPose(K, revPlank(K, false), false); P.pelvis[1] += .006 * Math.sin(2 * Math.PI * t); return P; } },
  elbowrevplank: { dur: 3.2, yaw: 80, floor: true, pose(t, K){ const P = revPlankPose(K, revPlank(K, true), true); P.pelvis[1] += .006 * Math.sin(2 * Math.PI * t); return P; } },
  revplankmarch: { dur: 2.4, yaw: 80, floor: true, pose(t, K){
    const r = revPlank(K, false), P = revPlankPose(K, r, false), a = Math.sin(2 * Math.PI * t), kl = ease(Math.max(0, a)), kr = ease(Math.max(0, -a));
    const march = (x, k) => ({ at: [x, lerp(r.heel, .38, k), lerp(r.zA, r.pelvis[2] + .34, k)], pitch: lerp(-60, 10, k), yaw: 0, knee: [0, 1, .3] });
    P.fl = march(.08, kl); P.fr = march(-.08, kr); return P;
  } },
});

/* ---------- renderer (shared) ---------- */
let R3 = null;
function renderer(){
  if (R3) return R3;
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power", preserveDrawingBuffer: !!window.__keepBuffer });
  r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x1a2230, 1.5));
  const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.set(2.2, 4, 3); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: .5, far: 12 }); key.shadow.bias = -.0005; key.shadow.radius = 4;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0x9fc3ff, 1.3); rim.position.set(-3, 2.5, -3); scene.add(rim);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(2.6, 64), new THREE.ShadowMaterial({ opacity: .38 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const mat = new THREE.Mesh(new THREE.PlaneGeometry(.9, 2.1), new THREE.MeshStandardMaterial({ color: 0x2a3341, roughness: .95 }));
  mat.rotation.x = -Math.PI / 2; mat.position.y = .002; mat.receiveShadow = true; scene.add(mat);
  const cam = new THREE.PerspectiveCamera(26, 1.6, .05, 50);
  R3 = { r, scene, cam, mat, key };
  return R3;
}

function fitCamera(M, ex, aspect){
  const { cam } = R3, pts = [];
  for (let i = 0; i < 12; i++){
    apply(M, ex.pose(i / 12, M.K)); M.root.updateMatrixWorld(true);
    for (const n of ["Head", "hand_l", "hand_r", "foot_l", "foot_r", "ball_l", "ball_r", "pelvis", "upperarm_l", "upperarm_r", "calf_l", "calf_r"]) pts.push(M.bones[n].getWorldPosition(V()));
  }
  const box = new THREE.Box3().setFromPoints(pts); box.min.y = 0; box.max.y += .12; box.expandByScalar(.12);
  const c = box.getCenter(V()), yaw = (ex.yaw ?? 40) * D2R, elev = (ex.floor ? 16 : 8) * D2R;
  const dir = V(Math.sin(yaw) * Math.cos(elev), Math.sin(elev), Math.cos(yaw) * Math.cos(elev));
  cam.aspect = aspect; cam.updateProjectionMatrix();
  let dist = 4;
  for (let k = 0; k < 4; k++){
    cam.position.copy(c).addScaledVector(dir, dist); cam.lookAt(c); cam.updateMatrixWorld(true);
    let mx = 0, my = 0;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]){ const p = V(x, y, z).project(cam); mx = Math.max(mx, Math.abs(p.x)); my = Math.max(my, Math.abs(p.y)); }
    dist *= Math.max(mx, my) / .9;
  }
  cam.position.copy(c).addScaledVector(dir, dist); cam.lookAt(c);
  const span = box.max.z - box.min.z + .35, wide = box.max.x - box.min.x + .25; R3.mat.position.set(c.x, .002, c.z); R3.mat.scale.set(Math.max(.9, wide) / .9, Math.max(1.1, span) / 2.1, 1);
  R3.key.target.position.copy(c);
}

/* ---------- public API ---------- */
export const has = key => !!X[key];
export function preload(gender){ return load(gender === "female" ? "female" : "male"); }
export function mount(box, key, gender){
  const ex = X[key]; if (!ex || !box) return null;
  gender = gender === "female" ? "female" : "male";
  const st = { paused: false, stopped: false, acc: 0, last: performance.now(), raf: 0, M: null, aspect: 1.6 };
  const ctl = { key, gender, is3D: true, stop(){ st.stopped = true; cancelAnimationFrame(st.raf); if (R3 && R3.r.domElement.parentNode === box) box.removeChild(R3.r.domElement); if (st.M) R3.scene.remove(st.M.root); },
    pause(p){ st.paused = !!p; }, ready: null, error: null };
  const R = renderer();
  ctl.ready = load(gender).then(M => {
    if (st.stopped) return;
    st.M = M;
    R.scene.children.filter(o => o.userData.fitRoot).forEach(o => R.scene.remove(o));
    M.root.userData.fitRoot = true; R.scene.add(M.root);
    box.innerHTML = ""; box.appendChild(R.r.domElement); R.r.domElement.style.cssText = "width:100%;height:100%;display:block";
    const size = () => { const w = box.clientWidth || 320, h = box.clientHeight || 200; R.r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); R.r.setSize(w, h, false); st.aspect = w / h; fitCamera(M, ex, st.aspect); };
    size(); st.size = size;
    const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frame = now => {
      if (st.stopped) return;
      if (!st.paused && !reduce) st.acc += Math.min(.1, (now - st.last) / 1000);
      st.last = now;
      if (box.clientWidth && Math.abs(box.clientWidth / box.clientHeight - st.aspect) > .01) size();
      apply(M, ex.pose(reduce ? .45 : (st.acc / ex.dur) % 1, M.K));
      R.r.render(R.scene, R.cam);
      st.raf = requestAnimationFrame(frame);
    };
    st.raf = requestAnimationFrame(frame);
  }).catch(e => { ctl.error = e; throw e; });
  ctl.renderAt = t => { if (!st.M) return; apply(st.M, ex.pose(t, st.M.K)); R.r.render(R.scene, R.cam); };
  return ctl;
}
