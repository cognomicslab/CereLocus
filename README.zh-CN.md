<div align="center">

[English](./README.md) · **简体中文**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/readme-hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./assets/brand/readme-hero-light.svg">
  <img alt="CereLocus（原名 3D_brain）— 交互式三维脑图谱、MNI152 坐标探针与多模态全脑图工作台" src="./assets/brand/readme-hero-light.svg" width="540">
</picture>

<p>
  <strong>三维脑图谱 · MNI152 坐标探针 · 多模态全脑图工作台</strong><br>
  <sub>原名 <em>3D_brain</em> · 由 <a href="https://github.com/cognomicslab">Cognomics Lab</a> 维护</sub>
</p>

<p>
  <a href="https://cerelocus.pages.dev/"><strong>在线应用 ↗</strong></a> ·
  <a href="https://cerelocus.pages.dev/animal/">动物脑版</a> ·
  <a href="https://cerelocus.pages.dev/verify.html">图谱核验</a> ·
  <a href="https://cerelocus.pages.dev/pipeline.html">技术流程</a> ·
  <a href="./zotero-plugin/README.zh-CN.md">CereLocus for Zotero v1.1.7</a> ·
  <a href="./guides/USER_GUIDE.zh-CN.md">用户手册</a> ·
  <a href="./LICENSE">MIT 协议</a> ·
  <a href="./docs/THIRD_PARTY_LICENSES.txt">第三方许可说明</a>
</p>

</div>

在浏览器本地运行的三维脑图谱、MNI152 坐标探针与多模态全脑图工作台。无需安装、文件零上传，即可在三维视图中查看脑区边界、联动 MNI152 T1w 三向切片并进行文献功能解码。

![CereLocus 主界面：选中左侧额中回、五抽屉模块化脑区卡片与 MNI152 T1w 三向体素切片](./assets/screenshots/01-main-atlas-slices.png)

## 三大核心入口

- **脑区（Regions）** — 内置 9 套人脑 MNI152 灰质图谱（Harvard–Oxford、AAL3、Brainnetome 246、Glasser 360、Brodmann、Schaefer 100 / 200、Desikan–Killiany、Destrieux 2009）、**HCP-1065** 白质纤维流线（46 束，配平滑脑回玻璃脑外壳）以及 **fs_LR 32k / fsaverage5** 皮层表面模板。点击脑区弹出五抽屉模块化卡片（认知功能、8 套功能网络覆盖、关联白质纤维、同点图谱对照、多模态脑区剖面），并与 MNI152 T1w 三向切片实时联动。
- **坐标（Coordinates）** — 输入单个 MNI152 坐标或导入批量坐标表，点击 **X / Y / Z 轴**显式锁定单轴拖动并自动平滑切换至最佳正交视角；实时计算球内功能网络归属、**NeuroStore 2026-11** 文献功能解码（17,977 篇研究、41 项认知概念）以及 10 套人脑图谱同点对照。
- **脑图（Brain Maps）** — 收录 **8 大神经科学领域、60 套脑图**，支持 fsLR 32k **折叠 / 膨胀 / 蝴蝶平摊**皮层视图及 43 个皮层下/小脑核团透视：
  - **功能网络（9）**：Yeo 7 / 17、DU15NET、CAB-NP 12、Kong 17、Gordon 17、Shen 8、Shirer 13 与 **NeuroMark 2.2**（14 个子域 105 个可重叠 ICA 成分）。
  - **认知功能（2）**：**NeuroStore 2026-11**（41 项逐顶点连续 6 mm 球核皮层激活图）与 Neurosynth PC1。
  - **神经递质受体与突触密度（20）**：19 种 PET/SPECT 受体与转运体图谱（5-HT2a、D2、DAT、GABAA、MOR、CB1、VAChT 等）及 SV2A。
  - **能量代谢（4）、电生理（7）与微结构梯度（8）**：ASL CBF、CMRGlu、CMRO2、CBV；MEG delta–gamma2 频段功率与内禀时间尺度；T1w/T2w 髓鞘、皮层厚度、S–A 轴及功能/进化/发育梯度。
  - **基因表达（1）与临床疾病（9）**：**Allen 人脑图谱（AHBA）** 15,633 个可检索基因，以及 **ENIGMA** 脑区级皮层临床图谱。

## 科研工作流扩展

