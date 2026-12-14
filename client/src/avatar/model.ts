// The avatar as geometry. Both renderers (svg.ts and canvas.ts) draw the list of
// layers built here, so a player looks identical in the DOM and inside a game.
//
// Everything is drawn in a 100 x 100 box. The body sits low in the box to leave
// headroom for hats; its centre is AVATAR_BODY_CENTER.

import { playerColor } from '../../../shared/palette.ts';
import type { ColorId, PlayerColor } from '../../../shared/palette.ts';
import type { AvatarAccessory, AvatarBody, AvatarExpression, AvatarFace, AvatarSpec } from '../../../shared/avatar.ts';

/** Side of the square every avatar is designed in. */
export const AVATAR_BOX = 100;
/** Where the middle of the body is, in box units. Canvas drawing is centred here. */
export const AVATAR_BODY_CENTER = { x: 50, y: 58 } as const;
/** Body width as a fraction of the box: a `size` px avatar has a body about this wide. */
export const AVATAR_BODY_SCALE = 0.68;

/**
 * Symbolic colours, resolved by the renderer.
 *   base, dark, light   the player's ramp
 *   outline             the theme's outline colour
 *   paper               the theme's surface colour (eye whites, teeth, trims)
 */
export type AvatarPaint = 'base' | 'dark' | 'light' | 'outline' | 'paper';

export interface AvatarLayer {
  /** SVG path data, absolute commands only (M L Q C Z). */
  d: string;
  fill?: AvatarPaint;
  stroke?: AvatarPaint;
  /** Stroke width in box units. */
  width?: number;
  opacity?: number;
  /** Path data to clip this layer to. */
  clip?: string;
  /** Fill with the even-odd rule. */
  evenodd?: boolean;
  /** Part of the silhouette: the sticker ring is drawn around these. */
  sil?: boolean;
}

// ---------------------------------------------------------------------------
// A tiny path pen that applies an affine transform to every point.
// ---------------------------------------------------------------------------

type Mat = readonly [number, number, number, number, number, number];
const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

/** Move to (x, y), then scale, rotate (degrees) and optionally mirror left-right. */
function at(x: number, y: number, scale = 1, rotDeg = 0, flip = false): Mat {
  const r = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(r) * scale;
  const sin = Math.sin(r) * scale;
  const sx = flip ? -1 : 1;
  return [cos * sx, sin * sx, -sin, cos, x, y];
}

function num(n: number): string {
  return String(Math.round(n * 100) / 100);
}

interface Pen {
  M(x: number, y: number): Pen;
  L(x: number, y: number): Pen;
  Q(cx: number, cy: number, x: number, y: number): Pen;
  C(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): Pen;
  Z(): Pen;
  ellipse(cx: number, cy: number, rx: number, ry: number, rotDeg?: number): Pen;
  circle(cx: number, cy: number, r: number): Pen;
  rrect(x: number, y: number, w: number, h: number, r: number): Pen;
  d(): string;
}

function pen(m: Mat = IDENTITY): Pen {
  let out = '';
  const pt = (x: number, y: number) => `${num(m[0] * x + m[2] * y + m[4])} ${num(m[1] * x + m[3] * y + m[5])}`;
  const K = 0.5523;
  const api: Pen = {
    M(x, y) {
      out += `M${pt(x, y)}`;
      return api;
    },
    L(x, y) {
      out += `L${pt(x, y)}`;
      return api;
    },
    Q(cx, cy, x, y) {
      out += `Q${pt(cx, cy)} ${pt(x, y)}`;
      return api;
    },
    C(c1x, c1y, c2x, c2y, x, y) {
      out += `C${pt(c1x, c1y)} ${pt(c2x, c2y)} ${pt(x, y)}`;
      return api;
    },
    Z() {
      out += 'Z';
      return api;
    },
    ellipse(cx, cy, rx, ry, rotDeg = 0) {
      const r = (rotDeg * Math.PI) / 180;
      const cos = Math.cos(r);
      const sin = Math.sin(r);
      const p = (x: number, y: number): [number, number] => [cx + x * cos - y * sin, cy + x * sin + y * cos];
      const kx = rx * K;
      const ky = ry * K;
      const [x0, y0] = p(rx, 0);
      api.M(x0, y0);
      const seg = (a: [number, number], b: [number, number], c: [number, number]) =>
        api.C(...p(...a), ...p(...b), ...p(...c));
      seg([rx, ky], [kx, ry], [0, ry]);
      seg([-kx, ry], [-rx, ky], [-rx, 0]);
      seg([-rx, -ky], [-kx, -ry], [0, -ry]);
      seg([kx, -ry], [rx, -ky], [rx, 0]);
      return api.Z();
    },
    circle(cx, cy, r) {
      return api.ellipse(cx, cy, r, r);
    },
    rrect(x, y, w, h, r) {
      const k = r * (1 - K);
      api.M(x + r, y).L(x + w - r, y).C(x + w - k, y, x + w, y + k, x + w, y + r);
      api.L(x + w, y + h - r).C(x + w, y + h - k, x + w - k, y + h, x + w - r, y + h);
      api.L(x + r, y + h).C(x + k, y + h, x, y + h - k, x, y + h - r);
      api.L(x, y + r).C(x, y + k, x + k, y, x + r, y);
      return api.Z();
    },
    d: () => out,
  };
  return api;
}

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------

