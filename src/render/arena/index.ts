/** The hall: floor, goals, stands, public, boards, light. See docs/ARCHITECTURE.md and src/render/types.ts for the contract. */
import * as THREE from 'three';
import type { Quality } from '../../shared/contracts';
import type { FrameState, MatchEvent } from '../../shared/types';
import type { Arena, ArenaConfig } from '../types';
import { loadJson, loadTexture } from './assets';
import { boardGeometry, LedBoards } from './boards';
import { Builder } from './builder';
import { CourtFloor } from './court';
import { Crowd, supporterColors } from './crowd';
import type { CrowdIndex } from './crowd';
import { CAPTURE_LAMPS, HallEnvironment } from './environment';
import { Goals } from './goals';
import { HallMaterial } from './hallmaterial';
import { CourtLights, FloorShade } from './lights';
import { Moods } from './mood';
import { makePlan } from './plan';
import { buildRoof, LampGlow } from './roof';
import { createHallUniforms } from './shared';
import { buildStands } from './stands';
import { grainTexture, loadFonts, paintTexture } from './textures';
import { teamColor, themeFor } from './theme';

class Hall implements Arena {
  readonly group = new THREE.Group();
  readonly benchSeats: [number[][], number[][]] = [[], []];
  readonly coachSpots: [number[], number[]] = [[-3.9, 0, 11, -Math.PI / 2], [3.9, 0, 11, -Math.PI / 2]];
  private readonly uniforms = createHallUniforms();
  private readonly lights = new CourtLights();
  private readonly shade = new FloorShade(this.lights);
  private readonly environmentMap = new HallEnvironment();
  private floor: CourtFloor | null = null;
  private boards: LedBoards | null = null;
  private goals: Goals | null = null;
  private hallMaterial: HallMaterial | null = null;
  private halos: LampGlow | null = null;
  private crowd: Crowd | null = null;
  private readonly moods = new Moods();
  private quality: Quality = 'high';
  private time = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer) { this.group.name = 'salle'; this.group.add(this.lights.group); }

  get environment(): THREE.Texture | null { return this.environmentMap.texture; }

  async load(cfg: ArenaConfig, onProgress?: (ratio: number) => void): Promise<void> {
    await loadFonts();
    onProgress?.(0.1);
    const theme = themeFor(cfg), plan = makePlan(cfg.capacity, cfg.seed);
    const team = (t: ArenaConfig['home'], shirt: string) => ({ name: t.short || t.name, abbr: t.abbr, color: teamColor(t.colors, shirt), second: t.colors[1] ?? '#ffffff' });
    this.boards = new LedBoards(theme, [team(cfg.home, cfg.homeKit.shirt), team(cfg.away, cfg.awayKit.shirt)], this.uniforms);
    const strips = new THREE.Mesh(boardGeometry(), this.boards.material);
    this.group.add(strips);
    this.floor = new CourtFloor(theme, plan, this.boards, this.uniforms, this.lights, this.shade, paintTexture(theme, cfg.seed), grainTexture());
    this.group.add(this.floor.mesh);
    this.goals = new Goals(theme);
    this.group.add(this.goals.group);
    const club = plan.style === 'club';
    const b = new Builder();
    buildStands(b, plan, theme);
    buildRoof(b, plan, theme, cfg.seed % 2 === 1);
    this.hallMaterial = new HallMaterial(this.uniforms, new THREE.Color(club ? '#fff0dc' : '#d8e2ff'), new THREE.Color('#ffffff'));
    const hall = new THREE.Mesh(HallMaterial.bake(b), this.hallMaterial.material);
    hall.name = 'tribunes';
    this.group.add(hall);
    this.uniforms.uHouse.value = club ? 0.16 : 0.05;
    this.halos = new LampGlow(plan, this.uniforms);
    this.group.add(this.halos.mesh);
    console.info('hall', b.count, 'vertices', b.index.length / 3, 'triangles');

    const house = this.hallMaterial.material.uniforms.uHouseColor.value as THREE.Color;
    const small = this.quality === 'low';
    const [index, atlas, mask] = await Promise.all([loadJson<CrowdIndex>('crowd.json'), loadTexture(small ? 'crowd_small.webp' : 'crowd.webp', true), loadTexture('crowd_mask.webp', false, 1)]);
    this.crowd = new Crowd(plan, index, atlas, mask, {
      home: supporterColors(teamColor(cfg.home.colors, cfg.homeKit.shirt), cfg.homeKit.shirt2), away: supporterColors(teamColor(cfg.away.colors, cfg.awayKit.shirt), cfg.awayKit.shirt2), neutral: cfg.league === 'wc2027',
    }, cfg.attendance, cfg.seed, this.uniforms, house);
    this.crowd.setQuality(this.quality);
    this.group.add(this.crowd.mesh);

    this.hallMaterial.lamps.value = CAPTURE_LAMPS; this.halos.mesh.visible = false;
    const photo = new THREE.Scene();
    photo.background = new THREE.Color(0.01, 0.012, 0.018);
    photo.add(this.group);
    this.environmentMap.capture(this.renderer, photo);
    photo.remove(this.group);
    this.hallMaterial.lamps.value = 1; this.halos.mesh.visible = true;
    this.floor.setEnvironment(this.environmentMap.texture, this.environmentMap.lastLod);
    onProgress?.(1);
  }

  update(frame: FrameState, events: readonly MatchEvent[], dt: number, _camera: THREE.PerspectiveCamera): void {
    this.time += dt; this.uniforms.uTime.value = this.time;
    this.shade.see(frame);
    this.boards?.update(dt, 1, this.time);
    this.goals?.update(dt, 1, this.lights.tint);
    this.halos?.update(1);
    this.moods.update(frame, events, dt);
    this.crowd?.update(this.moods);
  }

  touchNet(x: number, y: number, z: number): void { this.goals?.ball(x, y, z); }

  prepare(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.lights.apply();
    this.lights.fit(camera);
    this.shade.render(renderer, scene);
    this.floor?.update(1);
  }

  setQuality(q: Quality): void { this.quality = q; this.crowd?.setQuality(q); this.lights.setQuality(q); this.shade.setQuality(q); }

  dispose(): void { this.renderer.shadowMap.autoUpdate = true; this.lights.dispose(); this.shade.dispose(); this.environmentMap.dispose(); this.floor?.dispose(); this.boards?.dispose(); this.goals?.dispose(); this.hallMaterial?.dispose(); this.halos?.dispose(); this.crowd?.dispose(); }
}

export function createArena(renderer: THREE.WebGLRenderer): Arena { return new Hall(renderer); }
