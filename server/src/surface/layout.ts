// 행성 맵 layout 형식과 형식 검사. (맵 규칙 검사는 server/src/maps/validateLayout.ts)

export type LatLon = [number, number];
export type TerrainFeature =
  | { type: 'hill'; lat: number; lon: number; radius: number; height: number }
  | { type: 'valley'; lat: number; lon: number; radius: number; depth: number }
  | { type: 'plateau'; lat: number; lon: number; radius: number; height: number; edge: number }
  | { type: 'noise'; amplitude: number; scale: number; seed: number };
export interface Zone { kind: 'grass' | 'sand' | 'rock' | 'snow' | 'plaza'; lat: number; lon: number; radius: number }
export interface Road { id: string; width: number; points: LatLon[] }
/** 건물 로컬 좌표. offset은 덩어리 바닥 중심 */
export interface Chunk { id: string; size: [number, number, number]; offset: [number, number, number] }
export interface Climb { type: 'stairs' | 'ramp' | 'steps'; from: [number, number, number]; to: [number, number, number]; width: number }
export interface Building {
  id: string; lat: number; lon: number; heading: number; style: string;
  chunks: Chunk[]; climb: Climb[]; roof: boolean;
  hp?: number; // 내구도. 없으면 덩어리 수 × 150
}
export interface Prop { type: 'tree' | 'rock' | 'lamp' | 'bench'; lat: number; lon: number; scale?: number }
export interface PlanetLayout {
  version: 1; seaLevel: number; terrain: TerrainFeature[]; zones: Zone[]; roads: Road[];
  buildings: Building[]; props: Prop[];
  spawns: { players: LatLon[]; boss: LatLon[]; residents: LatLon[] };
  residents: { count: number; fightBackRatio: number };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const ZONE_KINDS = ['grass', 'sand', 'rock', 'snow', 'plaza'];
const CLIMB_TYPES = ['stairs', 'ramp', 'steps'];
const PROP_TYPES = ['tree', 'rock', 'lamp', 'bench'];

export function parseLayout(raw: unknown): { ok: true; layout: PlanetLayout } | { ok: false; errors: string[] } {
  let input = raw;
  if (typeof input === 'string') {
    try { input = JSON.parse(input); } catch { return { ok: false, errors: ['layout is not valid JSON'] }; }
  }
  if (!isObj(input)) return { ok: false, errors: ['layout must be an object'] };

  const errors: string[] = [];
  const num = (v: unknown, path: string, min?: number, max?: number, minExclusive = false): number => {
    if (!isNum(v)) { errors.push(`${path} must be a number`); return 0; }
    const low = min !== undefined && (minExclusive ? v <= min : v < min);
    if (low || (max !== undefined && v > max)) errors.push(`${path} out of range`);
    return v;
  };
  const lat = (v: unknown, p: string) => num(v, `${p}.lat`, -90, 90);
  const lon = (v: unknown, p: string) => num(v, `${p}.lon`, -180, 180);
  const arr = (v: unknown, path: string, required: boolean): unknown[] => {
    if (v === undefined && !required) return [];
    if (!Array.isArray(v)) { errors.push(`${path} must be an array`); return []; }
    return v;
  };
  const latLonList = (v: unknown, path: string): LatLon[] =>
    arr(v, path, true).map((e, i) => {
      if (!Array.isArray(e) || e.length !== 2) { errors.push(`${path}[${i}] must be [lat, lon]`); return [0, 0] as LatLon; }
      return [num(e[0], `${path}[${i}].lat`, -90, 90), num(e[1], `${path}[${i}].lon`, -180, 180)] as LatLon;
    });
  const vec3 = (v: unknown, path: string, positive: boolean): [number, number, number] => {
    if (!Array.isArray(v) || v.length !== 3) { errors.push(`${path} must be [x, y, z]`); return [0, 0, 0]; }
    return [0, 1, 2].map(i => positive ? num(v[i], `${path}[${i}]`, 0, undefined, true) : num(v[i], `${path}[${i}]`)) as [number, number, number];
  };

  if (input.version !== 1) errors.push('version must be 1');
  const seaLevel = num(input.seaLevel, 'seaLevel');

  const terrain = arr(input.terrain, 'terrain', true).map((t, i): TerrainFeature => {
    const p = `terrain[${i}]`;
    if (!isObj(t)) { errors.push(`${p} must be an object`); return { type: 'noise', amplitude: 0, scale: 1, seed: 0 }; }
    switch (t.type) {
      case 'hill':
        return { type: 'hill', lat: lat(t.lat, p), lon: lon(t.lon, p), radius: num(t.radius, `${p}.radius`, 0, undefined, true), height: num(t.height, `${p}.height`) };
      case 'valley':
        return { type: 'valley', lat: lat(t.lat, p), lon: lon(t.lon, p), radius: num(t.radius, `${p}.radius`, 0, undefined, true), depth: num(t.depth, `${p}.depth`) };
      case 'plateau':
        return { type: 'plateau', lat: lat(t.lat, p), lon: lon(t.lon, p), radius: num(t.radius, `${p}.radius`, 0, undefined, true), height: num(t.height, `${p}.height`), edge: num(t.edge, `${p}.edge`, 0) };
      case 'noise':
        return { type: 'noise', amplitude: num(t.amplitude, `${p}.amplitude`), scale: num(t.scale, `${p}.scale`), seed: num(t.seed, `${p}.seed`) };
      default:
        errors.push(`${p}.type unknown`);
        return { type: 'noise', amplitude: 0, scale: 1, seed: 0 };
    }
  });

  const zones = arr(input.zones, 'zones', false).map((z, i): Zone => {
    const p = `zones[${i}]`;
    const o = isObj(z) ? z : (errors.push(`${p} must be an object`), {} as Obj);
    if (!ZONE_KINDS.includes(o.kind as string)) errors.push(`${p}.kind unknown`);
    return { kind: o.kind as Zone['kind'], lat: lat(o.lat, p), lon: lon(o.lon, p), radius: num(o.radius, `${p}.radius`, 0, undefined, true) };
  });

  const roads = arr(input.roads, 'roads', true).map((r, i): Road => {
    const p = `roads[${i}]`;
    const o = isObj(r) ? r : (errors.push(`${p} must be an object`), {} as Obj);
    if (typeof o.id !== 'string' || !o.id) errors.push(`${p}.id must be a string`);
    return { id: String(o.id ?? ''), width: num(o.width, `${p}.width`, 0, undefined, true), points: latLonList(o.points, `${p}.points`) };
  });

  const buildings = arr(input.buildings, 'buildings', true).map((b, i): Building => {
    const p = `buildings[${i}]`;
    const o = isObj(b) ? b : (errors.push(`${p} must be an object`), {} as Obj);
    if (typeof o.id !== 'string' || !o.id) errors.push(`${p}.id must be a string`);
    const chunks = arr(o.chunks, `${p}.chunks`, true).map((c, j): Chunk => {
      const cp = `${p}.chunks[${j}]`;
      const co = isObj(c) ? c : (errors.push(`${cp} must be an object`), {} as Obj);
      return { id: String(co.id ?? ''), size: vec3(co.size, `${cp}.size`, true), offset: vec3(co.offset, `${cp}.offset`, false) };
    });
    if (chunks.length === 0) errors.push(`${p}.chunks must not be empty`);
    const climb = arr(o.climb, `${p}.climb`, false).map((c, j): Climb => {
      const cp = `${p}.climb[${j}]`;
      const co = isObj(c) ? c : (errors.push(`${cp} must be an object`), {} as Obj);
      if (!CLIMB_TYPES.includes(co.type as string)) errors.push(`${cp}.type unknown`);
      return { type: co.type as Climb['type'], from: vec3(co.from, `${cp}.from`, false), to: vec3(co.to, `${cp}.to`, false), width: num(co.width, `${cp}.width`, 0, undefined, true) };
    });
    const building: Building = {
      id: String(o.id ?? ''), lat: lat(o.lat, p), lon: lon(o.lon, p), heading: num(o.heading ?? 0, `${p}.heading`),
      style: typeof o.style === 'string' ? o.style : 'block', chunks, climb, roof: Boolean(o.roof),
    };
    if (o.hp !== undefined) building.hp = num(o.hp, `${p}.hp`, 1);
    return building;
  });

  const props = arr(input.props, 'props', false).map((pr, i): Prop => {
    const p = `props[${i}]`;
    const o = isObj(pr) ? pr : (errors.push(`${p} must be an object`), {} as Obj);
    if (!PROP_TYPES.includes(o.type as string)) errors.push(`${p}.type unknown`);
    const prop: Prop = { type: o.type as Prop['type'], lat: lat(o.lat, p), lon: lon(o.lon, p) };
    if (o.scale !== undefined) prop.scale = num(o.scale, `${p}.scale`, 0, undefined, true);
    return prop;
  });

  const sp = isObj(input.spawns) ? input.spawns : (errors.push('spawns must be an object'), {} as Obj);
  const spawns = {
    players: latLonList(sp.players, 'spawns.players'),
    boss: latLonList(sp.boss ?? [], 'spawns.boss'),
    residents: latLonList(sp.residents ?? [], 'spawns.residents'),
  };
  if (spawns.players.length < 1) errors.push('spawns.players must have at least 1');

  const rs = isObj(input.residents) ? input.residents : (errors.push('residents must be an object'), {} as Obj);
  const residents = {
    count: num(rs.count, 'residents.count', 0, 50),
    fightBackRatio: num(rs.fightBackRatio, 'residents.fightBackRatio', 0, 1),
  };

  if (errors.length) return { ok: false, errors };
  return { ok: true, layout: { version: 1, seaLevel, terrain, zones, roads, buildings, props, spawns, residents } };
}
