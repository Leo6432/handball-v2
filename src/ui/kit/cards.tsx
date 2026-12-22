/** Player and team cards. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Kit, PlayerData, TeamData } from '../../shared/types';
import { POS_LABEL } from '../../shared/court';
import { cardLabels, cardNames, fullName, starsOf, tierOf } from '../lib/format';
import { knownPortrait, requestPortrait } from '../lib/portraits';
import { cx } from './controls';
import { RatingBadge, Stars } from './data';
import { Flag } from './flag';
import { Shirt, TeamCrest } from './team';

export type PortraitSource = (pid: string, kit?: Kit) => Promise<string>;

/** everything that changes the picture of a player */
const portraitKey = (pid: string, p: PlayerData, kit: Kit) => `${pid}|${JSON.stringify(p.look ?? null)}|${kit.shirt}${kit.shirt2}${kit.pattern}`;

/** face of a player, loaded when it comes on screen; his shirt is drawn while waiting or when there is no picture */
export function Portrait({ pid, player, kit, num, source, class: cls }: { pid: string; player: PlayerData; kit: Kit; num?: number; source?: PortraitSource; class?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const key = portraitKey(pid, player, kit);
  const [url, setUrl] = useState(() => knownPortrait(key));
  useEffect(() => {
    const known = knownPortrait(key);
    if (known || !source) { setUrl(known); return; }
    let cancel = () => {};
    let alive = true;
    // the former picture stays until the new one is ready (change of appearance)
    const o = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      o.disconnect();
      const r = requestPortrait(key, () => source(pid, kit));
      cancel = r.cancel;
      r.url.then((u) => { if (alive) setUrl(u); });
    }, { rootMargin: '120px' });
    o.observe(ref.current!);
    return () => { alive = false; o.disconnect(); cancel(); };
  }, [key]);
  return (
    <span class={cx('k-portrait', cls)} ref={ref}>
      {url ? <img src={url} alt="" decoding="async" /> : <Shirt kit={kit} name={player.label} num={num} size="100%" class="k-portrait-shirt" />}
    </span>
  );
}

export interface PlayerCardProps {
  pid: string;
  player: PlayerData;
  num?: number;
  kit: Kit;
  source?: PortraitSource;
  /** s: line with number and name; m: card; l: hero of a page */
  size?: 's' | 'm' | 'l';
  onPress?: () => void;
  selected?: boolean;
  /** size s: second line, the position when absent */
  detail?: string;
  autofocus?: boolean;
  navKey?: string;
  class?: string;
}

/** the card: rating, position, face, six values. The material follows the rating (see RatingBadge) */
export function PlayerCard({ pid, player: p, num, kit, source, size = 'm', onPress, selected, detail, autofocus, navKey, class: cls }: PlayerCardProps) {
  const labels = cardLabels(p.pos);
  const names = cardNames(p.pos);
  const pos = POS_LABEL[p.pos];
  const inside = size === 's' ? (
    <>
      <span class="k-pl-num t-num t-tab">{num ?? ''}</span>
      <span class="k-pl-name"><b class="t-cut">{p.label}</b><small class="t-cut">{detail ?? pos.name}</small></span>
      <Flag code={p.nat} size=".8rem" decorative />
      <RatingBadge value={p.ovr} size="s" />
    </>
  ) : (
    <>
      <span class="k-pc-side">
        <b class="t-num">{p.ovr}</b>
        <abbr title={pos.name}>{pos.short}</abbr>
        <Flag code={p.nat} size="1rem" decorative />
      </span>
      <Portrait pid={pid} player={p} kit={kit} num={num} source={source} />
      <span class="k-pc-name t-name"><span>{p.label}</span>{num !== undefined && <i class="t-num">{num}</i>}</span>
      <span class="k-pc-stats">
        {p.card.map((v, i) => <span key={labels[i]} title={names[i]}><b class="t-num t-tab">{v}</b><small>{labels[i]}</small></span>)}
      </span>
    </>
  );
  const cls2 = cx(size === 's' ? 'k-pl' : `k-pc k-pc--${size} k-pc--${tierOf(p.ovr)}`, selected && 'is-pick', cls);
  const label = `${fullName(p)}, ${pos.name}, note ${p.ovr}`;
  return onPress
    ? <button type="button" class={cls2} aria-label={label} aria-pressed={selected} data-autofocus={autofocus ? '' : undefined} data-key={navKey ?? `player-${pid}`} onClick={onPress}>{inside}</button>
    : <div class={cls2} role="group" aria-label={label}>{inside}</div>;
}

/** general, attack, defence, goalkeeper */
export function TeamRatings({ team, class: cls }: { team: TeamData; class?: string }) {
  const r = team.ratings;
  return (
    <dl class={cx('k-ratings', cls)}>
      {([['Général', r.ovr], ['Attaque', r.att], ['Défense', r.def], ['Gardiens', r.gk]] as const).map(([label, v]) => (
        <div key={label}><dt class="t-fine">{label}</dt><dd class="t-num">{Math.round(v)}</dd></div>
      ))}
    </dl>
  );
}

export function TeamCard({ team, onPress, selected, detail, navKey, autofocus, class: cls }: { team: TeamData; onPress?: () => void; selected?: boolean; detail?: string; navKey?: string; autofocus?: boolean; class?: string }) {
  const inside = (
    <>
      <TeamCrest team={team} size="2.75rem" />
      <span class="k-tc-text"><b class="t-name">{team.name}</b><small>{detail ?? <Stars value={starsOf(team.ratings.ovr)} size=".8rem" />}</small></span>
      <RatingBadge value={Math.round(team.ratings.ovr)} size="s" />
    </>
  );
  const c = cx('k-tc', selected && 'is-pick', cls);
  return onPress
    ? <button type="button" class={c} aria-pressed={selected} data-autofocus={autofocus ? '' : undefined} data-key={navKey ?? `team-${team.id}`} onClick={onPress}>{inside}</button>
    : <div class={c}>{inside}</div>;
}
