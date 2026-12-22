/** Frame shared by the screens of the menus: title, way back, zone that scrolls, action at the bottom. */
import type { ComponentChildren, CSSProperties } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { Button, FocusScope, Hints, cx, type Ground, type HintKey } from '../kit';
import { back, restoreScroll, route } from '../router';

export interface ScreenProps {
  title: ComponentChildren;
  /** name read by a screen reader when the title is not a text */
  name?: string;
  /** right of the title */
  aside?: ComponentChildren;
  /** buttons at the bottom right (at the bottom of the screen on a phone); the main one comes last */
  actions?: ComponentChildren;
  hints?: readonly [HintKey, string][];
  ground?: Ground;
  /** colours of the title bar (teamGround) */
  top?: CSSProperties;
  class?: string;
  onBack?: () => void;
  onTab?: (step: -1 | 1) => void;
  /** the screen manages its own scrolling zones */
  fixed?: boolean;
  children?: ComponentChildren;
}

const USUAL_HINTS: readonly [HintKey, string][] = [['move', 'Se déplacer'], ['ok', 'Choisir'], ['back', 'Retour']];

export function Screen({ title, name, aside, actions, hints = USUAL_HINTS, ground = 'floor', top, class: cls, onBack = back, onTab, fixed, children }: ScreenProps) {
  const root = useRef<HTMLDivElement>(null);
  const mine = useRef(route.peek());
  useLayoutEffect(() => { restoreScroll(root.current!, mine.current); }, []);
  return (
    <FocusScope class={cx('m-screen', `on-${ground}`, cls)} onBack={onBack} onTab={onTab} initial={mine.current.focus} role="region" aria-label={name ?? (typeof title === 'string' ? title : undefined)}>
      <div class="m-frame" ref={root}>
        <header class={cx('m-top', top && 'm-top--team')} style={top}>
          <Button kind="quiet" icon="back" label="Retour" class="m-back" sound="back" navKey="back" onPress={onBack} />
          <h1 class="t-title m-title">{title}</h1>
          {aside && <div class="m-aside">{aside}</div>}
        </header>
        <div class={cx('m-body', !fixed && 'k-scroll')}>{children}</div>
        <footer class={cx('m-foot', !actions && 'm-foot--light')}>
          <Hints items={hints} />
          {actions && <div class="m-actions">{actions}</div>}
        </footer>
      </div>
    </FocusScope>
  );
}
