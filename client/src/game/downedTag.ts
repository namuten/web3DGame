import * as THREE from 'three';

// 쓰러진 친구 머리 위 "살려줘! N초" 표시 (설계서 4-3: 머리 위와 내 화면에 카운트다운)
interface Tag {
  sprite: THREE.Sprite;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  respawnAtLocal: number; // 내 시계 기준 부활 시각
  lastText: string;
}

const tags = new Map<THREE.Object3D, Tag>();
let timer: number | null = null;

const W = 512, H = 128;

const draw = (tag: Tag) => {
  const sec = Math.max(0, Math.ceil((tag.respawnAtLocal - Date.now()) / 1000));
  const text = `살려줘! ${sec}초`;
  if (text === tag.lastText) return;
  tag.lastText = text;
  const { ctx } = tag;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(160, 0, 0, 0.75)';
  ctx.beginPath();
  ctx.roundRect(8, 8, W - 16, H - 16, 40);
  ctx.fill();
  ctx.font = '900 64px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, W / 2, H / 2 + 4);
  tag.texture.needsUpdate = true;
};

const tick = () => {
  tags.forEach(draw);
  if (tags.size === 0 && timer !== null) { clearInterval(timer); timer = null; }
};

export const showDownedTag = (parent: THREE.Object3D, respawnAt: number, serverNow: number) => {
  hideDownedTag(parent);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.scale.set(3, 0.75, 1);
  sprite.position.set(0, 5, 0);
  sprite.renderOrder = 999;
  sprite.raycast = () => {}; // 총알 레이캐스트 대상(다른 플레이어 하위)에서 제외
  parent.add(sprite);
  const tag: Tag = { sprite, ctx, texture, respawnAtLocal: Date.now() + (respawnAt - serverNow), lastText: '' };
  tags.set(parent, tag);
  draw(tag);
  if (timer === null) timer = window.setInterval(tick, 250);
};

export const hideDownedTag = (parent: THREE.Object3D) => {
  const tag = tags.get(parent);
  if (!tag) return;
  parent.remove(tag.sprite);
  tag.texture.dispose();
  tag.sprite.material.dispose();
  tags.delete(parent);
};

export const hideAllDownedTags = () => {
  for (const parent of [...tags.keys()]) hideDownedTag(parent);
};
