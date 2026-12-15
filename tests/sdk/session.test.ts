import { describe, expect, it, vi } from 'vitest';

import { CheckpointStore } from '../../client/src/sdk/game.ts';
import { STEP_MS, STEP_SECONDS } from '../../client/src/sdk/helpers.ts';
import { MAX_FRAME_MS } from '../../client/src/sdk/runtime.ts';
import { GameSession } from '../../client/src/sdk/session.ts';
import type { SessionOptions } from '../../client/src/sdk/session.ts';
import type { GameDefinition, Player } from '../../client/src/sdk/types.ts';
import type { ControllerScreen, PartEvent, StatusPanelPart, TimerBarPart } from '../../shared/controller.ts';
import { findPart } from '../../shared/controller.ts';
import { playerColor } from '../../shared/palette.ts';
import { STORAGE_KEYS } from '../../shared/protocol.ts';
import { CODE, FakeFrames, FakeLink, FakeStage, GAMEPAD, MemoryStorage, fakeServices, outcomes, player, probeGame, settle } from './fakes.ts';

/** A session around a probe game, with three players unless told otherwise. */
function setup<C = unknown>(
  made = probeGame<C>(),
  extra: Partial<SessionOptions<C>> & { players?: ReturnType<typeof player>[] } = {},
) {
  const { players = [player('p1'), player('p2'), player('p3')], ...options } = extra;
  const link = new FakeLink(players);
  const frames = new FakeFrames();
  const stage = new FakeStage();
  const services = fakeServices();
  const storage = new MemoryStorage();
  const checkpoints = new CheckpointStore(storage);
  const ended = outcomes();
  const session = new GameSession<C>({
    game: made.game,
    link,
    frames,
    stage,
    services,
    checkpoints,
    seed: 7,
    onEnd: ended.onEnd,
    ...options,
  });
  /** GO, plus the first frame (which only sets the loop's reference time). */
  const go = (): void => {
    session.start();
    frames.frame(0);
  };
  return { session, link, frames, stage, services, storage, checkpoints, ended: ended.list, probe: made.probe, go };
}

const TIMER_SCREEN = (timer: TimerBarPart): ControllerScreen => ({
  template: 'message',
  status: { type: 'status', id: 'status', title: 'Wait' },
  timer,
});

