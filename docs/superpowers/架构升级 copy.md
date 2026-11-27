# Phase 2 架构升级 Brief：Worker 直出地形 + 三档高度 LOD + 细块尺寸放大

> **前置依赖**：本阶段建立在 Phase 1（Three.js r187 + 单 Biome 关卡无限滚动 + Worker 稀疏成团 prefab + 16B `Mesh + InstancedBufferGeometry` 池 + 四类 GPU 列过渡）完成之后。

## 1. 背景与核心目标

Phase 1 解决 prefab 与列过渡后，低空跨 chunk 的主线程剩余瓶颈会集中在**细地形填充（当前 ~10–15 ms/chunk：主线程解包 JS 对象、`BrickColorResolver` 逐砖跑 2D/3D 噪声、填 `mat4` + `computeBoundingSphere`）**；同时飞机升限高达 `72`（巡航 `5.5`），高空视野面积暴涨数倍，继续按低空规格渲染细砖与植被既浪费算力又限制可视地块范围。

**本阶段按 ① → ② → ③ 顺序推进三大目标**：
1. **地形砖数据全量 Worker 直出**：打破 15 ms 主线程地形填充上限，为放大 `chunkSize` 铺路；
2. **三档高度 LOD（L0 / L1 / L2）**：随爬升逐级退场小 prefab → 退场 tree → 切纯简模 Box/阶梯地形并大幅扩大高空视野地块数；
3. **基于实测数据温和放大细块 `chunkSize`**：在不破坏帧平稳性的前提下获得更多细地形覆盖。

---

## 2. 分步技术决策

### 阶段 ①：地形/水/熔岩实例数据迁入 `chunkBuild.worker.js` 直出
- **取消主线程大对象解包与噪声着色**：
  - 当前 `unpackChunkBuild()` 在主线程重建大量 `surfaceCells / biomeCells / placements` JS 对象，再在 `TerrainBrickRenderer.updateInstanceColors()` 里逐砖跑 `BrickColorResolver` 2D/3D Simplex 噪声。
  - 改为全部在 `chunkBuild.worker.js` 内完成（单 Biome 快速路径），直接输出 **Transferable 扁平 TypedArray**：
    1. **地形砖紧凑实例流**（全为纯平移，无旋转/缩放）：采用与 prefab 一致的 **`Mesh + InstancedBufferGeometry` + 16B/砖**（`vec3 chunkLocalPos + packedRGBA8(含 AO 后的最终线性/sRGB色)`，替代原 `64B mat4 + 12B color = 76B`），同步输出预计算好的 `boundingBox/boundingSphere` 与 `colorHistogram(Uint32Array(10))`；
    2. **水/熔岩砖紧凑位置流**：纯平移 `vec3`（12B/砖）+ 预计算包围体；无水关/非火山关跳过；
    3. **极轻表面高度查询图**：仅传回一块 `Int16Array(size * size)`（`96×96` 仅 18 KB，已合并水/熔岩顶层高度）供主线程 `World.sampleSurface()` 使用，**彻底废除主线程持有完整 `TerrainMap` 2D 对象树**。
- **调试面板实时调色兼容**：
  - `#debug` 的 `TerrainColorPanel` / `AOPanel`（含灰度 AO / noise 预览）仍需可用：不在平时常驻重对象，可在 Worker 同时或按需保留极轻只读原始属性（或调整颜色/AO 参数时重新触发活跃 chunk 的 Worker 重建/轻量重着色），按代码最简且不拖慢平时飞行来取舍。
- **GPU 列过渡与 `BrickLOD` 保持无缝**：
  - 地形/水/熔岩几何体仍走共享的 `BrickLOD` 3 档切换与 GPU `positionNode` 列过渡，主线程收到 Worker 结果后仅做缓冲拷贝/替换与 `needsUpdate = true`。

### 阶段 ②：三档高度 LOD + L2 高空扩大简模地块视野
- **驱动指标与防闪烁**：
  - 以**相对地面高度 `agl = cameraY - groundY`**（或飞机 `agl`，优先保证 `top / chase / cockpit` 三视角一致合理）驱动三档切换；
  - 所有切换边界必须带 **15%–20% 滞回区间**（升空阈值 > 降落阈值），防止俯仰/筋斗时反复跳档。
- **三档行为定义**：
  - **L0（低空）**：全细节 —— 细乐高砖（`BrickLOD` 自适应）+ 水/熔岩 + 树 + 全部 prefab；3×3 细块 + 外圈中/远景。
  - **L1（中空）**：只渲染 **乐高砖 + 水/熔岩 + 树**，隐藏所有小 prefab：
    - 进入阈值前的过渡高度带（约 2–3 世界单位）通过全局 uniform `uPrefabLodScale`（`1 → 0`）在 `positionNode` 中平滑缩进地面，归 0 后将普通 prefab 原型池 `visible = false`；
    - **新加载 chunk 的 Worker 传 `prefabDetail: 'treesOnly'`**，跳过 Cluster Seeding（Pass 2）；俯冲回 `L0` 时仅对已加载的活跃 slot 补跑 Pass 2，不重算地形。
  - **L2（高空）**：只渲染 **简单 Box / 阶梯地形**，隐藏 tree、隐藏 prefab、**暂停细乐高砖/水/熔岩渲染与流式构建**：
    - 过渡高度带内通过 `uTreeLodScale`（`1 → 0`）平滑收起树；细地形通过列过渡/粗盒溶解交接给简模地形，随后隐藏细 chunk slot 并暂停 `ChunkManager` 派发新的细地形 Worker 任务；
    - **复用并扩展现有 `VoxelTerrainPlaceholder` / `MidTerrainRing`**：L2 下不再挖空中心 3×3，改为由简模地形完整覆盖中心至远方，并动态**扩大高空可见半径**（如 `radius = 5 ~ 7`，即 **11×11 ~ 15×15 块**）；
    - **防 L2 跨块卡顿**：原 `VoxelTerrainPlaceholder.createChunk()` 在主线程同步采样，当半径扩大到 `5~7` 时跨边界会一次新建十余块。高空简模块采样必须**按帧预算分片或下沉到 Worker**（并复用单 Biome 快速高度采样 + 火山关 `site.distance` 保留）。
