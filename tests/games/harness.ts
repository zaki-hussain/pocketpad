// A whole game session with fake phones, for testing one game from the outside:
// the test plays the server and the phones, moves time on, and reads what the
// phones were sent, what the game played and what it reported at the end.
//
//   const t = playGame(game, { players: 4 });
//   t.go();                         // GO
//   t.run(2000);                    // two seconds of game time
//   t.link.event('p1', 'flap', { n: 'down' });
//   expect(t.sfx).toContain('jump');
//
// Tests that touch the stage overlay need a DOM: start the file with
// `// @vitest-environment happy-dom`.

import { estimateHudTop } from '../../client/src/host/hud-layout.ts';
import { CheckpointStore } from '../../client/src/sdk/game.ts';
import { STAGE_HEIGHT, STAGE_WIDTH, STEP_MS, safeArea } from '../../client/src/sdk/helpers.ts';
import { GameSession } from '../../client/src/sdk/session.ts';
import type { AvatarDrawOptions, GameDefinition, GameServices, HudKit, HudScore, SavedCheckpoint, SessionOutcome, Stage } from '../../client/src/sdk/types.ts';
import type { ControllerScreen } from '../../shared/controller.ts';
import type { PlayerId, PlayerPublic } from '../../shared/protocol.ts';
import type { ThemeTokens } from '../../shared/theme.ts';
import { CODE, FakeFrames, FakeLink, MemoryStorage, player } from '../sdk/fakes.ts';

/**
 * A canvas context that accepts every call and draws nothing. `measureText`
 * gives each character a fixed width, so layout code still has numbers to use,
 * and gradients take their colour stops.
 */
export function nullContext(): CanvasRenderingContext2D & { calls: number } {
  const state: Record<string | symbol, unknown> = { calls: 0 };
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'measureText') return (text: string) => ({ width: String(text).length * 10 });
      if (key === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      // Gradients and patterns: something that takes colour stops and draws nothing.
      if (key === 'createLinearGradient' || key === 'createRadialGradient' || key === 'createConicGradient' || key === 'createPattern') {
        return () => ({ addColorStop: () => {}, setTransform: () => {} });
      }
      return () => {
        (target.calls as number) += 1;
      };
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D & { calls: number };
}

/** Theme values for canvas code: plain strings and numbers, enough for any game to draw with. */
export const TEST_THEME = new Proxy({} as Record<string, unknown>, {
  get(_target, key) {
    if (typeof key !== 'string') return undefined;
    if (/^(radius|outline-width|lip|wobble|glow|weight|dur)/.test(key)) return 4;
    if (key.startsWith('font')) return 'sans-serif';
    return '#808080';
  },
}) as unknown as ThemeTokens;

export class TestStage implements Stage {
  readonly width = STAGE_WIDTH;
  readonly height = STAGE_HEIGHT;
  readonly safe = safeArea();
  readonly canvas = {} as HTMLCanvasElement;
  readonly overlay: HTMLElement;
  readonly g = nullContext();
  frames = 0;
  /** Called at the start of every drawn frame. */
  onBegin: (() => void) | null = null;
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.overlay = typeof document !== 'undefined' ? document.createElement('div') : ({ append() {}, replaceChildren() {} } as unknown as HTMLElement);
  }

  begin(): CanvasRenderingContext2D {
    this.frames += 1;
    this.onBegin?.();
    return this.g;
  }

  toStage(clientX: number, clientY: number): { x: number; y: number } {
    return { x: clientX, y: clientY };
  }

  onResize(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  reset(): void {
    this.overlay.replaceChildren();
  }
}

/** An avatar as drawn in the last frame. */
export interface DrawnAvatar {
  color: string;
  x: number;
  y: number;
  size: number;
  options: AvatarDrawOptions;
}

/** What the game asked of the HUD, newest last. */
export interface HudRecord {
  scores: (HudScore[] | null)[];
  timers: ({ endsAt: number; totalMs: number } | null)[];
  banners: string[];
  interstitials: string[];
}

export interface PlayOptions<C> {
  /** How many players, `p1`…, or the players themselves. Default 3. */
  players?: number | PlayerPublic[];
  options?: Record<string, boolean | number | string>;
  resume?: C;
  seed?: number;
}

