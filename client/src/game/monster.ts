import * as THREE from 'three';
import { disposeTree } from './disposeTree';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { scene } from '../engine/scene';
import { getSurface, toVec3, toThree } from './surfaceState';
import { soundManager } from '../audio/soundManager';
import { SERVER_URL } from '../network/config';
import type { BossState } from '../ui/roundHUD';


export interface MonsterData {
    id: string;
    mapId?: string;
    position: { x: number; y: number; z: number };
    targetId?: string | null;
    heading?: { x: number; y: number; z: number }; // 보스가 보는 방향 (단위벡터)
    state?: BossState;
    speed?: number;
    alive?: boolean;
    hp?: number;
    maxHp?: number;
    scale?: number;
    term?: string;
    termDesc?: string;
    name?: string;
    glbFile?: string;
}



class MonsterManager {
    public monsterMesh: THREE.Group | null = null;
    private mixer: THREE.AnimationMixer | null = null;
    private animations: Map<string, THREE.AnimationAction> = new Map();

    private targetPos = new THREE.Vector3();
    private currentPos = new THREE.Vector3();
    private materials: THREE.MeshStandardMaterial[] = [];
    private flashTimer = 0;
    private targetScale = 1.0;
    private currentScale = 1.0;

    private previousMonsterPos = new THREE.Vector3();
    private previousWorldVel = new THREE.Vector3();

    private isMoving: boolean = false;
    private stopTimer: number = 0;
    private readonly MOVE_THRESHOLD = 2.0;
    private readonly STOP_DELAY = 0.5;

    private facingAngle = 0;
    private heading: THREE.Vector3 | null = null; // 서버가 알려 준 보는 방향. 없으면 이동 방향을 본다
    public state: BossState | null = null;
    private currentVisualY = 0;
    private topY = 0;      // 모델 맨 위 높이 (원점 기준, 크기 1일 때). 머리 위 막대 위치에 쓴다
    private halfWidth = 0; // 모델 가로 반너비 (크기 1일 때)
    private baseScale = 1.0; // 추가: 정규화된 기본 스케일 저장용
    private baseYOffset = 0; // 추가: 바운딩 박스 기반 캐릭터 하단 Y 오프셋



    getIsMoving() {
        return this.isMoving;
    }