- **俯冲回低空（L2 → L1 → L0）与安全边界**：
  - **提前唤醒**：下降经过高于 L1 切换点的唤醒高度（结合向下速度 `vy < 0` 预判）时，提前恢复 `ChunkManager` 在后台预建落点下方细块，落地进入 L1/L0 前已由简模地形兜底，无黑洞；
  - **`World.sampleSurface()` 高空兜底**：当飞机下方细块尚未加载（L2 暂停期间或高速俯冲瞬时）时，直接回退到与简模地形同源的解析高度函数采样，确保 `aircraftMotion.js` 的 `groundAhead` / `softFloor` 防撞地逻辑始终可靠；
  - **阴影与云层联动**：L2 隐藏植被后停掉植被阴影投射（按需调整或暂停主方向光阴影贴图对纯无影简模地形的开销）；核查 `VoxelClouds`（`baseHeight = 3.35`）在飞机高空俯视与扩大视野半径时的范围匹配，避免云层边缘突兀截断。

### 阶段 ③：基于实测决定细块 `chunkSize` 放大（推荐候选 `84` 或 `96`，而非 `80`）
- **尺寸候选约束**：
  - 优先测试 **`72`（基线） vs `84` vs `96`**（均为 `6` 和 `12` 的整数倍，确保 `MidTerrainRing(cellSpan=6)` 与 `VoxelTerrainPlaceholder(cellSpan=12)` 边缘格完全整除不出现非均匀碎块；`80` 不能被 `6/12` 整除，不推荐）；
  - Phase 1 已将 prefab `localCellIndex` 定为 **14 bit**（支持至 `128×128`），放大到 `84` 或 `96` 无需改动 16B 实例格式；`chunks.halo = 8` 保持不变。
- **实测决策门禁**：
  - 在 `autumnForest`（高地被密度）与 `volcano`（高落差崖壁叠砖最多）两关，按巡航与冲刺速度（`maxSpeed = 7.92`）跑飞行路线基准；
  - 对比 Worker 单块耗时（需确认 2 个 Worker 吞吐跟得上 `chunkWorldSize / maxSpeed` 的跨块周期）、主线程单块应用/上传 P95 与峰值、桌面 & 移动档 GPU 三角形/帧时间、显存；
  - 选出在 **主线程无明显长帧尖峰、Worker 无队列堆积、GPU 留有余量** 前提下的最大档位定为默认 `chunks.size`（若实测 `96` 在移动档三角形吃紧，允许桌面/移动分档或停在 `84`）。

---

## 3. 仓库关键触点

- **地形 Worker 直出**：`src/world/chunks/chunkBuild.worker.js`、`src/world/chunks/chunkBuildData.js`、`src/world/bricks/TerrainBrickRenderer.js`、`src/world/bricks/WaterBrickRenderer.js`、`src/world/bricks/LavaBrickRenderer.js`、`src/world/bricks/BrickColorResolver.js`、`src/world/chunks/ChunkRenderSlot.js`
- **高度 LOD 与简模扩视野**：`src/world/chunks/ChunkManager.js`、`src/world/chunks/VoxelTerrainPlaceholder.js`、`src/world/chunks/MidTerrainRing.js`、`src/world/chunks/VoxelClouds.js`、`src/world/bricks/BrickLOD.js`、`src/world/world.js`、`src/world/WorldConfig.js`
- **调试与基准**：`src/debug/panels/ChunksPanel.js`、`src/world/levels/forestTrialBenchmark.js`（建议在 `#debug` 中暴露高度 LOD 阈值、当前档位与 L2 视野半径，方便实调与验收）。

---

## 4. 建议里程碑与验收标准

1. **M1（地形 Worker 直出）**：地形/水/熔岩实例数据与包围体由 Worker 直接生成 Transferable 紧凑缓冲，主线程移除 `TerrainMap` 大对象解包与主线程噪声着色。
   - *验收*：单块地形+水/熔岩主线程接收与上传耗时从 ~10–15 ms 压至 **P95 ≤ 1.5 ms**；颜色、AO、预览模式、列过渡与旧版一致；`sampleSurface` 正常。
2. **M2（三档高度 LOD + L2 扩视野）**：落地 L0/L1/L2 高度滞回状态机、`uPrefabLodScale / uTreeLodScale` 平滑退场、L1 跳过 Pass 2、L2 暂停细块并启用扩大半径的简模地形 + 俯冲提前唤醒与 `sampleSurface` 解析兜底。
   - *验收*：从 `y = 5.5` 连续爬升到 `72` 再高速俯冲落地，全程无闪烁、无黑洞、无撞地异常；L1 draw calls 与面数显著下降；L2 视野地块数达到 11×11+ 且连续高速飞行主线程无跨块长帧。
3. **M3（`chunkSize` 实测定档）**：在 `autumnForest` 与 `volcano` 实测 `72 / 84 / 96` 并给出对比数据，选定最终默认值并清理临时实验代码。
   - *验收*：`pnpm test` 无新增失败，`pnpm build` 通过，WebGPU 控制台 0 error，最终 `chunkSize` 有明确实测数据支撑而非拍脑袋取值。