describe('players', () => {
  it('takes everyone who is not spectating, in seat order, with their colour', () => {
    const { probe } = setup(undefined, { players: [player('p1'), player('p2', { spectating: true }), player('p3')] });
    expect(probe.ctx.players.map((p) => [p.id, p.index])).toEqual([
      ['p1', 0],
      ['p3', 1],
    ]);
    expect(probe.ctx.players[0]!.color).toBe(playerColor(probe.ctx.players[0]!.avatar.color));
    expect(probe.ctx.player('p2')).toBeUndefined();
  });

  it('keeps a late joiner out of the game', () => {
    const { probe, link, go } = setup();
    go();
    link.join(player('p9', { spectating: true }));
    expect(probe.ctx.players.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(link.screensTo('p9')).toEqual([]);
  });

  it('takes everyone into a utility, late joiners too, and tells it who arrived', () => {
    const { probe, link, go, checkpoints } = setup(probeGame({ utility: true, minPlayers: 0 }), {
      players: [player('p1'), player('p2', { spectating: true })],
    });
    expect(probe.ctx.players.map((p) => [p.id, p.index])).toEqual([
      ['p1', 0],
      ['p2', 1],
    ]);
    go();
    const joined: Player[] = [];
    probe.ctx.on('playerJoined', (p) => {
      joined.push(p);
      probe.ctx.controller.set(p, TIMER_SCREEN({ type: 'timer', id: 't', endsAt: 0, durationMs: 1000 }));
    });
    link.join(player('p9', { spectating: true }));
    expect(joined.map((p) => [p.id, p.index])).toEqual([['p9', 2]]);
    expect(probe.ctx.player('p9')).toBe(joined[0]);
    // The screen it was given is the one it has; the attach that follows the join sends nothing more.
    expect(link.screensTo('p9')).toHaveLength(1);
    probe.ctx.checkpoint({});
    expect(checkpoints.load(CODE)?.players).toEqual(['p1', 'p2', 'p9']);
  });

  it('follows a name change without replacing the player object', () => {
    const { probe, link } = setup();
    const p1 = probe.ctx.player('p1')!;
    link.change('p1', { name: 'Sam' });
    expect(probe.ctx.player('p1')).toBe(p1);
    expect(p1.name).toBe('Sam');
  });

  it('removes a player who leaves mid-game and tells the game', () => {
    const { probe, link, go, ended } = setup();
    go();
    const left: Player[] = [];
    probe.ctx.on('playerLeft', (p) => left.push(p));
    const p2 = probe.ctx.player('p2')!;
    link.axis('p2', 'move', 1, 0);
    link.remove('p2');
    expect(left).toEqual([p2]);
    expect(probe.ctx.players.map((p) => [p.id, p.index])).toEqual([
      ['p1', 0],
      ['p3', 2],
    ]);
    expect(probe.ctx.input.axis('p2', 'move')).toEqual({ x: 0, y: 0 });
    // Nothing more is sent to someone who has gone, and nothing breaks trying.
    const before = link.sent.length;
    probe.ctx.controller.set(p2, GAMEPAD);
    probe.ctx.controller.patch('p2', 'status', { title: 'Gone' });
    expect(link.sent.length).toBe(before);
    expect(ended).toEqual([]);
  });

  it('ends the game cleanly when too few players are left', async () => {
    const { link, go, ended, session, frames, storage } = setup();
    go();
    link.remove('p1');
    expect(session.state).toBe('running');
    link.remove('p2');
    await settle();
    expect(ended).toEqual([{ type: 'aborted', reason: 'too-few-players' }]);
    expect(session.state).toBe('ended');
    expect(frames.waiting).toBe(false);
    expect(storage.items.has(STORAGE_KEYS.checkpoint)).toBe(false);
  });

  it('reports disconnects and reconnects, with the controller restored before the game hears', () => {
    const { probe, link, go } = setup();
    go();
    const events: string[] = [];
    probe.ctx.on('playerDisconnected', (p) => events.push(`off:${p.id}:${p.connected}`));
    probe.ctx.on('playerReconnected', (p) => events.push(`on:${p.id}:${p.connected}:${link.screensTo(p.id).length}`));
    link.disconnect('p2');
    link.reconnect('p2');
    // One screen at create, one again at GO, one for the phone that came back.
    expect(events).toEqual(['off:p2:false', 'on:p2:true:3']);
  });

  it('redraws the score strip when a phone drops or comes back, without the game resending', () => {
    const { probe, link, services, go } = setup();
    go();
    const hud = services.hud({} as never);
    const drawn: string[] = [];
    hud.scores = (entries) => {
      drawn.push((entries ?? []).map((e) => `${e.playerId}:${probe.ctx.players.find((p) => p.id === e.playerId)?.connected}`).join(','));
    };
    // Nothing is redrawn before the game has sent a strip.
    link.disconnect('p3');
    link.reconnect('p3');
    expect(drawn).toEqual([]);
    probe.ctx.hud.scores([{ playerId: 'p1', value: 1 }, { playerId: 'p2', value: 0 }]);
    link.disconnect('p2');
    link.reconnect('p2');
    expect(drawn).toEqual(['p1:true,p2:true', 'p1:true,p2:false', 'p1:true,p2:true']);
  });
});

describe('controller', () => {
  it('sends one screen to everyone and remembers it per player', () => {
    const { probe, link } = setup();
    expect(link.sent).toHaveLength(1);
    expect(link.sent[0]!.to).toEqual(['p1', 'p2', 'p3']);
    expect(link.sent[0]!.d[0]).toBe('s');
    expect(probe.ctx.controller.get('p1')).toEqual(GAMEPAD);
    expect(probe.ctx.controller.get('p1')).not.toBe(probe.ctx.controller.get('p2'));
  });

  it('folds patches into the remembered screen', () => {
    const { probe, link } = setup();
    probe.ctx.controller.patch('p1', 'status', { hearts: { filled: 1, total: 3 }, title: 'Ouch' });
    probe.ctx.controller.patch('p1', 'status', { title: null });
    expect(link.patchesTo('p1')).toEqual([
      { partId: 'status', patch: { hearts: { filled: 1, total: 3 }, title: 'Ouch' }, rev: link.revOf('p1') },
      { partId: 'status', patch: { title: null }, rev: link.revOf('p1') },
    ]);
    const status = findPart(probe.ctx.controller.get('p1')!, 'status') as StatusPanelPart;
    expect(status.hearts).toEqual({ filled: 1, total: 3 });
    expect('title' in status).toBe(false);
    expect((findPart(probe.ctx.controller.get('p2')!, 'status') as StatusPanelPart).hearts).toEqual({ filled: 3, total: 3 });
    expect(link.patchesTo('p2')).toEqual([]);
  });

  it('re-sends the current screen, patches included, as a new revision when the phone session changes', () => {
    const { probe, link, go } = setup();
    go();
    probe.ctx.controller.patch('p2', 'status', { hearts: { filled: 2, total: 3 } });
    const first = link.revOf('p2')!;

    link.refresh('p2'); // too quick for `connected` to flip
    // One at create, one again at GO, one for the refreshed phone.
    const screens = link.screensTo('p2');
    expect(screens).toHaveLength(3);
    expect(screens[2]!.rev).toBeGreaterThan(first);
    expect((findPart(screens[2]!.screen!, 'status') as StatusPanelPart).hearts).toEqual({ filled: 2, total: 3 });
    expect(link.screensTo('p1')).toHaveLength(2);

    // Coming back after a real disconnect sends it once, not twice.
    link.disconnect('p2');
    link.reconnect('p2');
    expect(link.screensTo('p2')).toHaveLength(4);
  });

  it('sends every screen again at GO and when the host link returns, so a dropped answer reopens', () => {
    const { probe, link, go } = setup();
    const seen: string[] = [];
    probe.ctx.input.on('fire', 'down', (p) => seen.push(p.id));
    const practising = link.revOf('p1')!;
    // Before GO a press is practice: the phone reacts, the game does not.
    link.event('p1', 'fire', { n: 'down' });
    expect(seen).toEqual([]);
    go();
    for (const id of ['p1', 'p2', 'p3']) expect(link.screensTo(id)).toHaveLength(2);
    expect(link.revOf('p1')).toBeGreaterThan(practising);
    // A press made as the copy arrives, stamped with the screen it replaced, still counts.
    link.event('p1', 'fire', { n: 'down' }, practising);
    link.event('p2', 'fire', { n: 'down' });
    expect(seen).toEqual(['p1', 'p2']);
    // The host's link drops and comes back: every phone gets its screen again.
    link.hostDown();
    link.hostUp();
    for (const id of ['p1', 'p2', 'p3']) expect(link.screensTo(id)).toHaveLength(3);
  });

  it('takes a phone saying a press is still held as held, never as a new press', () => {
    const { probe, link, go, frames } = setup();
    go();
    const seen: string[] = [];
    probe.ctx.input.on('fire', (p, e) => seen.push(`${p.id}:${e.n}`));
    // The host's link drops while p1 holds Fire: what was held is forgotten.
    link.event('p1', 'fire', { n: 'down' });
    frames.steps(1);
    link.hostDown();
    link.hostUp();
    expect(probe.ctx.input.held('p1', 'fire')).toBe(false);
    // The screen comes again; the phone says Fire is still down.
    link.event('p1', 'fire', { n: 'down', again: true });
    expect(probe.ctx.input.held('p1', 'fire')).toBe(true);
    expect(probe.ctx.input.pressed('p1', 'fire')).toBe(false);
    expect(seen).toEqual(['p1:down']);
    link.event('p1', 'fire', { n: 'up', ms: 900 });
    expect(probe.ctx.input.held('p1', 'fire')).toBe(false);
    expect(seen).toEqual(['p1:down', 'p1:up']);
  });

  it('does not take events from a screen the game replaced, only from one sent again unchanged', () => {
    const { probe, link, go } = setup();
    go();
    const seen: string[] = [];
    probe.ctx.input.on('fire', 'down', (p) => seen.push(p.id));
    const old = link.revOf('p1')!;
    probe.ctx.controller.set('p1', { ...GAMEPAD });
    link.event('p1', 'fire', { n: 'down' }, old);
    expect(seen).toEqual([]);
    link.event('p1', 'fire', { n: 'down' });
    expect(seen).toEqual(['p1']);
  });

  it('rejects a malformed screen', () => {
    const { probe } = setup();
    const twice: ControllerScreen = { ...GAMEPAD, right: [{ type: 'button', id: 'move', label: 'Oops' }] };
    expect(() => probe.ctx.controller.set('all', twice)).toThrow(/used twice/);
  });

  it('skips a patch for a part not on a player\'s screen, with a warning while developing', () => {
    const { probe, link } = setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const before = link.sent.length;
    probe.ctx.controller.set('p2', { template: 'message', status: { type: 'status', id: 'out', title: 'Out' } });
    const sentBefore = link.sent.length;
    // p2 is out: their screen has no hearts. The others' hearts still change.
    expect(() => probe.ctx.controller.patch('all', 'status', { hearts: { filled: 1, total: 3 } })).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/"status".*p2: skipped/);
    expect(link.patchesTo('p1').at(-1)?.patch).toEqual({ hearts: { filled: 1, total: 3 } });
    expect(link.patchesTo('p2')).toEqual([]);
    expect(link.sent.length).toBeGreaterThan(sentBefore);
    expect(before).toBeLessThan(sentBefore);
    expect(() => probe.ctx.controller.patch('p1', 'nope', { title: 'x' })).not.toThrow();
    warn.mockRestore();
  });

  it('takes the controllers away when the game is destroyed', () => {
    const { link, session, probe, stage, go } = setup();
    go();
    session.destroy();
    expect(link.screensTo('p1').at(-1)!.screen).toBeNull();
    expect(probe.destroys).toBe(1);
    expect(stage.resets).toBe(1);
    expect(session.state).toBe('destroyed');
    session.destroy();
    expect(probe.destroys).toBe(1);
  });

  it('still restores a phone after the game has ended, until it is destroyed', () => {
    const { probe, link, go, session } = setup();
    go();
    probe.ctx.controller.set('p1', { template: 'message', status: { type: 'status', id: 'status', place: 1 } });
    probe.ctx.end({ placements: [['p1'], ['p2'], ['p3']] });
    link.refresh('p1');
    expect(link.screensTo('p1').at(-1)!.screen).toMatchObject({ status: { place: 1 } });
    session.destroy();
    const count = link.sent.length;
    link.refresh('p1');
    expect(link.sent.length).toBe(count);
  });

  it('buzzes a phone', () => {
    const { probe, link } = setup();
    probe.ctx.controller.buzz('p3', 'hit');
    expect(link.to('p3').at(-1)).toEqual(['b', 'hit']);
  });
});

