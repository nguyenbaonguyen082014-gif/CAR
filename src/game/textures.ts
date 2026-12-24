import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  anisotropy: number,
  isColor = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, anisotropy);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface ProceduralTextures {
  asphalt: THREE.CanvasTexture;
  roadStripe: THREE.CanvasTexture;
  runway: THREE.CanvasTexture;
  baseplate: THREE.CanvasTexture;
  desertSand: THREE.CanvasTexture;
  grass: THREE.CanvasTexture;
  cityWindowA: THREE.CanvasTexture;
  cityWindowB: THREE.CanvasTexture;
  cityWindowC: THREE.CanvasTexture;
  concrete: THREE.CanvasTexture;
  bullseye: THREE.CanvasTexture;
  hazard: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  helipad: THREE.CanvasTexture;
  ocean: THREE.CanvasTexture;
  dispose: () => void;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextures {
  const all: THREE.Texture[] = [];
  const reg = (t: THREE.CanvasTexture) => {
    all.push(t);
    return t;
  };

  // Asphalt
  const [ac, actx] = makeCanvas(512, 512);
  actx.fillStyle = '#252932';
  actx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 28 + Math.floor(Math.random() * 34);
    actx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    actx.fillRect(x, y, 2, 2);
  }
  const asphalt = reg(finalizeTexture(ac, 20, 20, maxAnisotropy));

  // Road with lane markings (along V)
  const [rc, rctx] = makeCanvas(512, 512);
  rctx.fillStyle = '#232830';
  rctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 4200; i++) {
    const v = 26 + Math.floor(Math.random() * 28);
    rctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    rctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // White shoulder lines
  rctx.fillStyle = '#e2e8f0';
  rctx.fillRect(24, 0, 12, 512);
  rctx.fillRect(476, 0, 12, 512);
  // Amber center double line
  rctx.fillStyle = '#f59e0b';
  rctx.fillRect(246, 0, 7, 512);
  rctx.fillRect(259, 0, 7, 512);
  // Dashed lane dividers
  rctx.fillStyle = '#f8fafc';
  for (let y = 0; y < 512; y += 128) {
    rctx.fillRect(136, y + 18, 7, 68);
    rctx.fillRect(369, y + 18, 7, 68);
  }
  const roadStripe = reg(finalizeTexture(rc, 1, 14, maxAnisotropy));

  // Airport Runway
  const [rwc, rwctx] = makeCanvas(512, 1024);
  rwctx.fillStyle = '#242933';
  rwctx.fillRect(0, 0, 512, 1024);
  for (let i = 0; i < 5000; i++) {
    const v = 28 + Math.floor(Math.random() * 26);
    rwctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    rwctx.fillRect(Math.random() * 512, Math.random() * 1024, 2, 2);
  }
  rwctx.fillStyle = '#e2e8f0';
  rwctx.fillRect(18, 0, 14, 1024);
  rwctx.fillRect(480, 0, 14, 1024);
  // Threshold piano keys
  for (let i = 0; i < 6; i++) {
    rwctx.fillRect(62 + i * 68, 30, 38, 120);
    rwctx.fillRect(62 + i * 68, 874, 38, 120);
  }
  // Centerline dashes
  for (let y = 190; y < 830; y += 110) {
    rwctx.fillRect(248, y, 16, 62);
  }
  const runway = reg(finalizeTexture(rwc, 1, 1, maxAnisotropy));

  // Baseplate Studded Grid
  const [bc, bctx] = makeCanvas(256, 256);
  bctx.fillStyle = '#64748b';
  bctx.fillRect(0, 0, 256, 256);
  bctx.strokeStyle = '#475569';
  bctx.lineWidth = 4;
  for (let x = 0; x <= 256; x += 64) {
    bctx.beginPath();
    bctx.moveTo(x, 0);
    bctx.lineTo(x, 256);
    bctx.stroke();
  }
  for (let y = 0; y <= 256; y += 64) {
    bctx.beginPath();
    bctx.moveTo(0, y);
    bctx.lineTo(256, y);
    bctx.stroke();
  }
  // Subtle raised studs inside grid
  for (let gx = 0; gx < 4; gx++) {
    for (let gy = 0; gy < 4; gy++) {
      const cx = gx * 64 + 32;
      const cy = gy * 64 + 32;
      bctx.fillStyle = '#58677d';
      bctx.beginPath();
      bctx.arc(cx + 2, cy + 2, 16, 0, Math.PI * 2);
      bctx.fill();
      bctx.fillStyle = '#7c8ca3';
      bctx.beginPath();
      bctx.arc(cx, cy, 16, 0, Math.PI * 2);
      bctx.fill();
      bctx.fillStyle = '#8b9cb3';
      bctx.beginPath();
      bctx.arc(cx - 2, cy - 2, 12, 0, Math.PI * 2);
      bctx.fill();
    }
  }
  const baseplate = reg(finalizeTexture(bc, 28, 28, maxAnisotropy));

  // Desert Sand ripples
  const [dc, dctx] = makeCanvas(512, 512);
  dctx.fillStyle = '#d19863';
  dctx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 22) {
    const grad = dctx.createLinearGradient(0, y, 0, y + 22);
    grad.addColorStop(0, '#c78a53');
    grad.addColorStop(0.5, '#dea873');
    grad.addColorStop(1, '#c78a53');
    dctx.fillStyle = grad;
    dctx.fillRect(0, y, 512, 22);
  }
  for (let i = 0; i < 4000; i++) {
    dctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,235,205,0.16)' : 'rgba(130,75,35,0.14)';
    dctx.fillRect(Math.random() * 512, Math.random() * 512, 3, 2);
  }
  const desertSand = reg(finalizeTexture(dc, 22, 22, maxAnisotropy));

  // Natural Meadow / Outer Ground
  const [gc, gctx] = makeCanvas(512, 512);
  gctx.fillStyle = '#5c7c48';
  gctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 7000; i++) {
    const s = Math.random();
    gctx.fillStyle = s > 0.65 ? '#6c8f53' : s > 0.3 ? '#4f6d3c' : '#7b995d';
    gctx.fillRect(Math.random() * 512, Math.random() * 512, 3, 3);
  }
  const grass = reg(finalizeTexture(gc, 48, 48, maxAnisotropy));

  // City Window Facades
  const makeFacade = (base: string, frame: string, lit: string[], cool: string) => {
    const [fc, fctx] = makeCanvas(256, 512);
    fctx.fillStyle = base;
    fctx.fillRect(0, 0, 256, 512);
    for (let y = 8; y < 504; y += 32) {
      for (let x = 8; x < 248; x += 30) {
        fctx.fillStyle = frame;
        fctx.fillRect(x - 2, y - 2, 24, 24);
        const r = Math.random();
        fctx.fillStyle = r > 0.72 ? lit[Math.floor(Math.random() * lit.length)] : cool;
        fctx.fillRect(x, y, 20, 20);
        // Glass diagonal glint
        fctx.fillStyle = 'rgba(255,255,255,0.12)';
        fctx.fillRect(x, y, 20, 6);
      }
    }
    return fc;
  };
  const cityWindowA = reg(
    finalizeTexture(
      makeFacade('#1e293b', '#0f172a', ['#fde68a', '#bae6fd', '#e0f2fe'], '#334e68'),
      2,
      3,
      maxAnisotropy
    )
  );
  const cityWindowB = reg(
    finalizeTexture(
      makeFacade('#334155', '#1e293b', ['#fed7aa', '#cffafe', '#fef08a'], '#475569'),
      2,
      2,
      maxAnisotropy
    )
  );
  const cityWindowC = reg(
    finalizeTexture(
      makeFacade('#7c5a46', '#4a3529', ['#fde68a', '#fed7aa', '#fef3c7'], '#3d4f5f'),
      2,
      2,
      maxAnisotropy
    )
  );

  // Concrete apron
  const [cc, cctx] = makeCanvas(256, 256);
  cctx.fillStyle = '#9aa3ad';
  cctx.fillRect(0, 0, 256, 256);
  cctx.strokeStyle = '#7b8591';
  cctx.lineWidth = 2;
  cctx.strokeRect(1, 1, 126, 126);
  cctx.strokeRect(129, 1, 126, 126);
  cctx.strokeRect(1, 129, 126, 126);
  cctx.strokeRect(129, 129, 126, 126);
  for (let i = 0; i < 1500; i++) {
    cctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
    cctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  const concrete = reg(finalizeTexture(cc, 14, 14, maxAnisotropy));

  // Target Bullseye
  const [tc, tctx] = makeCanvas(256, 256);
  tctx.fillStyle = '#ef4444';
  tctx.fillRect(0, 0, 256, 256);
  const rings = [
    { r: 120, c: '#ef4444' },
    { r: 92, c: '#f8fafc' },
    { r: 64, c: '#ef4444' },
    { r: 36, c: '#f8fafc' },
    { r: 16, c: '#f59e0b' },
  ];
  for (const ring of rings) {
    tctx.fillStyle = ring.c;
    tctx.beginPath();
    tctx.arc(128, 128, ring.r, 0, Math.PI * 2);
    tctx.fill();
  }
  const bullseye = reg(finalizeTexture(tc, 1, 1, maxAnisotropy));

  // Hazard stripe for ramps
  const [hc, hctx] = makeCanvas(256, 256);
  hctx.fillStyle = '#f59e0b';
  hctx.fillRect(0, 0, 256, 256);
  hctx.fillStyle = '#18181b';
  for (let i = -256; i < 512; i += 64) {
    hctx.beginPath();
    hctx.moveTo(i, 0);
    hctx.lineTo(i + 32, 0);
    hctx.lineTo(i - 96, 256);
    hctx.lineTo(i - 128, 256);
    hctx.closePath();
    hctx.fill();
  }
  const hazard = reg(finalizeTexture(hc, 2, 2, maxAnisotropy));

  // Contact shadow soft radial
  const [sc, sctx] = makeCanvas(128, 128);
  const sg = sctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  sg.addColorStop(0, 'rgba(0,0,0,0.58)');
  sg.addColorStop(0.6, 'rgba(0,0,0,0.22)');
  sg.addColorStop(1, 'rgba(0,0,0,0)');
  sctx.fillStyle = sg;
  sctx.fillRect(0, 0, 128, 128);
  const contactShadow = new THREE.CanvasTexture(sc);
  contactShadow.colorSpace = THREE.SRGBColorSpace;
  all.push(contactShadow);

  // Helipad landing marking (dark concrete octagon-ready pad, yellow safety circle, bold white H)
  const [hpc, hpctx] = makeCanvas(512, 512);
  hpctx.fillStyle = '#2a303a';
  hpctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 4200; i++) {
    const v = 36 + Math.floor(Math.random() * 24);
    hpctx.fillStyle = `rgb(${v},${v + 3},${v + 7})`;
    hpctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // Outer yellow warning border ring
  hpctx.strokeStyle = '#facc15';
  hpctx.lineWidth = 22;
  hpctx.beginPath();
  hpctx.arc(256, 256, 212, 0, Math.PI * 2);
  hpctx.stroke();
  // Inner dashed white ring
  hpctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
  hpctx.lineWidth = 8;
  hpctx.setLineDash([24, 18]);
  hpctx.beginPath();
  hpctx.arc(256, 256, 174, 0, Math.PI * 2);
  hpctx.stroke();
  hpctx.setLineDash([]);
  // Bold white H
  hpctx.fillStyle = '#f8fafc';
  hpctx.fillRect(156, 128, 42, 256);
  hpctx.fillRect(314, 128, 42, 256);
  hpctx.fillRect(156, 235, 200, 42);
  // Subtle directional ticks at N/E/S/W
  hpctx.fillStyle = '#facc15';
  hpctx.fillRect(246, 12, 20, 28);
  hpctx.fillRect(246, 472, 20, 28);
  hpctx.fillRect(12, 246, 28, 20);
  hpctx.fillRect(472, 246, 28, 20);
  const helipad = reg(finalizeTexture(hpc, 1, 1, maxAnisotropy));

  // Ocean water surface with layered wave highlights & deep cerulean swells
  const [oc, octx] = makeCanvas(512, 512);
  octx.fillStyle = '#0c4a6e';
  octx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 16) {
    const grad = octx.createLinearGradient(0, y, 0, y + 16);
    grad.addColorStop(0, '#0a4366');
    grad.addColorStop(0.5, '#0e628f');
    grad.addColorStop(1, '#0a4366');
    octx.fillStyle = grad;
    octx.fillRect(0, y, 512, 16);
  }
  for (let i = 0; i < 420; i++) {
    const wx = Math.random() * 512;
    const wy = Math.random() * 512;
    const ww = 18 + Math.random() * 44;
    octx.fillStyle = Math.random() > 0.35 ? 'rgba(56, 189, 248, 0.16)' : 'rgba(224, 242, 254, 0.22)';
    octx.fillRect(wx, wy, ww, 2 + Math.random() * 2);
  }
  const ocean = reg(finalizeTexture(oc, 120, 120, maxAnisotropy));

  return {
    asphalt,
    roadStripe,
    runway,
    baseplate,
    desertSand,
    grass,
    cityWindowA,
    cityWindowB,
    cityWindowC,
    concrete,
    bullseye,
    hazard,
    contactShadow,
    helipad,
    ocean,
    dispose: () => {
      for (const t of all) t.dispose();
    },
  };
}