    spawn(data: MonsterData) {
        console.log(`[MonsterClientLog] Spawn GLTF Request Received:`, data);
        if (this.monsterMesh) this.remove();
        this.heading = null;
        this.state = null;
        this.setSense(data);

        // 서버에서 받은 스케일 값 적용
        if (data.scale !== undefined) {
            this.targetScale = data.scale;
            this.currentScale = data.scale;
        }

        const loader = new GLTFLoader();

        
        // 몬스터 모델 경로 결정
        const glbFile = data.glbFile || 'monster.glb';
        const glbUrl = glbFile === 'monster.glb' 
            ? '/assets/monsters/monster.glb' 
            : `${SERVER_URL}/uploads/monsters/${glbFile}`;

        loader.load(glbUrl, (gltf) => {

            const group = gltf.scene;

            // 모델 크기 정규화 (Bounding Box 기준)
            const box = new THREE.Box3().setFromObject(group);
            const size = new THREE.Vector3();
            box.getSize(size);
            const maxDim = Math.max(size.x, size.y, size.z);
            
            // 기본 높이 기준(약 20유닛)으로 맞추기 위한 로컬 배율 계산
            const normalizeScale = maxDim > 0 ? 20.0 / maxDim : 1.0;
            this.baseScale = normalizeScale; // 계산된 스케일을 저장
            this.topY = box.max.y;
            this.halfWidth = Math.max(size.x, size.z) / 2;
            const finalScale = this.currentScale * this.baseScale;

            this.monsterMesh = group;
            this.monsterMesh.scale.setScalar(finalScale);

            // 위치 설정 (발바닥이 지면에 닿도록 Y 오프셋 계산)
            const surface = getSurface();
            const groundY = surface.groundHeight(toVec3(data.position as THREE.Vector3));
            // 모델의 바닥점이 원점(0,0,0) 근처라고 가정하되, 바운딩 박스 하단을 정확히 맞춤
            const bottomY = box.min.y * finalScale;
            this.baseYOffset = -bottomY; // 하단을 맞추기 위한 오프셋 저장
            toThree(surface.snapToGround(toVec3(data.position as THREE.Vector3), this.baseYOffset), this.monsterMesh.position);

            scene.add(this.monsterMesh);

            // AnimationMixer 설정
            this.mixer = new THREE.AnimationMixer(group);
            console.log(`[MonsterAnimations] Clips found:`, gltf.animations.map(c => c.name));
            gltf.animations.forEach(clip => {
                // Root Motion을 프로그램적으로 제거: 수평 이동 트랙 필터링
                clip.tracks = clip.tracks.filter(track => {
                    const name = track.name.toLowerCase();
                    const isRootPos = name.includes('.position') && 
                                     (name.includes('hips') || name.includes('root') || name.includes('pelvis') || name.includes('scene'));
                    return !isRootPos; // 루트 이동 트랙은 제거 (제자리걸음 유도)
                });

                const action = this.mixer!.clipAction(clip);
                action.setEffectiveTimeScale(0.3); // 애니메이션 속도를 0.3배로 더 늦춤
                this.animations.set(clip.name, action);
            });

            // idle 애니메이션 재생
            const idleAction = this.animations.get('Idle') || 
                               this.animations.get('idle') || 
                               this.animations.get('mixamo.com') || 
                               this.animations.get('mixamo.com|Layer0');
            if (idleAction) {
                console.log(`[MonsterClientLog] Playing initial animation: ${idleAction.getClip().name}`);
                idleAction.play();
            } else if (this.animations.size > 0) {
                const firstAction = Array.from(this.animations.values())[0];
                console.log(`[MonsterClientLog] Playing fallback initial animation: ${firstAction.getClip().name}`);
                firstAction.play();
            }

            // 재질 수집 및 불필요한 메쉬(하얀 박스 등) 숨기기
            this.materials = [];
            group.traverse((child) => {
                const mesh = child as any;
                if (mesh.isMesh) {
                    const name = (mesh.name || '').toLowerCase();
                    // SkinnedMesh가 아니면서 이름에 box, cube, collision 등이 포함된 경우 숨김
                    if (!mesh.isSkinnedMesh && (name.includes('box') || name.includes('cube') || name.includes('collision') || name.includes('collider'))) {
                        mesh.visible = false;
                        return;
                    }

                    mesh.frustumCulled = false; // BoundingBox로 인한 사라짐 방지
                    const mat = mesh.material as THREE.MeshStandardMaterial;
                    if (Array.isArray(mesh.material)) {
                        this.materials.push(...(mesh.material as THREE.MeshStandardMaterial[]));
                    } else {
                        this.materials.push(mat);
                    }
                }
            });

            group.userData = { isMonster: true, monsterId: data.id };
            scene.add(group);
            this.monsterMesh = group;

            this.currentPos.copy(group.position);
            this.targetPos.copy(group.position);
            this.currentVisualY = groundY + this.baseYOffset;
            this.targetScale = 1.0;
            this.currentScale = 1.0;
            this.facingAngle = 0;

            this.previousMonsterPos.copy(group.position);
            this.previousWorldVel.set(0, 0, 0);
            this.isMoving = false;
            this.stopTimer = 0;

            console.log(`[MonsterClientLog] Spawned GLTF in Scene at:`, group.position, `GroundY:`, groundY);
        }, undefined, (err) => {

            console.error(`[MonsterClientLog] Failed to load monster GLB!`, err);
        });
    }

    private setSense(data: Pick<MonsterData, 'heading' | 'state'>) {
        if (data.heading) this.heading = new THREE.Vector3(data.heading.x, data.heading.y, data.heading.z);
        if (data.state) this.state = data.state;
    }

    update(data: Pick<MonsterData, 'position' | 'heading' | 'state'>) {
        this.setSense(data); // 모델을 읽는 중에도 상태는 기억한다
        if (!this.monsterMesh) return;
        this.targetPos.set(data.position.x, data.position.y, data.position.z);
    }

    damage(_hp: number, maxHp: number, scale: number = 1.0) {
        if (!this.monsterMesh) return;
        if (_hp <= 0) {
            soundManager.playDeath();
        } else {
            soundManager.playHit();
        }

        this.flashTimer = 0.2;
        console.log(`Monster HP: ${_hp}/${maxHp}, Scale: ${scale}`);
        this.targetScale = scale;
    }