describe('input', () => {
  it('keeps the latest axis value and button state', () => {
    const { probe, link, go, frames } = setup();
    go();
    link.axis('p1', 'move', 0.5, -1);
    link.axis('p1', 'move', 0.25, 0);
    expect(probe.ctx.input.axis('p1', 'move')).toEqual({ x: 0.25, y: 0 });
    expect(probe.ctx.input.axis(probe.ctx.player('p2')!, 'move')).toEqual({ x: 0, y: 0 });

    link.event('p1', 'fire', { n: 'down' });
    expect(probe.ctx.input.held('p1', 'fire')).toBe(true);
    expect(probe.ctx.input.pressed('p1', 'fire')).toBe(true);
    frames.steps(1); // "pressed" lasts one update
    expect(probe.ctx.input.pressed('p1', 'fire')).toBe(false);
    expect(probe.ctx.input.held('p1', 'fire')).toBe(true);
    link.event('p1', 'fire', { n: 'up', ms: 300 });
    expect(probe.ctx.input.held('p1', 'fire')).toBe(false);
    expect(probe.ctx.input.released('p1', 'fire')).toBe(true);
  });

  it('never lets a stick read longer than 1', () => {
    const { probe, link, go } = setup();
    go();
    link.message('p1', ['a', 'move', 100, 100]);
    const { x, y } = probe.ctx.input.axis('p1', 'move');
    expect(Math.hypot(x, y)).toBeCloseTo(1);
  });

  it('delivers events in order to handlers, by part and by name', () => {
    const { probe, link, go } = setup();
    go();
    const all: string[] = [];
    const downs: string[] = [];
    probe.ctx.input.on('fire', (p, e) => all.push(`${p.id}:${e.n}`));
    const off = probe.ctx.input.on('fire', 'down', (p) => downs.push(p.id));
    link.event('p1', 'fire', { n: 'down' });
    link.event('p2', 'fire', { n: 'down' });
    link.event('p1', 'fire', { n: 'up', ms: 120 });
    off();
    link.event('p3', 'fire', { n: 'down' });
    expect(all).toEqual(['p1:down', 'p2:down', 'p1:up', 'p3:down']);
    expect(downs).toEqual(['p1', 'p2']);
  });

  it('drops events stamped with the revision of a replaced screen', () => {
    const { probe, link, go } = setup();
    go();
    const seen: PartEvent[] = [];
    probe.ctx.input.on('fire', (_p, e) => seen.push(e));
    const old = link.revOf('p1')!;
    probe.ctx.controller.set('p1', GAMEPAD);
    link.event('p1', 'fire', { n: 'down' }, old);
    expect(seen).toEqual([]);
    expect(probe.ctx.input.held('p1', 'fire')).toBe(false);
    link.event('p1', 'fire', { n: 'down' });
    expect(seen).toEqual([{ n: 'down' }]);
  });

  it('drops input for parts that are not on the screen, and junk', () => {
    const { probe, link, go } = setup();
    go();
    const seen: PartEvent[] = [];
    probe.ctx.input.on('status', (_p, e) => seen.push(e));
    probe.ctx.input.on('fire', (_p, e) => seen.push(e));
    link.axis('p1', 'fire', 1, 1); // a button is not a stick
    link.axis('p1', 'ghost', 1, 1);
    link.event('p1', 'status', { n: 'down' }); // a status panel emits nothing
    link.message('p1', ['e', 'fire', { n: 'explode' }, link.revOf('p1')]);
    link.message('p1', ['a', 'move', 'left', null]);
    link.message('p1', 'hello');
    link.message('nobody', ['e', 'fire', { n: 'down' }, link.revOf('p1')]);
    expect(seen).toEqual([]);
    expect(probe.ctx.input.axis('p1', 'fire')).toEqual({ x: 0, y: 0 });
    expect(probe.ctx.input.axis('p1', 'move')).toEqual({ x: 0, y: 0 });
  });

  it('zeroes a player on disconnect and on a new phone session', () => {
    const { probe, link, go } = setup();
    go();
    const hold = (): void => {
      link.axis('p1', 'move', 1, 0);
      link.event('p1', 'fire', { n: 'down' });
    };
    hold();
    link.axis('p2', 'move', 0, 1);
    link.disconnect('p1');
    expect(probe.ctx.input.axis('p1', 'move')).toEqual({ x: 0, y: 0 });
    expect(probe.ctx.input.held('p1', 'fire')).toBe(false);
    expect(probe.ctx.input.axis('p2', 'move')).toEqual({ x: 0, y: 1 });

    link.reconnect('p1');
    hold();
    link.refresh('p1');
    expect(probe.ctx.input.axis('p1', 'move')).toEqual({ x: 0, y: 0 });
    expect(probe.ctx.input.held('p1', 'fire')).toBe(false);
  });

  it('zeroes sticks and buttons that are not on a new screen, and keeps the ones that are', () => {
    const { probe, link, go } = setup();
    go();
    link.axis('p1', 'move', 1, 0);
    link.event('p1', 'fire', { n: 'down' });
    probe.ctx.controller.set('p1', { template: 'gamepad', left: { type: 'joystick', id: 'move' }, right: [{ type: 'button', id: 'jump', label: 'Jump' }] });
    expect(probe.ctx.input.axis('p1', 'move')).toEqual({ x: 1, y: 0 });
    expect(probe.ctx.input.held('p1', 'fire')).toBe(false);
  });

  it('ignores presses made before GO but knows what is held at GO', () => {
    const { probe, link, session, frames } = setup();
    const seen: string[] = [];
    probe.ctx.input.on('fire', (_p, e) => seen.push(e.n));
    link.event('p1', 'fire', { n: 'down' });
    session.start();
    frames.frame(0);
    expect(seen).toEqual([]);
    expect(probe.ctx.input.pressed('p1', 'fire')).toBe(false);
    expect(probe.ctx.input.held('p1', 'fire')).toBe(true);
  });

  it('tidies what phones send before the game sees it', () => {
    const { probe, link, go } = setup();
    go();
    probe.ctx.controller.set('p1', {
      template: 'form',
      content: { type: 'choice', id: 'vote', options: [{ id: 'a' }, { id: 'b' }, { id: 'c', disabled: true }] },
    });
    probe.ctx.controller.set('p2', { template: 'form', content: { type: 'text', id: 'guess', maxLength: 5 } });
    const votes: string[][] = [];
    const guesses: string[] = [];
    probe.ctx.input.on('vote', 'choose', (_p, e) => votes.push(e.ids));
    probe.ctx.input.on('guess', 'text', (_p, e) => guesses.push(e.text));
    link.event('p1', 'vote', { n: 'choose', ids: ['c'] }); // disabled
    link.event('p1', 'vote', { n: 'choose', ids: ['a', 'b'] }); // more than max
    link.event('p1', 'vote', { n: 'choose', ids: ['zzz'] }); // not an option
    link.event('p1', 'vote', { n: 'choose', ids: [] }); // fewer than min
    link.event('p1', 'vote', { n: 'choose', ids: ['b'] });
    link.event('p2', 'guess', { n: 'text', text: '  banana  boat ' });
    link.event('p2', 'guess', { n: 'text', text: '   ' });
    expect(votes).toEqual([['b']]);
    expect(guesses).toEqual(['banan']);
  });
});

