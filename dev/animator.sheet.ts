/**
 * Contact sheets of the animator without a browser:
 *   npx tsx dev/animator.sheet.ts shot_jump duel --from 0.4 --to 2 --n 12 --az 90,0 --out /tmp/sheet.png
 * --strip: one wide picture per scene with the successive positions at their real place (steps, sliding, trajectories).
 * --syn: procedural clips only. `all` = every scene, one row each.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeBody, skinBody } from './animator.body';
import { loadLibrary, play } from './animator.play';
import { Raster } from './animator.raster';
import { SCENES, sceneByName } from './animator.scenes';

const args = process.argv.slice(2), names: string[] = [];
const opt: Record<string, string> = {};
for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) { const k = args[i].slice(2); opt[k] = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : '1'; } else names.push(args[i]);

const mesh = decodeBody(JSON.parse(readFileSync(new URL('./animator.body.json', import.meta.url), 'utf8')));
const lib = loadLibrary(!!opt.syn);
const scenes = (names[0] === 'all' ? SCENES : names.map((n) => sceneByName(n)!)).filter(Boolean);
if (!scenes.length) { console.log(SCENES.map((s) => s.name).join(' ')); process.exit(1); }

const n = Number(opt.n ?? 12), W = Number(opt.w ?? 150), H = Number(opt.h ?? 190), size = Number(opt.size ?? 2.5), rate = Number(opt.rate ?? 120);
const views = (opt.az ?? '90').split(',').map(Number), elevation = Number(opt.el ?? 8);
const TINT = [[70, 120, 200], [205, 70, 60], [90, 90, 95]];
const verts = new Float32Array(mesh.vertices * 3);

if (opt.strip) {
  const width = Number(opt.w ?? 1500), height = Number(opt.h ?? 230);
  const img = new Raster(width, height * scenes.length * views.length);
  scenes.forEach((scene, row) => {
    const from = Number(opt.from ?? 0), to = Math.min(scene.duration, Number(opt.to ?? scene.duration)), every = (to - from) / Math.max(1, n - 1);
    let next = from;
    const cams = views.map((az, k) => img.camera(0, (row * views.length + k) * height, width, height, { x: Number(opt.x ?? 0), y: 1, z: Number(opt.z ?? 0), azimuth: az, elevation, size }));
    for (const c of cams) img.floor(c, 9);
    play(scene, lib, rate, (t, _f, people, ball) => {
      if (t < next - 1e-6 || t > to + 1e-6) return;
      next += every;
      for (const p of people) { skinBody(mesh, p.bones, p.scale, verts); for (const c of cams) img.body(c, mesh, verts, TINT[p.slot < 0 ? 2 : p.slot < 7 ? 0 : 1]); }
      for (const c of cams) img.ball(c, ball.x, ball.y, ball.z);
    });
    img.text(4, row * views.length * height + 4, `${scene.name} ${from}-${to.toFixed(2)}`, 2);
  });
  writeFileSync(opt.out ?? 'sheet.png', img.png());
} else {
  const img = new Raster(n * W, scenes.length * views.length * H);
  scenes.forEach((scene, row) => {
    const from = Number(opt.from ?? 0), to = Math.min(scene.duration, Number(opt.to ?? scene.duration));
    let i = 0;
    play(scene, lib, rate, (t, frame, people, ball) => {
      if (i >= n || t < from + ((to - from) * i) / Math.max(1, n - 1) - 1e-6) return;
      const slot = scene.slot ?? people[0].slot, who = slot === -1 ? frame.referees[0] : frame.players[slot];
      views.forEach((az, k) => {
        const cam = img.camera(i * W, (row * views.length + k) * H, W, H, { x: who.x, y: Number(opt.y ?? 1.05), z: who.z, azimuth: opt.body ? az + ((who.yaw * 180) / Math.PI) : az, elevation, size });
        img.floor(cam, 2);
        for (const p of people) { skinBody(mesh, p.bones, p.scale, verts); img.body(cam, mesh, verts, TINT[p.slot < 0 ? 2 : p.slot < 7 ? 0 : 1]); }
        img.ball(cam, ball.x, ball.y, ball.z);
      });
      const act = 'act' in who && who.act ? `${who.act} ${(who.actT - who.actKey).toFixed(2)}` : '';
      img.text(i * W + 3, row * views.length * H + 3, `${i ? '' : `${scene.name} `}${t.toFixed(2)}`, 2);
      if (act) img.text(i * W + 3, row * views.length * H + 16, act, 2, 200, 60, 40);
      i++;
    });
  });
  writeFileSync(opt.out ?? 'sheet.png', img.png());
}