- **[动物脑版](https://cerelocus.pages.dev/animal/)** — 内置小鼠 **Allen CCFv3**（Bregma 立体定位坐标）与猕猴 **NMT v2.1**（EBZ 坐标）三维图谱及三向切片。
- **[CereLocus for Zotero v1.1.7](./zotero-plugin/README.zh-CN.md)** — Zotero 7–11 伴侣插件，在 PDF 中划选脑区名或坐标即可在侧栏三维定位，并将结果连同原页回链写入 Zotero 笔记。
- **本地分析与离线客户端** — 支持本地导入自定义 NIfTI、GIfTI、CIFTI 文件并在浏览器端完成计算（零上传）；可一键安装为支持离线使用的桌面 PWA 应用。

## 界面与功能一览

| 逐顶点连续工作记忆脑图（fsLR 32k 膨胀表面） | 5-HT2a 血清素受体 PET 蝴蝶平摊视图 |
| --- | --- |
| ![膨胀皮层上的工作记忆逐顶点连续热图][heatmap] | ![5-HT2a 受体密度皮层蝴蝶平摊图][flatmap] |

| 三维 MNI152 坐标探针与 X 轴显式锁定 | HCP-1065 白质纤维流线（46 束 + 平滑玻璃脑） |
| --- | --- |
| ![选中 X 轴自动正交对齐的三维坐标探针与球内解码][probe] | ![平滑脑回玻璃脑内的 HCP-1065 46 束白质纤维][tracts] |

| AAL3 脑区拆解视图 | 动物脑版（小鼠 Allen CCFv3 立体定位） |
| --- | --- |
| ![AAL3 脑区拆解视图][exploded] | ![小鼠 Allen CCFv3 海马 CA3 定位与三向切片][animal] |

[heatmap]: ./assets/screenshots/04-functional-heatmap.png
[flatmap]: ./assets/screenshots/07-brain-maps-flatmap.png
[probe]: ./assets/screenshots/08-coordinate-probe-3d.png
[tracts]: ./assets/screenshots/03-hcp1065-white-matter.png
[exploded]: ./assets/screenshots/02-exploded-view.png
[animal]: ./assets/screenshots/05-animal-brain.png

## 项目结构导览

> **访客提示：**[`docs/`](./docs/README.md) 是由 `npm run build` **自动生成的线上发布产物目录**（供 Cloudflare Pages 与 GitHub Pages 直接部署），并非文档源码。阅读中文使用手册请前往 [`guides/`](./guides/README.md)，查看前端核心代码请前往 [`src/`](./src/README.md)。

| 分组 | 目录 | 说明 |
| --- | --- | --- |
| **文档与插件** | [`guides/`](./guides/README.md) | 中英文完整用户手册 |
| | [`zotero-plugin/`](./zotero-plugin/README.zh-CN.md) | CereLocus for Zotero v1.1.7 伴随插件源码 |
| | `assets/` | README 界面截图与深/浅双主题矢量品牌横幅 |
| **核心源码与数据** | [`src/`](./src/README.md) | Web 应用核心模块、Worker、样式及 `src/templates/` 页面模板 |
| | [`public/`](./public/README.md) | 经 SHA-256 校验的脑图谱、60 套 Brain Maps、多模态参考图与皮层模板 |
| | [`tests/`](./tests/README.md) | 自动化测试套件（`npm test`，共 700 项用例） |
| **构建与线上发布** | [`scripts/`](./scripts/README.md) | 按职责拆分为 `build/`、`data/`、`verify/`、`capture/` 四个子目录 |
| | [`functions/`](./functions/README.md) 与 `lib/` | Cloudflare Pages 无服务器 API 路由与共享辅助模块 |
| | [`docs/`](./docs/README.md) | 线上站点发布包（自动构建生成，请勿手工修改） |

## 快速开始

安装 Node.js 22 或更高版本后，先运行一次 `npm ci`，再按需执行以下命令。

| 命令 | 用途 |
| --- | --- |
| `npm start` | 在 `http://127.0.0.1:4173` 启动本地服务器。 |
| `npm run build` | 构建网站与离线单文件版。 |
| `npm test` | 运行全量自动化测试。 |
| `npm run build:zotero` | 打包 Zotero 插件（`.xpi`）并刷新更新源。 |

## 数据来源与许可

CereLocus 源代码采用 [MIT 协议](./LICENSE)。内置图谱、NeuroStore 2026-11、neuromaps、NeuroMark 2.2、AHBA 与 ENIGMA 汇总数据均保留原始来源条款，详见 [第三方许可说明](./docs/THIRD_PARTY_LICENSES.txt) 与 [脑图许可清单](./docs/brain-maps/LICENSES.txt)。[图谱核验页](https://cerelocus.pages.dev/verify.html) 提供各图谱原始来源、SHA-256 校验值与 MRIcroGL 渲染对照；[技术流程](https://cerelocus.pages.dev/pipeline.html) 详述坐标变换与统计校正方法。