describe('loop and clock', () => {
  it('does not run before GO', () => {
    const { probe, frames, session } = setup();
    expect(session.state).toBe('ready');
    expect(frames.waiting).toBe(false);
    expect(probe.starts).toBe(0);
    expect(probe.ctx.time.now()).toBe(0);
  });

  it('steps at a fixed 60 Hz whatever the frame rate, and draws once per frame', () => {
    const { probe, frames, go, session, services } = setup(probeGame({ music: 'action' }));
    go();
    expect(probe.starts).toBe(1);
    expect(session.state).toBe('running');
    expect(services.music).toEqual(['action']);
    frames.frame(STEP_MS * 3 + 1); // a slow frame: three steps, one draw
    expect(probe.updates).toBe(3);
    expect(probe.renders).toBe(2); // the first frame drew too
    frames.frame(STEP_MS / 2); // a fast frame: no step yet, still a draw
    expect(probe.updates).toBe(3);
    expect(probe.renders).toBe(3);
    frames.frame(STEP_MS / 2);
    expect(probe.updates).toBe(4);
    expect(probe.ctx.time.now()).toBeCloseTo(STEP_MS * 4);
  });

  it('passes seconds to update', () => {
    const dts: number[] = [];
    const { frames, go } = setup(probeGame({}, { update: (dt) => dts.push(dt) }));
    go();
    frames.steps(2);
    expect(dts).toEqual([STEP_SECONDS, STEP_SECONDS]);
  });

  it('stops while paused and resumes without a time jump', () => {
    const { probe, frames, go, session } = setup();
    go();
    frames.steps(10);
    expect(probe.updates).toBe(10);
    const at = probe.ctx.time.now();

    session.setPaused(true);
    expect(session.state).toBe('frozen');
    expect(frames.waiting).toBe(false);
    expect(probe.pauses).toEqual([true]);
    frames.frame(60_000); // a minute on the pause screen
    expect(probe.updates).toBe(10);
    expect(probe.ctx.time.now()).toBe(at);

    session.setPaused(false);
    expect(probe.pauses).toEqual([true, false]);
    frames.frame(0); // first frame back only sets the reference time
    expect(probe.updates).toBe(10);
    frames.steps(1);
    expect(probe.updates).toBe(11);
    expect(probe.ctx.time.now()).toBeCloseTo(at + STEP_MS);
  });

  it('treats a stalled frame as a short one', () => {
    const { probe, frames, go } = setup();
    go();
    frames.frame(10_000); // the tab was in the background
    expect(probe.updates).toBeGreaterThanOrEqual(Math.floor(MAX_FRAME_MS / STEP_MS) - 1);
    expect(probe.updates).toBeLessThanOrEqual(Math.ceil(MAX_FRAME_MS / STEP_MS));
  });

  it('stops while the host connection is down, zeroes input, and carries on after', () => {
    const { probe, frames, go, session, link } = setup();
    go();
    frames.steps(5);
    link.axis('p1', 'move', 1, 0);
    link.hostDown();
    expect(session.state).toBe('frozen');
    expect(frames.waiting).toBe(false);
    expect(probe.ctx.input.axis('p1', 'move')).toEqual({ x: 0, y: 0 });
    link.hostUp();
    expect(session.state).toBe('running');
    frames.frame(0);
    frames.steps(1);
    expect(probe.updates).toBe(6);
  });

  it('stays frozen until both the pause and the connection are cleared', () => {
    const { frames, go, session, link } = setup();
    go();
    session.setPaused(true);
    link.hostDown();
    session.setPaused(false);
    expect(frames.waiting).toBe(false);
    link.hostUp();
    expect(frames.waiting).toBe(true);
  });

  it('runs timers on the game clock, in order', () => {
    const { probe, frames, go, session } = setup();
    const fired: string[] = [];
    go();
    probe.ctx.time.after(100, () => fired.push('b'));
    probe.ctx.time.after(50, () => fired.push('a'));
    const cancel = probe.ctx.time.after(60, () => fired.push('never'));
    const stop = probe.ctx.time.every(40, () => fired.push('tick'));
    cancel();
    frames.steps(3); // 50 ms
    expect(fired).toEqual(['tick', 'a']);
    session.setPaused(true);
    frames.frame(5_000);
    expect(fired).toEqual(['tick', 'a']);
    session.setPaused(false);
    frames.frame(0);
    frames.steps(4); // 116.7 ms
    expect(fired).toEqual(['tick', 'a', 'tick', 'b']);
    stop();
    frames.steps(10);
    expect(fired).toHaveLength(4);
  });

  it('holds submissions made while paused and delivers them on resume', () => {
    const { probe, link, go, session } = setup();
    go();
    probe.ctx.controller.set('p1', { template: 'form', content: { type: 'text', id: 'guess', maxLength: 20 } });
    const seen: string[] = [];
    probe.ctx.input.on('guess', 'text', (_p, e) => seen.push(e.text));
    probe.ctx.input.on('fire', 'down', () => seen.push('fire'));
    session.setPaused(true);
    link.event('p1', 'guess', { n: 'text', text: 'cat' });
    link.event('p2', 'fire', { n: 'down' }); // a press during the pause is not replayed
    expect(seen).toEqual([]);
    session.setPaused(false);
    expect(seen).toEqual(['cat']);
    expect(probe.ctx.input.held('p2', 'fire')).toBe(true);
  });

  it('redraws once when the stage is resized while paused', () => {
    const { probe, go, session, stage } = setup();
    go();
    session.setPaused(true);
    const before = probe.renders;
    stage.resize();
    expect(probe.renders).toBe(before + 1);
  });

  it('stops a game that throws instead of hanging the room', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const boom = new Error('boom');
    const { frames, go, ended, session } = setup(
      probeGame(
        {},
        {
          update: () => {
            throw boom;
          },
        },
      ),
    );
    go();
    frames.steps(1);
    await settle();
    expect(ended).toEqual([{ type: 'aborted', reason: 'error', error: boom }]);
    expect(session.state).toBe('ended');
    expect(frames.waiting).toBe(false);
    quiet.mockRestore();
  });
});