interface BodyShape {
  d: string;
  /** Middle of the face. */
  face: readonly [number, number];
  /** Scale of the face features. */
  faceScale: number;
  /** Half the distance between the eyes, before scaling. */
  eyeGap: number;
  /** Top of the head, where hats sit. */
  top: readonly [number, number];
  /** Half the body's width at eye height, for headphones. */
  half: number;
  /** Horn position: offset sideways from `top` and downwards. */
  horn: readonly [number, number];
  /** Tilt of anything worn on the head, degrees. */
  tilt: number;
}

function starPath(cx: number, cy: number, outer: number, inner: number): string {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outer : inner;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const p = pen();
  const start = mid(pts[9]!, pts[0]!);
  p.M(start[0], start[1]);
  for (let i = 0; i < 10; i++) {
    const v = pts[i]!;
    const m = mid(v, pts[(i + 1) % 10]!);
    p.Q(v[0], v[1], m[0], m[1]);
  }
  return p.Z().d();
}

const BODIES: Record<AvatarBody, BodyShape> = {
  round: {
    d: pen().M(50, 25).C(70, 25, 85, 40, 85, 59).C(85, 78, 70, 92, 50, 92).C(30, 92, 15, 78, 15, 59).C(15, 40, 30, 25, 50, 25).Z().d(),
    face: [50, 57],
    faceScale: 1,
    eyeGap: 13,
    top: [50, 25],
    half: 34,
    horn: [16, 6],
    tilt: 0,
  },
  square: {
    d: pen().rrect(17, 27, 66, 65, 19).d(),
    face: [50, 58],
    faceScale: 1,
    eyeGap: 14,
    top: [50, 27],
    half: 33,
    horn: [18, 2],
    tilt: 0,
  },
  bean: {
    d: pen()
      .M(45, 21)
      .C(63, 19, 77, 31, 77, 49)
      .C(77, 59, 73, 63, 75, 73)
      .C(77, 86, 67, 92, 52, 92)
      .C(36, 92, 25, 85, 25, 71)
      .C(25, 61, 30, 57, 28, 46)
      .C(26, 32, 32, 22, 45, 21)
      .Z()
      .d(),
    face: [52.5, 45],
    faceScale: 0.86,
    eyeGap: 12,
    top: [50, 20],
    half: 25,
    horn: [13, 4],
    tilt: 6,
  },
  drop: {
    d: pen()
      .M(50, 19)
      .C(53, 19, 55, 21, 57, 25)
      .C(64, 38, 84, 49, 84, 67)
      .C(84, 82, 69, 92, 50, 92)
      .C(31, 92, 16, 82, 16, 67)
      .C(16, 49, 36, 38, 43, 25)
      .C(45, 21, 47, 19, 50, 19)
      .Z()
      .d(),
    face: [50, 65],
    faceScale: 1,
    eyeGap: 13,
    top: [50, 23],
    half: 32,
    horn: [10, 14],
    tilt: 0,
  },
  star: {
    d: starPath(50, 60, 51, 27),
    face: [50, 61],
    faceScale: 0.82,
    eyeGap: 12,
    top: [50, 26],
    half: 24,
    horn: [9, 12],
    tilt: 0,
  },
  ghost: {
    d: pen()
      .M(17, 56)
      .C(17, 37, 31, 24, 50, 24)
      .C(69, 24, 83, 37, 83, 56)
      .L(83, 85)
      .C(83, 91, 78, 93, 74, 89)
      .L(71, 86)
      .C(68, 83, 65, 83, 62, 86)
      .L(58, 90)
      .C(54, 94, 46, 94, 42, 90)
      .L(38, 86)
      .C(35, 83, 32, 83, 29, 86)
      .L(26, 89)
      .C(22, 93, 17, 91, 17, 85)
      .Z()
      .d(),
    face: [50, 53],
    faceScale: 1,
    eyeGap: 13,
    top: [50, 24],
    half: 33,
    horn: [16, 6],
    tilt: 0,
  },
};

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

