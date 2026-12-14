// The game SDK (PLAN 3): what a game is written against, and what the host app
// uses to run one.
//
// For a game author:
//   defineGame, GameContext, GameInstance, GameManifest   the contract
//   everything in helpers.ts                              vectors, collision, cameras, easing
//   shared/controller.ts                                  controller screens and events
//
// For the host app (the runner):
//   createRegistry, resolveOptions, availability          the library and the options screen
//   createStage, browserFrames                            the drawing surface and the frame source
//   GameSession, CheckpointStore                          running one game
//
// Tests import the individual files rather than this one, because stage.ts
// needs a browser.

export * from './types.ts';
export * from './helpers.ts';
export * from './game.ts';
export * from './runtime.ts';
export * from './session.ts';
export * from './stage.ts';