describe('beats', () => {
  it('anchors a tap zone beat on the server clock, the next beat the given game time away', () => {
    const { probe, link, go } = setup();
    go();
    expect(probe.ctx.time.beat(500)).toEqual({ at: link.now, everyMs: 500 });
    expect(probe.ctx.time.beat(400, 120)).toEqual({ at: link.now + 120, everyMs: 400 });
  });

  it('gives the server clock for props set on it, such as a cooldown', () => {
    const { probe, link, go } = setup();
    go();
    expect(probe.ctx.time.serverNow()).toBe(link.now);
    link.now += 2_500;
    expect(probe.ctx.time.serverNow()).toBe(link.now);
  });
});

describe('timer bars', () => {
  it('freezes with the game clock and restarts with the time that was left', () => {
    const { probe, link, go, session } = setup();
    go();
    probe.ctx.controller.set('p1', TIMER_SCREEN(probe.ctx.time.timerBar('t', 30_000)));
    const sent = link.screensTo('p1').at(-1)!;
    expect(sent.screen).toMatchObject({ timer: { endsAt: link.now + 30_000, durationMs: 30_000 } });

    link.now += 10_000;
    session.setPaused(true);
    expect(link.patchesTo('p1').at(-1)).toEqual({ partId: 't', patch: { pausedLeftMs: 20_000 }, rev: sent.rev });

    link.now += 60_000;
    session.setPaused(false);
    expect(link.patchesTo('p1').at(-1)).toEqual({ partId: 't', patch: { endsAt: link.now + 20_000, pausedLeftMs: null }, rev: sent.rev });
    const timer = findPart(probe.ctx.controller.get('p1')!, 't') as TimerBarPart;
    expect(timer.endsAt).toBe(link.now + 20_000);
    expect('pausedLeftMs' in timer).toBe(false);
    expect(link.patchesTo('p2')).toEqual([]);
  });

  it('holds a timer set before GO until GO', () => {
    const { link, session } = setup(
      probeGame({}, { create: (ctx) => ctx.controller.set('p1', TIMER_SCREEN(ctx.time.timerBar('t', 5_000))) }),
    );
    expect(link.screensTo('p1').at(-1)!.screen).toMatchObject({ timer: { pausedLeftMs: 5_000 } });
    link.now += 8_000; // how-to-play and the countdown
    session.start();
    expect(link.patchesTo('p1').at(-1)!.patch).toEqual({ endsAt: link.now + 5_000, pausedLeftMs: null });
  });

  it('leaves alone a timer the game paused itself', () => {
    const { probe, link, go, session } = setup();
    go();
    probe.ctx.controller.set('p1', TIMER_SCREEN({ type: 'timer', id: 't', endsAt: 0, durationMs: 9_000, pausedLeftMs: 4_000 }));
    session.setPaused(true);
    session.setPaused(false);
    expect(link.patchesTo('p1')).toEqual([]);
  });

  it('brings phones up to date after the host connection returns', () => {
    const { probe, link, go } = setup();
    go();
    probe.ctx.controller.set('p1', TIMER_SCREEN(probe.ctx.time.timerBar('t', 30_000)));
    const rev = link.revOf('p1')!;
    link.now += 5_000;
    link.hostDown(); // the freeze cannot be announced: nothing can be sent
    const sentWhileDown = link.sent.length;
    link.now += 12_000;
    link.hostUp();
    expect(link.sent.length).toBeGreaterThan(sentWhileDown);
    // The phone missed something, so it gets the whole screen again, running.
    const latest = link.screensTo('p1').at(-1)!;
    expect(latest.rev).toBeGreaterThan(rev);
    expect(latest.screen).toMatchObject({ timer: { endsAt: link.now + 25_000 } });
    expect('pausedLeftMs' in (latest.screen as { timer: object }).timer).toBe(false);
  });
});

