# Three.js r187 · 单 Biome 无限飞行关卡（实施定稿）

普通入口保留飞行玩法，默认 `autumnForest`，支持 `?biome=desert` 等七关和 `#debug` 同页切关。`?trial=forest` 保留秋林试飞；移除 mixed 与混合世界调试项，不新增玩家选关界面。不引入 BatchedMesh、meshlet 或 GPU compute 放置。

1. **升级与生命周期**：使用 `three@0.187.x`、`PCFShadowMap` 与公开预热 API。按关加载有权重的原型，切关销毁关卡拥有的资源；不重复加载公共资源。核查 PMREM 的所有权与释放。删除 r185 私有预热、容量与清理补丁。
2. **原型烘焙**：按变体烘焙子 mesh 的世界矩阵、法线、固定原色与 biomeTint，合并不透明几何。保留全部变体；大小雪松共享几何、草甸花复用花型。火山拆为全部岩体和仅含晶簇的透明池。共享不透明 LEGO TSL 材质，火山另加透明材质。`aColorMode` 0 用 `aBaseColor`；1 查原型自己的调色板；2/3 由世界格坐标对树叶/树干做确定性 HSL 抖动。GLB 贴图优先烘焙顶点色，明显丢失辨识细节才保留贴图。
3. **生成**：Phase 1 使用 3×3 滚动窗口、72×72 格、halo 8。单 biome 跳过混合计算与跨线程权重数组，火山保留确定性的最近中心距离以生成锥体与火山口。无水关不创建水渲染器，非火山关不创建熔岩渲染器。Worker 按 epoch 预编译规则；大件按世界粗格抖动并按实际占地避让，小件按簇播种，种子跨界扩扫半径最多 3 格，世界行主序裁剪至本块。成员逐格复核水陆、岸线、坡度、水深与规则，保留 patch、密度与变体权重；允许为不穿模与岸边约束轻微降密。凸点对齐，支持旋转步进。同步回退和完整地图使用同一生成器。
4. **池与过渡**：每个原型一份持久 `Mesh + InstancedBufferGeometry`，实例传输及 CPU/GPU 记录均为 16B，无 `instanceMatrix` 或 `instanceColor`。记录为局部 xyz（3×f32）和 u32：旋转 4 bit、缩放 2、调色板 3、slot 4、格索引 14（128×128 完整地图使用单 slot）。每个池由活跃 slot 的连续 slice 构成，更新/释放后回填后缀、局部 `addUpdateRange`、精确设置 `instanceCount`，无固定分页空洞。按 slot 原点支持 `debugSpacing`，地形、水、熔岩与 prefab 及其投影使用[同一列波浪公式](../src/world/chunks/chunkReveal.js)，CPU 不逐帧改矩阵。AO/颜色预览隐藏 prefab，树及其他 prefab 独立显隐，rotationStep 重生成；飞机只采样地形。
5. **验收**：`pnpm test` 无新增失败、`pnpm build` 通过，桌面 Chrome/WebGPU 无 validation error。3×3 满载主 pass 按实际原型 2–14 次；投影另报 0–3 次。允许加载时预热，从交还飞行控制至离关，prefab 主/阴影 pass 无新增管线编译。单块主线程接收、拷贝与提交上传（不含地形解包与 GPU 执行）P95 ≤ 0.3 ms、峰值 ≤ 1.0 ms。逐关抽检跨界接缝、树冠、岸边、配色、晶簇与同步投影；反复同页切关后显存与资源计数归稳。

## 高度 LOD 预留接口

- `world.prefabPool.uTreeLodScale.value` 控制树，`world.prefabPool.uPrefabLodScale.value` 控制其他原型（含透明晶簇）。两者默认为 `1.0`；修改后主 pass 和阴影沿用同一 `positionNode`，围绕实例放置点缩放。
- Worker 每个构建任务可传 `prefabDetail: 'full' | 'treesOnly' | 'none'`，默认取 `config.placement.prefabDetail`（`'full'`）。`treesOnly` 只放置 `category: 'tree'`，`none` 跳过两个放置 pass，地形照常构建。
- 从 `treesOnly` 恢复完整细节：对已加载的 `slot` 调用 `world.prefabPool.fillGroundCover(slot.poolIndex, slot.terrainMap)`。Pass 2 从当前树记录读取占用格，只写非树池，结果与直接生成 `full` 一致。
- Phase 1 的细块为 72×72。[Phase 2](架构升级.md) 将细块调整为桌面 96×96、移动端 84×84。正方形细块沿用 14-bit `localCellIndex` 和 16B 实例记录，128×128 的最大索引为 16,383。

## 桌面 WebGPU 验收记录

2026-11-27，Windows、Chrome 158、NVIDIA Lovelace 硬件适配器、Three.js 0.187.0。用 `pnpm dev` 打开 `/dev/prefab-preparation-validation.html`，保持标签页在前台。每关固定路线跨越正负坐标，每关 36 个单块样本；draw 数为逐帧实际观察到的最大值。计时包含主线程 worker 消息处理、写入紧凑池和 `GPUQueue.writeBuffer` 调用，不含排队等待、地形解包和 GPU 执行，按 0.1 ms 报告。

| 关卡 | Prefab 主 pass | 阴影 pass | 单块 P95 (ms) | 峰值 (ms) |
| --- | ---: | ---: | ---: | ---: |
| `forest` | 14 | 3 | 0.2 | 0.3 |
| `autumnForest` | 14 | 3 | 0.2 | 0.3 |
| `desert` | 10 | 1 | 0.2 | 0.3 |
| `volcano` | 2 | 0 | 0.1 | 0.2 |
| `snowForest` | 6 | 1 | 0.1 | 0.1 |
| `meadow` | 11 | 2 | 0.2 | 0.3 |
| `wetland` | 11 | 1 | 0.2 | 0.2 |

- 七关及返回森林的 288 个样本中，加载阶段观测到 28 次 prefab 管线创建，飞行路线中为 0；未观察到 WebGPU validation error。普通入口另测秋林实际飞行跨块，`?trial=forest` 进入秋林试飞。
- 森林同一种子、同一窗口的 worker、`buildWorkers: 0`、注入 worker 失败三条路径，均产生相同的 2,981 条实例记录（逐字校验和相同）。完整地图以单 slot 渲染，实测最大格索引 16,330。
- `/dev/rendering-validation.html` 从森林到沙漠往返五次；相同驻留位置的三次森林读数均为 36 个 geometry、8 张 texture、156 个 uniform buffer、61,038,595 字节。这里记录的是 `renderer.info.memory` 的资源估算，不是系统级显存占用。
