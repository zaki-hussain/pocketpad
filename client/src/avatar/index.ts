// Avatars (PLAN 7.4): one spec, two renderers that draw the same geometry.

export { AVATAR_BODY_CENTER, AVATAR_BODY_SCALE, AVATAR_BOX, avatarLayers, isDeepColor } from './model.ts';
export type { AvatarInk, AvatarLayer, AvatarPaint } from './model.ts';
export { avatarMarkup, avatarSvg, updateAvatar } from './svg.ts';
export type { AvatarSvgOptions } from './svg.ts';
export { avatarInk, drawAvatar } from './canvas.ts';
export type { DrawAvatarOptions } from './canvas.ts';
