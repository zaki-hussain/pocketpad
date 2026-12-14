// Client entry: a tiny router. Each screen is loaded only when its address is
// opened, so a phone never downloads the host screen and the reverse.
//
//   /                 landing page: Start a game / Join a game
//   /host             the big screen
//   /join?code=482913 the phone (the address inside the QR code)
//
// Moving between them uses the History API rather than a page load, so the
// audio unlocked by the Start click is still unlocked on the host screen.

interface Mounted {
  dispose(): void;
}

type MountPhone = (root: HTMLElement, options: { code?: string }) => Mounted;

type Route = 'landing' | 'host' | 'join';

export function routeOf(pathname: string): Route {
  const path = pathname.replace(/\/+$/, '');
  if (path === '/host') return 'host';
  if (path === '/join' || path.startsWith('/join/')) return 'join';
  return 'landing';
}

/** The room code in a join address: `/join?code=482913` or `/join/482913`. */
export function codeOf(url: URL): string | undefined {
  const fromQuery = url.searchParams.get('code');
  const fromPath = /^\/join\/(\d+)/.exec(url.pathname)?.[1];
  const code = (fromQuery ?? fromPath ?? '').replace(/\D/g, '');
  return code === '' ? undefined : code;
}

const app = document.querySelector<HTMLDivElement>('#app');
let current: Mounted | null = null;
let showing = 0;
/** Created inside the Start click, because browsers only start audio from a gesture. */
let primedAudio: AudioContext | undefined;

function primeAudio(): AudioContext | undefined {
  const scope = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
  if (!Ctor) return undefined;
  try {
    const context = new Ctor({ latencyHint: 'interactive' });
    void context.resume();
    return context;
  } catch {
    return undefined;
  }
}

function go(path: string): void {
  history.pushState(null, '', path);
  void show();
}

async function show(): Promise<void> {
  if (!app) return;
  const mine = ++showing;
  current?.dispose();
  current = null;
  app.textContent = '';
  const url = new URL(location.href);
  const route = routeOf(url.pathname);

  let mounted: Mounted | null = null;
  if (route === 'host') {
    const { mountHost } = await import('./host/index.ts');
    if (mine !== showing) return;
    const audioContext = primedAudio;
    primedAudio = undefined;
    mounted = mountHost(app, { ...(audioContext ? { audioContext } : {}), onExit: () => go('/') });
  } else if (route === 'join') {
    const phone = (await import('./phone/index.ts')) as { mountPhone?: MountPhone };
    if (mine !== showing) return;
    const code = codeOf(url);
    if (phone.mountPhone) mounted = phone.mountPhone(app, code ? { code } : {});
  }
  if (!mounted) {
    const { mountLanding } = await import('./host/landing.ts');
    if (mine !== showing) return;
    mounted = mountLanding(app, {
      onStart: () => {
        primedAudio = primeAudio();
        go('/host');
      },
      onJoin: () => go('/join'),
    });
  }
  current = mounted;
}

if (app) {
  window.addEventListener('popstate', () => void show());
  void show();
}
