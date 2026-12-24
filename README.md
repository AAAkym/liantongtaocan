<p align="center">
  <img src="docs/assets/cover.png" width="100%" alt="联通智家 · 家庭通信套餐规划 Agent｜跨网查账、三维组网、首年费用试算">
</p>

<p align="center">
  <a href="https://github.com/AAAkym/liantongtaocan/releases/download/v0.2.0/unihome-demo.mp4"><img src="docs/assets/watch.png" width="27%" alt="下载 54 秒演示视频"></a>&nbsp;
  <a href="https://github.com/AAAkym/liantongtaocan/releases/download/v0.2.0/unihome-preview.html"><img src="docs/assets/try.png" width="25%" alt="下载离线体验页"></a>&nbsp;
  <a href="https://github.com/AAAkym/liantongtaocan/releases/download/v0.2.0/unihome-windows.zip"><img src="docs/assets/run.png" width="28%" alt="下载 Windows 工作台"></a>
</p>

<p align="center">
  <strong>营业厅客户经理和一家人坐在同一块屏幕前，逐张核账，逐人决定去留，逐月看清费用。</strong>
</p>

<p align="center">
  <a href="docs/guide.md">上手指南</a>　·　<a href="docs/assets/receipt.png">导出的方案单</a>　·　<a href="data/README.md">资费依据</a>　·　<a href="docs/verification.md">418 项测试与浏览器复验</a>
</p>

## “妈妈不转网，还能省多少？”

本人用移动，每月 79 元。妈妈用电信，每月 59 元。把三期账单放在一起，两张卡月均支出 **138 元**，流量峰值 35 GB，通话峰值 130 分钟。

小联从 28 款产品中找出 **9 种合办、253 种分办**的候选组合。两人都能调整时，排在最前面的是各办一套。客户补了一句“妈妈不转网，保留原套餐”，小联先让客户确认变更，再把妈妈的 59 元原样计回家庭总账。

| 客户的选择 | 每月怎么算 | 首年支出 | 比原来少付 |
|:--|--:|--:|--:|
| 两张卡都保持原样 | 79 + 59 | 1,656 元 | — |
| 两人各办一套 | 39 + 39 | 936 元 | **720 元** |
| 只调整本人，妈妈保留原套餐 | 39 + 59 | 1,176 元 | **480 元** |

**妈妈保留原套餐的代价是每月 20 元。** 客户能看到这个选择对全家的影响，也可以点「上一版」回去比较。

<a href="https://github.com/AAAkym/liantongtaocan/releases/download/v0.2.0/unihome-demo.mp4">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/poster.jpg">
    <img src="docs/assets/walkthrough.gif" width="100%" alt="实录节选，插件从本地模拟页面导入三期账单，补入妈妈的电信卡，比较合办与分办，确认妈妈保留原套餐并导出方案">
  </picture>
</a>

<sub>视频使用合成账单与本地模拟的移动官网页面，扩展和工作台实际运行。金额仅为示例试算。　[看三期输入和断言](tests/test_demo.py) · [看完整方案单](docs/assets/receipt.png)</sub>

<details>
<summary><strong>为什么两张卡都算 39 元？展开核一笔账</strong></summary>

本例采用[联通魔方全国版 1.0 的公示快照](data/公示核对/26JT300332.png)。39 元是流量与国内主叫合计的月消费下限。用量增加时，费用可能超过 39 元。

| 2026 年完整账期 | 本人用量 | 妈妈用量 | 两卡实付合计 |
|:--|--:|--:|--:|
| 9 月 | 18 GB · 72 分 | 12 GB · 45 分 | 138 元 |
| 10 月 | 16 GB · 68 分 | 14 GB · 42 分 | 138 元 |
| 11 月 | 20 GB · 80 分 | 15 GB · 50 分 | 138 元 |

以本人 11 月为例，按通话分钟全部计作主叫估算，流量费为 20 × 1.5 = 30 元，语音费为 80 × 0.1 = 8 元。合计 38 元，按最低消费补至 39 元。其余五笔也都没有超过下限。把三个观测月依次循环至 12 个完整月，得到表中的首年支出。短信等另计。

