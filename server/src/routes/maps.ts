import { Router } from 'express';
import type { Request, Response } from 'express';
import * as MapModel from '../models/Map.js';
import { requireAdmin } from '../middleware/adminAuth.js';

const router = Router();

/** shape / planetRadius / layout 입력 검증. 문제가 없으면 null, 있으면 오류 메시지 */
export function validateShapeFields(body: any): string | null {
  const { shape, planetRadius, layout } = body ?? {};
  if (shape !== undefined && shape !== 'flat' && shape !== 'planet') return 'shape must be flat or planet';
  if (shape === 'planet' && !(Number(planetRadius) >= 300)) return 'planetRadius must be >= 300';
  if (layout !== undefined && layout !== null && (typeof layout !== 'object' || Array.isArray(layout))) {
    return 'layout must be an object';
  }
  return null;
}

// 활성 맵 목록 (게임 로비용)
router.get('/', async (_req: Request, res: Response) => {
  try {
    const maps = await MapModel.findAllActive();
    res.json(maps);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch maps', message: err.message });
  }
});

// 전체 맵 목록 (어드민용)
router.get('/all', async (_req: Request, res: Response) => {
  try {
    const maps = await MapModel.findAll();
    res.json(maps);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch maps', message: err.message });
  }
});

// 스킬 공방(연습장) 맵 — '/:id'보다 먼저 등록해야 한다
router.get('/workshop', async (_req: Request, res: Response) => {
  try {
    const map = await MapModel.findWorkshop();
    if (!map) return res.status(404).json({ error: 'Not found' });
    res.json(map);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch workshop map', message: err.message });
  }
});

// 단일 조회
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const map = await MapModel.findById(id);
    if (!map) return res.status(404).json({ error: 'Not found' });
    res.json(map);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch map', message: err.message });
  }
});

// 생성
router.post('/', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { name, theme, floorSize, playZone, obstacleCount,
      obstacleColors, fogDensity, bgColor, seed, isActive, bgmFile, monsterId, isWorkshop,
      shape, planetRadius, layout } = req.body;

    const shapeError = validateShapeFields(req.body);
    if (shapeError) return res.status(400).json({ error: shapeError });
    const isPlanet = shape === 'planet';


    if (!name || !theme) {
      return res.status(400).json({ error: 'name and theme are required' });
    }
    if (!Array.isArray(obstacleColors) || obstacleColors.length === 0) {
      return res.status(400).json({ error: 'obstacleColors must be a non-empty array' });
    }
    if (seed !== undefined && (seed < 0 || seed > 2147483647)) {
      return res.status(400).json({ error: 'seed must be 0 ~ 2147483647' });
    }
    if (fogDensity !== undefined && (fogDensity < 0.001 || fogDensity > 0.05)) {
      return res.status(400).json({ error: 'fogDensity must be 0.001 ~ 0.05' });
    }

    // 바닥 크기 및 플레이 존 검증
    const fSize = Number(floorSize ?? 400);
    const pZone = Number(playZone ?? 80);

    // 행성 맵은 floorSize/playZone을 쓰지 않으므로 검증하지 않는다
    if (!isPlanet && (fSize < 100 || fSize > 2000)) {
      return res.status(400).json({ error: 'floorSize must be between 100 and 2000' });
    }
    // 장애물이 바닥 끝에 걸치지 않도록 약간의 여유(10유닛)를 둠
    if (!isPlanet && pZone > (fSize / 2) - 10) {
      return res.status(400).json({ error: 'playZone must be less than (floorSize / 2) - 10' });
    }

    const createData: Omit<MapModel.GameMap, 'id' | 'createdAt'> = {
      name,
      theme,
      floorSize: fSize,
      playZone: pZone,
      obstacleCount: Number(obstacleCount ?? 80),
      obstacleColors,
      fogDensity: Number(fogDensity ?? 0.005),
      bgColor: bgColor ?? '#A2D2FF',
      seed: Number(seed ?? 42),
      isActive: isActive ?? true,
      bgmFile: bgmFile ?? null,
      monsterId: (monsterId !== undefined && monsterId !== null) ? Number(monsterId) : null,
      isWorkshop: Boolean(isWorkshop),
      shape: isPlanet ? 'planet' : 'flat',
      planetRadius: isPlanet ? Number(planetRadius) : null,
      layout: layout ?? null,
    };

    const map = await MapModel.create(createData);


    res.status(201).json(map);
  } catch (err: any) {
    res.status(400).json({ error: 'Failed to create map', message: err.message });
  }
});

// 수정
router.put('/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { obstacleColors, seed, fogDensity } = req.body;

    const shapeError = validateShapeFields(req.body);
    if (shapeError) return res.status(400).json({ error: shapeError });

    // 수정 시에도 범위 검증 (값이 제공된 경우만)
    if (req.body.floorSize !== undefined && req.body.shape !== 'planet') {
      const fSize = Number(req.body.floorSize);
      if (fSize < 100 || fSize > 2000) {
        return res.status(400).json({ error: 'floorSize must be between 100 and 2000' });
      }
    }

    const map = await MapModel.update(id, req.body);
    if (!map) return res.status(404).json({ error: 'Not found' });
    res.json(map);
  } catch (err: any) {
    res.status(400).json({ error: 'Failed to update map', message: err.message });
  }
});

// 소프트 삭제 (is_active = false)
router.delete('/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const ok = await MapModel.deactivate(id);
    if (!ok) return res.status(404).json({ error: 'Not found' });
    res.json({ message: 'Deactivated' });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to deactivate map', message: err.message });
  }
});

export default router;