describe('ending', () => {
  it('reports placements and the score changes, then stops', async () => {
    const { probe, frames, go, ended, session, storage } = setup();
    go();
    probe.ctx.checkpoint({ round: 2 });
    expect(storage.items.has(STORAGE_KEYS.checkpoint)).toBe(true);
    probe.ctx.end({ placements: [['p2'], ['p1', 'p3']], awards: [{ playerId: 'p1', title: 'Most hits' }] });
    expect(session.state).toBe('ended');
    expect(frames.waiting).toBe(false);
    expect(ended).toEqual([]); // told on a fresh turn, not from inside the game's own call
    await settle();
    expect(ended).toEqual([
      {
        type: 'finished',
        result: { placements: [['p2'], ['p1', 'p3']], awards: [{ playerId: 'p1', title: 'Most hits' }] },
        deltas: [
          { playerId: 'p2', points: 10, win: true },
          { playerId: 'p1', points: 7, win: false },
          { playerId: 'p3', points: 7, win: false },
        ],
      },
    ]);
    expect(session.outcome).toBe(ended[0]);
    expect(storage.items.has(STORAGE_KEYS.checkpoint)).toBe(false);
    // Ending twice, or anything after the end, does nothing.
    probe.ctx.end({ placements: [['p1']] });
    probe.ctx.checkpoint({ round: 3 });
    await settle();
    expect(ended).toHaveLength(1);
    expect(storage.items.has(STORAGE_KEYS.checkpoint)).toBe(false);
  });

  it('leaves out people who left, spectators and repeats', async () => {
    const { probe, link, go, ended } = setup(undefined, { players: [player('p1'), player('p2'), player('p3'), player('p4', { spectating: true })] });
    go();
    link.remove('p3');
    probe.ctx.end({ placements: [['p3'], ['p1', 'p4'], ['p2', 'p1']], awards: [{ playerId: 'p3', title: 'Gone' }] });
    await settle();
    expect(ended[0]).toMatchObject({ type: 'finished', result: { placements: [['p1'], ['p2']], awards: [] } });
  });

  it('never scores a utility, and does not need players', async () => {
    const { probe, go, ended, session } = setup(probeGame({ utility: true, minPlayers: 0 }), { players: [] });
    go();
    expect(session.state).toBe('running');
    probe.ctx.end({ placements: [] });
    await settle();
    expect(ended).toEqual([{ type: 'finished', result: { placements: [] }, deltas: [] }]);
  });

  it('does not report an ending to a runner that already destroyed it', async () => {
    const { probe, go, ended, session } = setup();
    go();
    probe.ctx.end({ placements: [['p1']] });
    session.destroy();
    await settle();
    expect(ended).toEqual([]);
  });
});