[按量计价代码](backend/tariffs.py) · [月度核算](backend/advisor.py) · [用量边界测试](tests/test_tariffs.py)

</details>

## 首月 39 元，为什么小联建议别换？

一张模拟卡月费 75 元，三个月分别用了 20、70、180 GB，每月主叫 1 分钟。按量报价依次是 39、86.10、196.10 元。把这三个账期循环四次，首年要付 **1,284.80 元**，比保留原套餐多付 **384.80 元**。

**如果不想依赖 Wi-Fi，先查有多少流量能在河南省内扣减。** 以 70 GB 全国加 200 GB 省内的渠道报价为例，高峰月至少有 110 GB 要走省内包。假设每月 39 元，原号月租另付 8 元，首年再加 10 元卡费，合计 574 元。原号如果维持原套餐，这张新卡反而要多花 478 元。郑州是否受理和原号能否降档都要另核。

![单卡模拟账单，分别核对省内流量门槛、保号月租和卡费](docs/assets/single-review.png)

打开[套餐库的大流量与校园分类](docs/assets/campus-library.png)可查 9 款通用流量至少 100 GB 的公示套餐、两条省内询价及校园渠道产品。云智手机校园定向 200 GB 只覆盖指定云机访问，普通手机上网仍看主套餐通用额度。

假如高峰月能把 130 GB 改走 Wi-Fi，其他月份也能把手机用量降到 50 GB 以内，[悦享卡语音版](data/公示核对/26HA300304.png)首年基础费就只要 588 元。但每月另付 30 元上网费，全年又会比原来贵 48 元。点「另看需要 Wi-Fi 的方案」，改一改这笔费用就能看到全年差额。

