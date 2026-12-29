// MOVE 메시지를 다른 플레이어에게 보낼 STATE_UPDATE로 바꾼다.
export interface StateUpdate {
  id: string;
  position: unknown;
  quaternion?: unknown;
  upperYaw?: unknown;
  upperPitch?: unknown;
  gliding: boolean; // 글라이더를 펼친 상태. true일 때만 true (이상한 값은 false)
}

export function buildStateUpdate(id: string, data: unknown): StateUpdate {
  const d = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  return {
    id,
    position: d.position,
    quaternion: d.quaternion,
    upperYaw: d.upperYaw,
    upperPitch: d.upperPitch,
    gliding: d.gliding === true,
  };
}