describe('checkpoints', () => {
  interface Save {
    round: number;
  }

  it('saves a record from the moment the game is created', () => {
    const { checkpoints } = setup(probeGame({ options: [{ type: 'toggle', id: 'doctor', label: 'Doctor', default: false }] }), { options: { doctor: true } });
    expect(checkpoints.load(CODE)).toMatchObject({ v: 1, code: CODE, gameId: 'test-game', options: { doctor: true }, players: ['p1', 'p2', 'p3'], state: null });
  });

  it('restores the last checkpoint, the options and the seats after a refresh', () => {
    const first = setup(probeGame<Save>({ options: [{ type: 'stepper', id: 'mafia', label: 'Mafia', min: 1, max: 3, default: 1 }] }), { options: { mafia: 2 } });
    first.go();
    first.link.remove('p2');
    first.probe.ctx.checkpoint({ round: 1 });
    first.probe.ctx.checkpoint({ round: 2 });
    const saved = first.checkpoints.load(CODE)!;

    // The page reloads: a new session, the same storage, someone new in the room.
    const made = probeGame<Save>({ options: [{ type: 'stepper', id: 'mafia', label: 'Mafia', min: 1, max: 3, default: 1 }] });
    const second = setup(made, { resume: saved, players: [player('p1'), player('p3'), player('p9')], options: { mafia: 3 } });
    expect(second.session.resumed).toBe(true);
    expect(second.probe.resume).toEqual({ round: 2 });
    expect(second.session.options).toEqual({ mafia: 2 });
    expect(second.probe.ctx.players.map((p) => [p.id, p.index])).toEqual([
      ['p1', 0],
      ['p3', 2],
    ]);
  });

  it('clears the screens of the page before for anyone the resumed game gives nothing until GO', () => {
    const first = setup();
    first.go();
    first.probe.ctx.checkpoint({ round: 2 });
    const saved = first.checkpoints.load(CODE)!;
    // This game sends its screens at GO, and gives p1 one already in create.
    const late = probeGame<Save>();
    const second = setup(
      {
        probe: late.probe,
        game: {
          manifest: late.game.manifest,
          create(ctx, resume) {
            late.probe.ctx = ctx;
            late.probe.resume = resume;
            ctx.controller.set('p1', GAMEPAD);
            return { start: () => ctx.controller.set('all', GAMEPAD), destroy() {} };
          },
        },
      },
      { resume: saved },
    );
    expect(second.link.screensTo('p1').map((x) => x.screen)).toEqual([GAMEPAD]);
    // No stale score or answer until the game sends something: the phone shows its own screen.
    expect(second.link.screensTo('p2').map((x) => x.screen)).toEqual([null]);
    expect(second.link.screensTo('p3').map((x) => x.screen)).toEqual([null]);
    second.go();
    expect(second.link.screensTo('p2').at(-1)?.screen).toEqual(GAMEPAD);
  });

  it('remembers that the phones were quiet, and keeps them quiet through a resume', () => {
    const night: ControllerScreen = { template: 'message', status: { type: 'status', id: 'night', icon: 'moon' }, quiet: true };
    const first = setup();
    first.go();
    first.probe.ctx.checkpoint({ round: 2 });
    expect(first.checkpoints.load(CODE)?.quiet).toBeUndefined();
    // Night falls after the checkpoint: the record learns it without a new checkpoint.
    first.probe.ctx.controller.set('all', night);
    expect(first.checkpoints.load(CODE)).toMatchObject({ state: { round: 2 }, quiet: true });
    const saved = first.checkpoints.load(CODE)!;

    // A game that sends nothing until GO: its phones get a blank quiet screen through the countdown.
    const late = probeGame<Save>();
    const second = setup(
      {
        probe: late.probe,
        game: {
          manifest: late.game.manifest,
          create(ctx, resume) {
            late.probe.ctx = ctx;
            late.probe.resume = resume;
            return { destroy() {} };
          },
        },
      },
      { resume: saved },
    );
    for (const id of ['p1', 'p2', 'p3']) expect(second.link.screensTo(id).at(-1)?.screen?.quiet).toBe(true);
    expect(second.checkpoints.load(CODE)?.quiet).toBe(true);

    // Day breaks: loud screens, and the record says so.
    first.probe.ctx.controller.set('p1', GAMEPAD);
    expect(first.checkpoints.load(CODE)?.quiet).toBeUndefined();
  });

  it('starts the game afresh when it was refreshed before its first checkpoint', () => {
    const first = setup();
    const second = setup(undefined, { resume: first.checkpoints.load(CODE) });
    expect(second.session.resumed).toBe(true);
    expect(second.probe.resume).toBeUndefined();
  });

  it('ignores a checkpoint that belongs to another game', () => {
    const first = setup();
    const { session, probe } = setup(probeGame({ id: 'other-game' }), { resume: first.checkpoints.load(CODE) });
    expect(session.resumed).toBe(false);
    expect(probe.resume).toBeUndefined();
  });

  it('discards a checkpoint whose room is gone', () => {
    const { checkpoints, storage } = setup();
    expect(checkpoints.load('000000')).toBeNull();
    expect(storage.items.has(STORAGE_KEYS.checkpoint)).toBe(false);
    expect(checkpoints.load(CODE)).toBeNull();
  });

  it('forgets the checkpoint when the game is quit', () => {
    const { session, storage, go } = setup();
    go();
    session.destroy();
    expect(storage.items.has(STORAGE_KEYS.checkpoint)).toBe(false);
  });

  it('refuses a checkpoint that is not plain data', () => {
    const { probe } = setup();
    const loop: { self?: unknown } = {};
    loop.self = loop;
    expect(() => probe.ctx.checkpoint(loop)).toThrow(/plain JSON/);
  });

  it('falls back to memory when storage is unavailable', () => {
    const store = new CheckpointStore(null);
    store.save({ v: 1, code: CODE, gameId: 'g', options: {}, players: [], state: 1, savedAt: 0 });
    expect(store.load(CODE)?.state).toBe(1);
    store.clear();
    expect(store.load(CODE)).toBeNull();
  });

  it('cleans up and rethrows when a game fails to build', () => {
    const link = new FakeLink([player('p1'), player('p2')]);
    const storage = new MemoryStorage();
    const stage = new FakeStage();
    const game: GameDefinition = {
      manifest: probeGame().game.manifest,
      create: () => {
        throw new Error('bad map');
      },
    };
    expect(
      () => new GameSession({ game, link, stage, frames: new FakeFrames(), services: fakeServices(), checkpoints: new CheckpointStore(storage), onEnd: () => undefined }),
    ).toThrow('bad map');
    expect(storage.items.has(STORAGE_KEYS.checkpoint)).toBe(false);
    expect(stage.resets).toBe(1);
  });
});
