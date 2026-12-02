# 移动端画质与性能排查

## 画质档

默认按主指针是否为触屏类设备（`pointer: coarse`）选择画质。可在同一设备上用 `?quality=mobile` 和 `?quality=desktop` 刷新对照。

| 设置 | 移动档 | 桌面档 |
| --- | --- | --- |
| 3D 画布 DPR 上限 | 2 | 2 |
| MSAA | 关闭 | 开启 |
| 后处理 | 开启 | 开启 |
| 方向光阴影贴图 | 1024² | 2048² |
| 地形砖投影 | 关闭 | 开启 |
| 详细地形块 | 84×84 格 | 96×96 格 |

画布使用设备 DPR，并由渲染器限制到 2。后处理由两档共用的 `worldConfig.postProcessing` 控制。

## 积木几何 LOD

共用积木几何的地形、水和熔岩，按相机焦平面上单个水平凸点投影直径的短轴统一选档。下表是初次选档的阈值，后续切换有 15% 的滞回。

| 档位 | 参考直径 | 每块三角形 | 砖顶 |
| --- | ---: | ---: | --- |
| LOD0 | ≥ 8 px | 172 | 原模型的四颗凸点 |
| LOD1 | ≥ 4 且 < 8 px | 92 | 六边形凸点，保留高度 |
| LOD2 | < 4 px | 20 | 保留倒角砖身，地形靠材质表现凸点；水不使用地形凸点着色 |

排查水面摩尔纹时可固定种子和横屏视角。在开发服用 `#debug` 打开页面后，从控制台读取 `window.__experience.world.brickLOD` 的 `studPixels` 和 `level`。远处投影不足一像素的砖身倒角也会形成条纹。

## 真机对照

1. 在同一手机、浏览器和屏幕方向下，分别刷新 `/?quality=desktop` 与 `/?quality=mobile`。等地形稳定后先悬停，再沿同一方向连续飞行；分别记录帧间隔 P95/P99。中档机可先以 P95 ≤ 33.3 ms（30 FPS 的帧预算）为目标。
2. 开发服用 `/?quality=mobile#debug` → **Performance → Log snapshot** 查看设备 DPR、三角形、CPU/GPU 计时和区块构建。悬停慢时先比较 GPU 时间和三角形数。跨块才顿时，用下方路线报告对照 Worker 构建与主线程应用/上传时间。
3. 需要可重复的多地貌路线时，在支持 WebGPU 的设备打开 `/dev/prefab-preparation-validation.html?quality=mobile`，点击 **Run world route**，保存结果后换 `desktop` 再跑一次。

Worker、飞行高度 LOD 和块尺寸的桌面 GPU 对照见[架构升级的实现与测量](架构升级.md#5-实现与测量2026-11-27)。