    animate(_time: number, deltaTime: number = 0.016, _camera?: THREE.Camera) {
        if (!this.monsterMesh) return;

        // 1. 애니메이션 믹서 및 상태 전환
        this.mixer?.update(deltaTime);
        if (this.isMoving) {
            this.switchAnimation('Walk');
        } else {
            this.switchAnimation('Idle');
        }

        // Root Motion 방지: 그룹 내의 모든 자식과 루트 골격을 강제로 중앙(0, 0)에 고정
        this.monsterMesh.children.forEach(child => {
            child.position.x = 0;
            child.position.z = 0;
        });
        this.monsterMesh.traverse((child: any) => {
            if (child.isBone && (child.name.toLowerCase().includes('hips') || child.name.toLowerCase().includes('pelvis') || child.name.toLowerCase().includes('root'))) {
                child.position.x = 0;
                child.position.z = 0;
            }
        });

        // 2. 피격 플래시
        if (this.flashTimer > 0) {
            this.flashTimer -= deltaTime;
            const isFlashing = this.flashTimer > 0;
            this.materials.forEach(mat => {
                if (isFlashing) {
                    mat.emissive?.setHex(0xff2222);
                    mat.emissiveIntensity = 2.0;
                } else {
                    mat.emissive?.setHex(0x000000);
                    mat.emissiveIntensity = 0.1; // Restore base visibility
                }
            });
        }

        // 3. 위치/스케일 보간
        this.currentPos.lerp(this.targetPos, 0.12);
        const surface = getSurface();
        // 지면 높이: 평면은 y, 행성은 중심에서의 반경
        const targetGroundY = surface.groundHeight(toVec3(this.currentPos)) + this.baseYOffset;
        this.currentVisualY = THREE.MathUtils.lerp(this.currentVisualY, targetGroundY, 0.15); // 높이 보간 추가
        this.currentScale += (this.targetScale - this.currentScale) * 0.1;

        // 4. 현재 실제 위치 계산
        const currentRealPos = surface.kind === 'planet'
            ? this.currentPos.clone().normalize().multiplyScalar(this.currentVisualY)
            : new THREE.Vector3(this.currentPos.x, this.currentVisualY, this.currentPos.z);

        // 5. 월드 속도 계산 (이동/정지 판정)
        const worldVel = new THREE.Vector3()
            .subVectors(currentRealPos, this.previousMonsterPos)
            .divideScalar(deltaTime);
        const speed = worldVel.length();

        if (speed > this.MOVE_THRESHOLD) {
            this.isMoving = true;
            this.stopTimer = this.STOP_DELAY;
        } else {
            if (this.stopTimer > 0) this.stopTimer -= deltaTime;
            else this.isMoving = false;
        }

        // 6. 그룹 위치 및 균일 스케일 적용
        this.monsterMesh.position.copy(currentRealPos);
        const finalScale = this.currentScale * this.baseScale;
        this.monsterMesh.scale.setScalar(finalScale);

        // 7. 보는 방향(서버가 안 주면 이동 방향)으로 부드럽게 회전. 멈춰서 둘러볼 때도 돈다
        const lookDir = this.heading ?? (this.isMoving ? worldVel : null);
        if (lookDir) {
            // 접평면 기준: 오른쪽 성분과 뒤쪽(-forward) 성분 (평면에서는 x, z)
            const basis = surface.tangentBasis(toVec3(currentRealPos));
            const right = lookDir.dot(toThree(basis.right));
            const back = -lookDir.dot(toThree(basis.forward));
            if (Math.hypot(right, back) > 0.5) {
                const targetAngle = Math.atan2(right, back);
                let diff = targetAngle - this.facingAngle;
                while (diff > Math.PI) diff -= Math.PI * 2;
                while (diff < -Math.PI) diff += Math.PI * 2;
                this.facingAngle += diff * 0.12;
                this.monsterMesh.quaternion.setFromAxisAngle(toThree(basis.up), this.facingAngle);
            }
        }
        if (surface.kind === 'planet') {
            // 행성: 몸의 y축을 up에 맞추고, 진행 방향(facingAngle)으로 돌린다
            const b = surface.tangentBasis(toVec3(currentRealPos));
            const up = toThree(b.up);
            const facing = toThree(b.right).multiplyScalar(Math.sin(this.facingAngle))
                .addScaledVector(toThree(b.forward), -Math.cos(this.facingAngle));
            this.monsterMesh.quaternion.setFromRotationMatrix(
                new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, facing), up, facing),
            );
        }



        this.previousMonsterPos.copy(currentRealPos);
        this.previousWorldVel.copy(worldVel);
    }

    switchAnimation(name: string) {
        let action = this.animations.get(name) || 
                       this.animations.get(name.toLowerCase()) || 
                       this.animations.get(name.charAt(0).toUpperCase() + name.slice(1).toLowerCase());

        // 현재 모델의 특이 케이스(클립이 하나뿐인 경우) 대응
        if (!action) action = this.animations.get('mixamo.com');
        if (!action && this.animations.size > 0) action = Array.from(this.animations.values())[0];

        if (!action) return;

        if (!action.isRunning()) {
            this.animations.forEach((a) => {
                if (a !== action) a.stop();
            });
            action.play();
        }
    }

    /** 보스 머리 위 한 점 (표면 위쪽으로). 모델 크기로만 정해서 막대가 흔들리지 않는다 */
    getHeadPos(out: THREE.Vector3): THREE.Vector3 | null {
        const m = this.monsterMesh;
        if (!m) return null;
        const up = toThree(getSurface().up(toVec3(m.position)));
        return out.copy(m.position).addScaledVector(up, this.topY * this.currentScale * this.baseScale + 1.5);
    }

    getHalfWidth(): number {
        return this.halfWidth * this.currentScale * this.baseScale;
    }

    remove() {
        this.state = null;
        this.heading = null;
        if (this.monsterMesh) {
            this.mixer?.uncacheRoot(this.monsterMesh);
            disposeTree(this.monsterMesh); // 씬에서 떼고 geometry·재질·텍스처·뼈대 텍스처를 정리한다
            this.monsterMesh = null;
            this.mixer = null;
            this.animations.clear();
            this.materials = [];
        }
    }
}

export const monsterManager = new MonsterManager();
