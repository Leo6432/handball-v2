/** Playing a match from any screen: loading screen, menus put to sleep behind the picture, focus given back afterwards. */
import { signal } from '@preact/signals';
import type { AppServices, PlayRequest, TownExit } from '../shared/contracts';
import type { MatchConfig, MatchResult } from '../shared/types';
import { toast } from './kit';
import { lockRouter } from './router';

export interface Loading { config: MatchConfig; devices: PlayRequest['devices']; ratio: number; label: string; }

/** match being prepared, shown by the loading screen */
export const loading = signal<Loading | null>(null);
/** the 3D picture covers the menus */
export const playing = signal(false);

/** the services for the screens: `play` shows the loading screen by itself and never throws */
export function withLoading(services: AppServices): AppServices {
  return {
    ...services,
    async town(req): Promise<TownExit | null> {
      if (loading.peek() || playing.peek()) return null;
      loading.value = { config: req.config, devices: [req.device], ratio: 0, label: 'Ouverture de la ville' };
      lockRouter(true);
      services.audio.ui('whoosh');
      services.audio.music(false);
      try {
        return await services.town({
          ...req,
          onProgress(ratio, label) { const now = loading.peek(); if (now) loading.value = { ...now, ratio: Math.max(now.ratio, Math.min(1, ratio)), label }; },
          onReady() { playing.value = true; loading.value = null; },
        });
      } catch (e) {
        console.error(e);
        toast('La ville n’a pas pu s’ouvrir. Baissez la qualité de l’image dans les réglages, ou rechargez la page.', 'bad', 7000);
        return null;
      } finally {
        loading.value = null; playing.value = false;
        lockRouter(false);
        services.audio.music(true);
      }
    },
    async play(req): Promise<MatchResult | null> {
      if (loading.peek() || playing.peek()) return null;
      const before = document.activeElement as HTMLElement | null;
      loading.value = { config: req.config, devices: req.devices, ratio: 0, label: 'Préparation du match' };
      lockRouter(true);
      services.audio.ui('whoosh');
      services.audio.music(false);
      try {
        return await services.play({
          ...req,
          onProgress(ratio, label) {
            const now = loading.peek();
            if (now) loading.value = { ...now, ratio: Math.max(now.ratio, Math.min(1, ratio)), label };
            req.onProgress?.(ratio, label);
          },
          onReady() {
            playing.value = true;
            loading.value = null;
            req.onReady?.();
          },
        });
      } catch (e) {
        console.error(e);
        toast('Le match n’a pas pu démarrer. Baissez la qualité de l’image dans les réglages, ou rechargez la page.', 'bad', 7000);
        return null;
      } finally {
        loading.value = null;
        playing.value = false;
        lockRouter(false);
        services.audio.music(true);
        // the screen is awake again after this image: the control that started the match gets the focus back
        requestAnimationFrame(() => { if (before?.isConnected) before.focus({ preventScroll: true }); });
      }
    },
  };
}