function luminance(hex: string): number {
  const v = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
}

/** True when dark face lines would not read on this colour, so they flip to paper. */
export function isDeepColor(id: ColorId): boolean {
  return luminance(playerColor(id).base) < 0.17;
}

// ---------------------------------------------------------------------------
// Faces
// ---------------------------------------------------------------------------

type EyeKind = 'dot' | 'wide' | 'arc' | 'sleep' | 'half' | 'lash' | 'squint';
type MouthKind = 'smile' | 'open' | 'grin' | 'tongue' | 'smirk' | 'tiny' | 'wobble' | 'oh' | 'cheer';

const LINE = 3.4;

function faceLayers(face: AvatarFace, expression: AvatarExpression, body: BodyShape, line: AvatarPaint): AvatarLayer[] {
  const [fx, fy] = body.face;
  const s = body.faceScale;
  const gap = body.eyeGap * s;
  const eyeY = fy - 3 * s;
  const out: AvatarLayer[] = [];
  const stroke = (d: string, width = LINE): void => {
    out.push({ d, stroke: line, width: width * s });
  };

  // Which eyes and mouth to draw.
  let left: EyeKind = 'dot';
  let right: EyeKind = 'dot';
  let mouth: MouthKind = 'smile';
  if (face === 'beam') mouth = 'open';
  if (face === 'wide') {
    left = right = 'wide';
    mouth = 'tiny';
  }
  if (face === 'wink') right = 'arc';
  if (face === 'lashes') left = right = 'lash';
  if (face === 'cheeky') mouth = 'tongue';
  if (face === 'chill') {
    left = right = 'half';
    mouth = 'smirk';
  }
  if (face === 'fangs') mouth = 'grin';

  if (expression === 'happy') {
    left = right = 'arc';
    mouth = face === 'fangs' ? 'grin' : 'open';
  } else if (expression === 'cheer') {
    left = right = 'arc';
    mouth = 'cheer';
  } else if (expression === 'hit') {
    left = right = 'squint';
    mouth = 'wobble';
  } else if (expression === 'asleep') {
    left = right = 'sleep';
    mouth = 'oh';
  }

  // Cheeks.
  if (expression !== 'hit') {
    for (const side of [-1, 1]) {
      out.push({ d: pen().ellipse(fx + side * (gap + 7 * s), fy + 5 * s, 4.6 * s, 3 * s).d(), fill: 'dark', opacity: 0.38 });
    }
  }

  // A dot eye. On deep colours a dark dot would vanish, so it becomes a pale eye with a pupil.
  const dotEye = (m: Mat): void => {
    if (line === 'outline') {
      out.push({ d: pen(m).ellipse(0, 0, 4.3, 4.9).d(), fill: 'outline' });
      out.push({ d: pen(m).circle(-1.3, -1.7, 1.4).d(), fill: 'paper', opacity: 0.9 });
    } else {
      out.push({ d: pen(m).ellipse(0, 0, 5, 5.6).d(), fill: 'paper' });
      out.push({ d: pen(m).ellipse(0.9, 0.8, 2.6, 3).d(), fill: 'outline' });
    }
  };

  const eye = (kind: EyeKind, x: number, mirror: boolean): void => {
    const m = at(x, eyeY, s, 0, mirror);
    switch (kind) {
      case 'dot':
        dotEye(m);
        break;
      case 'lash':
        dotEye(m);
        stroke(pen(m).M(-3.6, -4.6).L(-6.8, -7.6).d(), 2.6);
        stroke(pen(m).M(-5.2, -2.2).L(-8.8, -3.6).d(), 2.6);
        break;
      case 'wide':
        out.push({ d: pen(m).circle(0, 0, 7.6).d(), fill: 'paper', stroke: 'outline', width: 2.6 * s });
        out.push({ d: pen(m).circle(1, 0.8, 4).d(), fill: 'outline' });
        out.push({ d: pen(m).circle(-0.4, -1, 1.5).d(), fill: 'paper' });
        break;
      case 'arc':
        stroke(pen(m).M(-5.2, 1.6).Q(0, -6.2, 5.2, 1.6).d());
        break;
      case 'sleep':
        stroke(pen(m).M(-5.2, -1).Q(0, 4.8, 5.2, -1).d());
        break;
      case 'half':
        out.push({ d: pen(m).M(-4.8, -0.6).C(-4.8, 6.4, 4.8, 6.4, 4.8, -0.6).Z().d(), fill: line });
        stroke(pen(m).M(-6.6, -0.8).L(6.6, -0.8).d(), 3);
        break;
      case 'squint':
        stroke(pen(m).M(-4.6, -4.4).L(3.4, 0).L(-4.6, 4.4).d());
        break;
    }
  };
  eye(left, fx - gap, true);
  eye(right, fx + gap, false);

  const m = at(fx, fy + 8 * s, s);
  switch (mouth) {
    case 'smile':
      stroke(pen(m).M(-6.5, -0.5).Q(0, 6.5, 6.5, -0.5).d());
      break;
    case 'tiny':
      stroke(pen(m).M(-4, 0.5).Q(0, 4.6, 4, 0.5).d());
      break;
    case 'smirk':
      stroke(pen(m).M(-6, 1.4).Q(1, 4.6, 6.5, -1.8).d());
      break;
    case 'wobble':
      stroke(pen(m).M(-8, 2.4).Q(-4, -3, 0, 2.4).Q(4, 7.6, 8, 2.4).d());
      break;
    case 'oh':
      out.push({ d: pen(m).ellipse(0, 2, 3, 3.6).d(), fill: 'outline' });
      break;
    case 'open':
    case 'cheer': {
      const w = mouth === 'cheer' ? 11 : 9.5;
      const h = mouth === 'cheer' ? 15 : 11.5;
      const shape = pen(m).M(-w, -2).Q(0, 0.6, w, -2).C(w, h * 0.7, w * 0.5, h, 0, h).C(-w * 0.5, h, -w, h * 0.7, -w, -2).Z().d();
      out.push({ d: shape, fill: 'outline' });
      out.push({ d: pen(m).ellipse(0, h - 0.5, w * 0.62, h * 0.42).d(), fill: 'light', clip: shape });
      break;
    }
    case 'grin': {
      const shape = pen(m).M(-10, -2).Q(0, 0.6, 10, -2).C(10, 6, 5, 10, 0, 10).C(-5, 10, -10, 6, -10, -2).Z().d();
      out.push({ d: shape, fill: 'outline' });
      out.push({ d: pen(m).M(-7.4, -2).L(-4.6, 4).L(-1.8, -1.2).Z().M(7.4, -2).L(4.6, 4).L(1.8, -1.2).Z().d(), fill: 'paper', clip: shape });
      break;
    }
    case 'tongue':
      stroke(pen(m).M(-6.5, -0.5).Q(0, 6.5, 6.5, -0.5).d());
      out.push({
        d: pen(m).M(0.4, 3).L(6.2, 1.2).C(8.4, 5.4, 7.4, 9.4, 4.4, 9.4).C(1.6, 9.4, 0.2, 6.6, 0.4, 3).Z().d(),
        fill: 'light',
        stroke: 'outline',
        width: 2.4 * s,
      });
      break;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Accessories
// ---------------------------------------------------------------------------

const EDGE = 3.6;

/** Accessory layers, split into what goes behind the body and what goes in front. */
function accessoryLayers(accessory: AvatarAccessory, body: BodyShape): { back: AvatarLayer[]; front: AvatarLayer[] } {
  const back: AvatarLayer[] = [];
  const front: AvatarLayer[] = [];
  const [tx, ty] = body.top;
  const [fx, fy] = body.face;
  const s = body.faceScale;
  const hat = at(tx, ty, 1, body.tilt);
  const solid = (d: string, fill: AvatarPaint, to: AvatarLayer[] = front): void => {
    to.push({ d, fill, stroke: 'outline', width: EDGE, sil: true });
  };

  switch (accessory) {
    case 'none':
      break;
    case 'bow': {
      const m = at(tx, ty + 1, 1, body.tilt - 8);
      solid(pen(m).M(-1, 0).C(-7, -11, -19, -11, -18, -1).C(-19, 9, -7, 9, -1, 0).Z().d(), 'dark');
      solid(pen(m).M(1, 0).C(7, -11, 19, -11, 18, -1).C(19, 9, 7, 9, 1, 0).Z().d(), 'dark');
      solid(pen(m).ellipse(0, -0.5, 4.6, 5.2).d(), 'light');
      break;
    }
    case 'cap': {
      const m = at(tx, ty + 6, 1, body.tilt - 6);
      solid(pen(m).M(4, -1).C(18, -4, 33, -2, 34, 3).C(34, 6.5, 30, 7, 26, 6.2).L(6, 4).Z().d(), 'light');
      solid(pen(m).M(-20, 4).C(-21, -11, -11, -18, 0, -18).C(11, -18, 21, -11, 20, 4).Q(0, 0, -20, 4).Z().d(), 'dark');
      front.push({ d: pen(m).circle(0, -18, 2.6).d(), fill: 'light', stroke: 'outline', width: 2.4, sil: true });
      break;
    }
    case 'glasses': {
      const gap = body.eyeGap * s;
      const y = fy - 3 * s;
      const r = 8.8 * s;
      for (const side of [-1, 1]) {
        front.push({ d: pen().circle(fx + side * gap, y, r).d(), fill: 'paper', opacity: 0.32 });
        front.push({ d: pen().circle(fx + side * gap, y, r).d(), stroke: 'outline', width: 3.2 * s });
      }
      front.push({ d: pen().M(fx - gap + r, y - 1).Q(fx, y - 4, fx + gap - r, y - 1).d(), stroke: 'outline', width: 3.2 * s });
      break;
    }
    case 'antenna': {
      back.push({ d: pen(hat).M(0, 8).Q(-1, -6, 5, -14).d(), stroke: 'outline', width: EDGE, sil: true });
      solid(pen(hat).circle(6, -16, 5.4).d(), 'light');
      break;
    }
    case 'headphones': {
      const hw = body.half + 1;
      const y = fy - 3 * s;
      back.push({
        d: pen().M(fx - hw, y).C(fx - hw, ty - 22, fx + hw, ty - 22, fx + hw, y).d(),
        stroke: 'outline',
        width: 9,
        sil: true,
      });
      back.push({
        d: pen().M(fx - hw, y).C(fx - hw, ty - 22, fx + hw, ty - 22, fx + hw, y).d(),
        stroke: 'dark',
        width: 3,
      });
      for (const side of [-1, 1]) {
        solid(pen().rrect(fx + side * hw - 5.5, y - 10, 11, 20, 5).d(), 'dark');
      }
      break;
    }
    case 'flower': {
      const m = at(tx - 13, ty + 7, 1, body.tilt);
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
        solid(pen(m).circle(Math.cos(a) * 6.4, Math.sin(a) * 6.4, 5).d(), 'paper');
      }
      front.push({ d: pen(m).circle(0, 0, 4.4).d(), fill: 'dark' });
      break;
    }
    case 'horns': {
      const [dx, dy] = body.horn;
      for (const side of [-1, 1]) {
        const m = at(tx + side * dx, ty + dy, 1, 0, side < 0);
        solid(pen(m).M(-5, 8).C(-4, -2, 0, -9, 9, -12).C(8, -4, 9, 3, 6, 8).Z().d(), 'paper', back);
      }
      break;
    }
    case 'propeller': {
      back.push({ d: pen(hat).M(0, 8).L(0, -9).d(), stroke: 'outline', width: EDGE, sil: true });
      solid(pen(hat).ellipse(-9.5, -10, 9, 3.8, -10).d(), 'paper');
      solid(pen(hat).ellipse(9.5, -10, 9, 3.8, 10).d(), 'paper');
      solid(pen(hat).circle(0, -10, 3.4).d(), 'dark');
      break;
    }
    case 'tophat': {
      const m = at(tx, ty + 4, 1, body.tilt - 9);
      const crown = pen(m).rrect(-12, -24, 24, 24, 3.5).d();
      solid(crown, 'dark');
      front.push({ d: pen(m).rrect(-12, -10, 24, 6, 0).d(), fill: 'light', clip: crown });
      front.push({ d: crown, stroke: 'outline', width: EDGE });
      solid(pen(m).rrect(-19, -2.5, 38, 7, 3.5).d(), 'dark');
      break;
    }
  }
  return { back, front };
}

// ---------------------------------------------------------------------------
// Putting it together
// ---------------------------------------------------------------------------

function extras(expression: AvatarExpression, body: BodyShape): AvatarLayer[] {
  const out: AvatarLayer[] = [];
  const [tx, ty] = body.top;
  if (expression === 'asleep') {
    const z = (x: number, y: number, k: number): void => {
      out.push({
        d: pen(at(x, y, k)).M(-4, -4).L(4, -4).L(-4, 4).L(4, 4).d(),
        stroke: 'outline',
        width: 6.4 * k,
        sil: true,
      });
      out.push({ d: pen(at(x, y, k)).M(-4, -4).L(4, -4).L(-4, 4).L(4, 4).d(), stroke: 'paper', width: 3 * k });
    };
    z(tx + 24, ty + 4, 1.15);
    z(tx + 36, ty - 9, 0.8);
  }
  if (expression === 'cheer') {
    const spark = (x: number, y: number, k: number): void => {
      const d = pen(at(x, y, k)).M(0, -6).Q(0.9, -0.9, 6, 0).Q(0.9, 0.9, 0, 6).Q(-0.9, 0.9, -6, 0).Q(-0.9, -0.9, 0, -6).Z().d();
      out.push({ d, fill: 'paper', stroke: 'outline', width: 2.6 * k, sil: true });
    };
    spark(tx - 34, ty + 10, 1);
    spark(tx + 35, ty + 4, 1.2);
    spark(tx + 27, ty - 12, 0.7);
  }
  return out;
}

const cache = new Map<string, AvatarLayer[]>();

/** Every layer of an avatar, back to front. Results are cached; do not mutate them. */
export function avatarLayers(spec: AvatarSpec, expression: AvatarExpression = 'idle'): AvatarLayer[] {
  const deep = isDeepColor(spec.color);
  const key = `${spec.body}|${spec.face}|${spec.accessory}|${expression}|${deep ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const body = BODIES[spec.body];
  const { back, front } = accessoryLayers(spec.accessory, body);
  const layers: AvatarLayer[] = [...back];

  // Body: fill, a crescent of shade along the lower edge, a soft highlight, then the outline.
  layers.push({ d: body.d, fill: 'base', stroke: 'outline', width: 4.2, sil: true });
  const [fx, fy] = body.face;
  layers.push({
    d: `M-20 -20L120 -20L120 120L-20 120Z${pen().ellipse(fx - 3, fy - 5, 33, 33).d()}`,
    fill: 'dark',
    opacity: 0.42,
    clip: body.d,
    evenodd: true,
  });
  layers.push({ d: pen().ellipse(body.top[0] - 12, body.top[1] + 13, 8.5, 4.6, -28).d(), fill: 'paper', opacity: 0.5, clip: body.d });
  layers.push({ d: body.d, stroke: 'outline', width: 4.2 });

  layers.push(...faceLayers(spec.face, expression, body, deep ? 'paper' : 'outline'));
  layers.push(...front);
  layers.push(...extras(expression, body));

  cache.set(key, layers);
  return layers;
}

/** Colours for the symbolic paints. */
export interface AvatarInk {
  outline: string;
  paper: string;
}

export function resolvePaint(paint: AvatarPaint, color: PlayerColor, ink: AvatarInk): string {
  switch (paint) {
    case 'base':
      return color.base;
    case 'dark':
      return color.dark;
    case 'light':
      return color.light;
    case 'outline':
      return ink.outline;
    case 'paper':
      return ink.paper;
  }
}
