// 행성 맵 JSON 검증·가져오기.
//   npm run planet-map -- validate maps/planets/test-planet.json
//   npm run planet-map -- import   maps/planets/test-planet.json   (이름 기준 upsert, DB 사용)
import { readFileSync } from 'node:fs';
import { parseLayout } from '../src/surface/index.js';
import { validateLayout } from '../src/maps/validateLayout.js';

const [cmd, file] = process.argv.slice(2);
if ((cmd !== 'validate' && cmd !== 'import') || !file) {
  console.error('usage: planet-map <validate|import> <file.json>');
  process.exit(2);
}

const raw = JSON.parse(readFileSync(file, 'utf8'));
const meta = raw.meta ?? {};
const problems: string[] = [];
if (!meta.name) problems.push('meta.name is required');
if (!(Number(meta.planetRadius) >= 300)) problems.push('meta.planetRadius must be >= 300');
const parsed = parseLayout(raw.layout);
if (!parsed.ok) problems.push(...parsed.errors);
else if (Number(meta.planetRadius) >= 300) problems.push(...validateLayout(parsed.layout, Number(meta.planetRadius)));

if (problems.length) {
  console.error(`위반 ${problems.length}개:`);
  for (const p of problems) console.error(` - ${p}`);
  process.exit(1);
}
console.log('위반 0개');

if (cmd === 'import') {
  const MapModel = await import('../src/models/Map.js');
  const { pool } = await import('../src/db.js');
  const data = {
    name: String(meta.name),
    theme: meta.theme ?? 'pastel',
    floorSize: 400,
    playZone: 80,
    obstacleCount: 0,
    obstacleColors: meta.obstacleColors ?? ['#FFADAD', '#FFD6A5', '#FDFFB6', '#CAFFBF'],
    fogDensity: meta.fogDensity ?? 0.003,
    bgColor: meta.bgColor ?? '#A2D2FF',
    seed: 42,
    isActive: true,
    bgmFile: meta.bgmFile ?? null,
    monsterId: meta.monsterId ?? null,
    isWorkshop: false,
    shape: 'planet' as const,
    planetRadius: Number(meta.planetRadius),
    layout: parsed.ok ? parsed.layout : null,
  };
  const existing = (await MapModel.findAll()).find(m => m.name === data.name);
  if (existing) {
    const m = await MapModel.update(existing.id, data);
    console.log(`updated map id=${m?.id}`);
  } else {
    const m = await MapModel.create(data);
    console.log(`inserted map id=${m.id}`);
  }
  await pool.end();
}
