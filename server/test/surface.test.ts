import { test, expect } from 'vitest';
import { createSurface } from '../src/surface/index.js';

const cfg = { floorSize: 400, playZone: 80, seed: 42 };
const s = createSurface(cfg);
const oldGround = (x: number, z: number) => { // world.ts 원래 공식 복사
  if (Math.abs(x) > 200 || Math.abs(z) > 200) return -60;
  return Math.sin(x*0.04+42)*Math.cos(z*0.04+42)*4.5 + Math.sin(x*0.1+z*0.07)*2.0 + Math.cos(x*0.2)*Math.sin(z*0.2)*0.5;
};
test('kind and up', () => { expect(s.kind).toBe('flat'); expect(s.up({x:5,y:9,z:-3})).toEqual({x:0,y:1,z:0}); });
test('groundHeight matches old formula', () => {
  for (const [x,z] of [[0,0],[10,20],[-150,77],[199,-199]]) expect(s.groundHeight({x,y:0,z})).toBeCloseTo(oldGround(x,z), 10);
  expect(s.groundHeight({x:201,y:0,z:0})).toBe(-60);
});
test('snapToGround', () => { expect(s.snapToGround({x:10,y:99,z:20}, 0.5).y).toBeCloseTo(oldGround(10,20)+0.5, 10); });
test('tangentBasis', () => expect(s.tangentBasis({x:1,y:2,z:3})).toEqual({forward:{x:0,y:0,z:-1}, right:{x:1,y:0,z:0}, up:{x:0,y:1,z:0}}));
test('project removes y', () => expect(s.project({x:0,y:0,z:0},{x:1,y:2,z:3})).toEqual({x:1,y:0,z:3}));
test('distance ignores y', () => expect(s.distance({x:0,y:5,z:0},{x:3,y:0,z:4})).toBe(5));
test('tangentToward', () => {
  expect(s.tangentToward({x:0,y:0,z:0},{x:3,y:9,z:4})).toEqual({x:0.6,y:0,z:0.8});
  expect(s.tangentToward({x:1,y:0,z:1},{x:1,y:7,z:1})).toBeNull();
});
test('moveAlong', () => {
  expect(s.moveAlong({x:0,y:1,z:0},{x:1,y:0,z:0},2)).toEqual({pos:{x:2,y:1,z:0}, dir:{x:1,y:0,z:0}});
  const r = s.moveAlong({x:0,y:1,z:0},{x:0,y:5,z:2},3); expect(r.pos).toEqual({x:0,y:1,z:3});
  expect(s.moveAlong({x:4,y:1,z:4},{x:0,y:1,z:0},3).pos).toEqual({x:4,y:1,z:4}); // 투영 0 → 제자리, NaN 없음
});
test('randomPoint uses playZone*0.8 square', () => expect(s.randomPoint(() => 0.75)).toEqual({x:16,y:1,z:16}));
test('farPointFrom = opposite quadrant corner', () => expect(s.farPointFrom({x:10,y:0,z:-5})).toEqual({x:-32,y:1,z:32}));
test('keepInside', () => {
  expect(s.keepInside({x:500,y:3,z:-500},'floor')).toEqual({x:200,y:3,z:-200});
  expect(s.keepInside({x:500,y:3,z:-500},'play')).toEqual({x:40,y:3,z:-40});
});
test('createSurface falls back to flat', () => {
  expect(createSurface({ ...cfg, shape: 'planet', planetRadius: 300 }).kind).toBe('flat');
});
