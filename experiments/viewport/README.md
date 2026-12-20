# 设备视口对照：保留现有 Studio，继续验证大场景实例化

仅供实验。Three.js 0.180.0 安装在 `experiments/viewport/node_modules`，不在根依赖、Studio 包、全局插件或生产路径中。`bench.mjs` 借 Playwright 拦截本机测试页请求，只提供本次 JS、WASM 和受控 GLB，不启动 Studio 或写入工程库。构建器核对目录摘要，浏览器在加载两份 GLB 前再校验摘要。

在仓库根目录、有现有 Web 构建环境和 Chrome 时：

```sh
npm run build
npm install --prefix experiments/viewport --no-save --ignore-scripts --no-audit --no-fund three@0.180.0
node experiments/viewport/bench.mjs
REVERSE=1 node experiments/viewport/bench.mjs
```

可设置 `CHROME_BIN` 和 `PROBE_SHOTS=已有目录`。首次运行前应先保证实验目录中没有其他版本的 three。不要把 `node_modules` 纳入版本管理。

## 口径

- Chrome 159.0.8154.108，ANGLE Metal / Intel UHD Graphics 630，960 × 640，DPR 1，抗锯齿 WebGL2。先原生再 Three.js，反序复跑。原始记录：[AB](run-ab.json)、[BA](run-ba.json)。不是多机、多显卡的统计结论。
- 单设备使用同一 `cmm-v1` 或 `bench-v1` GLB、首个动作、相位、`detailSpec` 及 `camera` 矩阵。批量是同一 `factoryGeometry` LOD 1 工位盒体，**不是数百份完整 GLB**。12 / 120 / 480 台各 547 / 5152 / 20465 个盒体。相同正交轨迹，均无 HTML 标注。光照、着色器和提交机制不同，不追求逐像素相同。
- 每场景预绘一次，随后 36 帧；表内为到下一次 rAF 的 P50 / P95（ms，两个顺序取范围）。`submit` 是 JS 侧调用时间，不是 GPU 计时。静态相机巡览时 Three.js 保留实例缓冲，原路径每帧跨 JS/WASM 上传。动态对照两侧都逐帧改变每个实例颜色并重新提交，几何不变，未计复杂工艺重算。

| 负载 | Goeteia/WebGL2 | Three.js |
|---|---:|---:|
| 两个单设备分别测 | 16.7 / 16.8 | 16.7 / 16.7–16.8 |
| 12 台，巡览 | 16.7 / 16.7 | 16.7 / 16.7–16.8 |
| 120 台，巡览 | 66.6–66.7 / 83.3–83.4 | 16.7 / 16.8 |
| 480 台，巡览 | 266.6–266.7 / 383.4–400.0 | 16.7 / 16.8 |
| 12 台，更新 | 16.7 / 16.8 | 16.7 / 16.7–16.8 |
| 120 台，更新 | 66.7–83.3 / 116.6 | 16.7 / 16.7–16.8 |
| 480 台，更新 | 266.7–300.1 / 366.6–433.3 | 16.7 / 16.8 |

- `firstMs` 从实验脚本开始初始化适配器，到两份资产已安装、首个设备已绘制、中心拾取和一次 framebuffer 读回后下一帧。原路径 174.5 / 154.3 ms，Three.js 123.1 / 131.2 ms。不含首包下载与页面解析，不能当冷启动 SLA。
- 拾取共用现有包络算法，每种负载各设备中心全部命中。它验证相机与坐标，不是三角面拾取、遮挡准确率或 GPU 渲染正确性证明。另人工对照两侧单机和工位截图。
- 每 5 次 12 台与单机往返后用 CDP 触发 GC，共三次。原路径 JS 堆 1595/1595/1600 和 1572/1572/1577 KiB，Three.js 两轮均 3413/3415/3422 KiB；两侧各保留一张共享画布。这不能证明长期无泄漏，未计 WASM 线性内存和 GPU 驻留。

**决策**：Three.js 的批量路径值得进入下一轮原型，但本次不切换生产渲染。先对原生路径做批量数据交换与缓存对照，再用真实标签密度、工艺驱动位姿、多种材质、显存、上下文丢失、长时间重连和拾取验证两套适配器。现有 Studio 的无 WebGL2 回退由 `tests/cells.mjs` 另测，不属于 Three.js 实验结果。