[查看算法与适用范围](docs/guide.md#单卡省钱建议) · [复算模拟账单](tests/test_alternatives.py) · [核对套餐来源](data/README.md)

## 五张卡、三处宽带，为什么换完反而贵了？

自家要千兆，父母家要 500 兆，出租房还要 300 兆。儿童手表不能换。客户经理切到[六款 Excel 样表](data/catalog.xlsx)，让五张[模拟账单](public/samples/)实际走一遍本地 OCR。

![工作台实测，三维住宅旁列出家庭成员、宽带归属和每组费用。两套 139 元档加二宽及手表，每月共 298 元](docs/assets/family.png)

| 现场改一个条件 | 首个完整月 | 首年支出 | 相对原支出 |
|:--|--:|--:|--:|
| 保持现状 | 386 元 | 4,632 元 | — |
| 保留手表，四人分两组 | 298 元 | 3,576 元 | 少付 1,056 元 |
| [“爸妈不转了”](docs/assets/retained.png)，三处宽带都要 | **436 元** | **5,232 元** | **多付 600 元** |
| 再取消出租房宽带需求 | 327 元 | 3,924 元 | 少付 708 元 |

只给夫妻办一套 169 元档，加上二宽 10 元、父母 138 元和手表 10 元，合计 **327 元**。但一套最多带两处宽带，出租房还没有着落。只要这处需求还在，327 元就不能进入完整方案排名。客户明确取消后，这个价格才成立，服务范围也随之改变。

[查看分组方案单](docs/assets/family-receipt.png) · [检查缺一处宽带时的测试](tests/test_planner.py) · [下载五种情景的离线体验页](https://github.com/AAAkym/liantongtaocan/releases/download/v0.2.0/unihome-preview.html)

## 小联负责追问，核算程序负责算钱

| 营业厅里容易算错的事 | 工作台怎么处理 | 实现 |
|:--|:--|:--|
| 截图里同时出现套餐额度、余额和已用量 | 本机识别原图，分开提取费用和用量。未知项留空，冲突交给客户核对 | [读单](backend/recognize.py) · [核对界面](docs/assets/ocr.png) |
| 主副卡出现在同一张账单里 | 分开登记谁付费、谁共享流量、谁共享语音。同一统付组按月去重 | [家庭汇总](backend/planner.py) |
| 两个人的流量高峰错开 | 先按月加总同组成员的用量，再分别取流量和语音峰值，避免把不同月的个人峰值直接相加 | [峰值用例](tests/test_planner.py) |
| 两款套餐月租相同，只有其中一款优惠 | 公示产品按版本和编号绑定优惠，Excel 按批次和行号区分。逐月计算到期恢复价 | [优惠登记](docs/assets/offer.png) · [计价](backend/tariffs.py) |
| 客户临时改变主意 | 小联生成修改草案，客户确认后重算。选中方案同步更新分组、月度明细和导出长图 | [对话调度](backend/agent.py) · [结果展示](src/Results.tsx) |

<details>
<summary><strong>展开技术架构与计算范围</strong></summary>

```mermaid
flowchart TD
    A["河南移动扩展 · 本人登录后触发"] --> C["逐卡核对归属、账期和用量"]
    B["截图 · 手机传图 · 手填"] --> C
    C --> D["确认家庭范围与保留条件"]
    D --> E["本地 Python 核算"]
    F["公示快照 / 九列 Excel"] --> E
    E --> G["检查卡位、共享容量与宽带地址"]
    G --> H["逐月计费 · 按首年支出排序"]
    H --> I["三维分组 · 备选方案 · 可打印明细"]
    I --> J["小联提出修改草案"]
    J --> |客户确认| D
    style E fill:#b82321,color:#fff,stroke:#b82321
    style I fill:#1b2a46,color:#fff,stroke:#1b2a46
```

- **前端**使用 React、TypeScript、Vite 和 [Three.js](src/house.ts)。住宅可旋转，窄屏可切换家庭全景与助手。
- **本地服务**使用 [FastAPI](backend/app.py)、RapidOCR、ONNX Runtime 和 openpyxl。可选 DeepSeek 工具调用。无密钥时可在本机完成示例。
- **搜索范围**最多 10 张卡、4 处宽带、两组新套餐。对相同保留成员和产品组合，保留首年已列支出最低的可行分配。结果仅在所选产品和约束范围内比较。

</details>

## 开始体验

**只想快速看效果**　下载[离线体验页](https://github.com/AAAkym/liantongtaocan/releases/download/v0.2.0/unihome-preview.html)，用浏览器打开。切换家庭条件，拖动月份看累计差额。页面展示[核算引擎预先生成](scripts/export_preview.py)的五组结果，无需联网和账号。

**想拿自己的条件试算**　下载 [Windows 预构建包](https://github.com/AAAkym/liantongtaocan/releases/download/v0.2.0/unihome-windows.zip)，完整解压后双击 `启动工作台.cmd`。需安装 uv 或带 `py` 启动器的 Python 3.12，首次联网安装依赖。前端已构建，无需 Node.js。

**从源码启动**　Windows 下准备 Git、uv 和 Node.js 24，在 PowerShell 中运行。

```powershell
git clone https://github.com/AAAkym/liantongtaocan.git
cd liantongtaocan
.\启动工作台.cmd
```

打开[本机工作台](http://127.0.0.1:8766/?mode=local)。要复现五口之家的 **298 元**，先点「套餐库 → 原 Excel 六款 → 使用所选套餐」，再点「体验五口之家示例」，核对后加入家庭并确认总账。默认公示库与六款样表是两套不同的试算条件。

> [!IMPORTANT]
> **数据与办理边界**　[郑州资费目录](data/README.md)按 2026 年 12 月 24 日的项目快照记录，共 67 条，其中 28 款可参与当日试算、39 条供核对。仅河南移动提供浏览器扩展路径，其他运营商使用截图、文字或手填。本项目未接入运营商受理系统。渠道、携转资格、装机资源、合约及未列收费均需现场复核。

[使用与隐私说明](docs/guide.md) · [验证记录和复现命令](docs/verification.md) · [全部下载与校验值](https://github.com/AAAkym/liantongtaocan/releases/tag/v0.2.0)