export function playGame<C>(game: GameDefinition<C>, o: PlayOptions<C> = {}) {
  const players = Array.isArray(o.players) ? o.players : Array.from({ length: o.players ?? 3 }, (_, i) => player(`p${i + 1}`));
  const link = new FakeLink(players);
  const frames = new FakeFrames();
  const stage = new TestStage();
  const storage = new MemoryStorage();
  const checkpoints = new CheckpointStore(storage);
  const sfx: string[] = [];
  const music: (string | null)[] = [];
  const said: string[] = [];
  const hudLog: HudRecord = { scores: [], timers: [], banners: [], interstitials: [] };
  let drawn: DrawnAvatar[] = [];
  stage.onBegin = () => {
    drawn = [];
  };
  const hud: HudKit = {
    scores: (entries) => void hudLog.scores.push(entries),
    timer: (spec) => void hudLog.timers.push(spec),
    banner: (text) => void hudLog.banners.push(text),
    interstitial: (title) => {
      hudLog.interstitials.push(title);
      return Promise.resolve();
    },
    nameTag() {},
    top: () => estimateHudTop(hudLog.scores.at(-1), Boolean(hudLog.timers.at(-1))),
  };
  const services: GameServices = {
    theme: () => TEST_THEME,
    drawAvatar: (_g, avatar, x, y, size, options = {}) => void drawn.push({ color: avatar.color, x, y, size, options }),
    audio: {
      sfx: (name) => void sfx.push(name),
      music: (mood) => void music.push(mood),
      say: (text) => {
        said.push(text);
        return Promise.resolve();
      },
    },
    hud: () => hud,
  };
  const ended: SessionOutcome[] = [];
  const resume: SavedCheckpoint | null =
    o.resume === undefined
      ? null
      : { v: 1, code: CODE, gameId: game.manifest.id, options: o.options ?? {}, players: players.map((p) => p.id), state: o.resume, savedAt: link.now };

  const session = new GameSession<C>({
    game,
    link,
    frames,
    stage,
    services,
    checkpoints,
    options: o.options,
    resume,
    seed: o.seed ?? 7,
    onEnd: (outcome) => void ended.push(outcome),
  });

  /** Moves real time (and the server clock) on by `ms`, one update step per frame. */
  const run = (ms: number): void => {
    const steps = Math.round(ms / STEP_MS);
    for (let i = 0; i < steps; i++) {
      link.now += STEP_MS;
      frames.frame(STEP_MS + 1e-6);
    }
  };

  return {
    session,
    ctx: session.ctx,
    link,
    frames,
    stage,
    storage,
    checkpoints,
    sfx,
    music,
    said,
    hud: hudLog,
    ended,
    /** GO, plus the first frame (which only sets the loop's reference time). */
    go(): void {
      session.start();
      frames.frame(0);
    },
    run,
    /**
     * Runs until `done()` is true, at most `limitMs` of game time, letting promise
     * callbacks run between steps (a HUD card resolves a promise). Returns the ms it took.
     */
    async runUntil(done: () => boolean, limitMs = 600_000): Promise<number> {
      let spent = 0;
      while (!done() && spent < limitMs) {
        run(STEP_MS);
        spent += STEP_MS;
        await settle();
      }
      if (!done()) throw new Error(`still waiting after ${limitMs} ms`);
      return spent;
    },
    /** The screen this player's phone shows now: the last one sent, with its patches. */
    screen(id: PlayerId): ControllerScreen | null {
      return session.ctx.controller.get(id);
    },
    /** The avatars drawn in the last frame, in drawing order. */
    drawn(): DrawnAvatar[] {
      return drawn;
    },
    /** Where a player's avatar was drawn in the last frame. */
    avatarOf(id: PlayerId): DrawnAvatar | undefined {
      const color = link.players.find((p) => p.id === id)?.avatar.color;
      return drawn.find((d) => d.color === color);
    },
    /** The game's own last checkpoint. */
    saved(): C | null {
      return (checkpoints.load(CODE)?.state ?? null) as C | null;
    },
  };
}

/** Lets promise callbacks run (the session reports an ending on a fresh turn). */
export async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await Promise.resolve();
}
