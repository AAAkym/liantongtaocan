# 复验记录

[项目首页](../README.md) · [操作指南](guide.md) · [资费依据](../data/README.md)

## 单卡省钱建议与在线试算

当前主分支在 Windows 工作区重新运行了 304 项后端测试与 114 项前端、扩展测试，合计 **418 项**。前端限定 `--dir src`，排除了本机另存的源码副本。TypeScript 检查与 Vite 构建通过。[单卡条件试算测试](../tests/test_alternatives.py)覆盖了分项校验、保留原套餐、合约费用和省内包边界。[页面测试](../src/SingleReview.test.tsx)核对保号费、卡费、保留原套餐和省外流量超额处理。[套餐库测试](../src/TariffLibrary.test.tsx)检查按编号检索定向包和防止误选。

用三期模拟账单在浏览器验证了保留建议、报价切换和成本试算，桌面 1550 像素与手机 390 像素均检查了横向溢出。[现有浏览器流程](../scripts/verify_tariffs.py)完成了 34 次本机请求，含翻页、按编号优惠与 PNG 导出。原公开入口使用模拟数据复测，脚本、样式与本次构建一致，试算成功，个人账单库请求返回 403。

## v0.2.0 发布记录

本次验证在 Windows 上用单独导出的待发布源码安装依赖并构建。Python 3.12.14、Node.js 24.13.0、npm 11.6.2。浏览器用例访问本机 8766 上运行的工作台，核对了首页引用的构建脚本和样式与新构建一致。下表记录 2026 年 12 月 24 日这次运行，后续修改需重新运行。

| 范围 | 结果 | 如何复核 |
| --- | --- | --- |
| 后端、OCR、接口与计价 | 276 项通过 | [Python 用例](../tests/) |
| 前端与扩展 | 12 个测试文件、109 项通过 | [前端用例](../src/) |
| 生产构建 | TypeScript 检查与 Vite 构建完成 | [构建命令](../package.json) |
| 单卡与家庭比价 | 32 次本机请求，核对同价优惠、翻页到第 40 项、导出、390 像素布局 | [浏览器脚本](../scripts/verify_tariffs.py) |
| 五口之家 | 41 次本机请求，含 6 次 OCR，未记录浏览器脚本错误 | [浏览器脚本](../scripts/verify_ui.py) |
| 河南移动扩展 | 隔离 Chromium 中从本地模拟页面导入三期，确认后进入单卡试算 | [扩展脚本](../scripts/verify_extension.py) |
| 单文件回放 | 断网检查 320、390、768、1440 像素，分别切换五组结果、首末月和明细表 | [导出程序](../scripts/export_preview.py) |
| Windows 预构建包 | 单独解压并新建 Python 环境，验证首页、配置、套餐库、样图与扩展下载地址 | [打包程序](../scripts/package_workbench.py) |

合计 **385 项自动化测试**，不重复计入表中单独运行的浏览器流程。构建有 Three.js 分块约 504.51 kB 的体积提示，后端测试有一条 Starlette 测试客户端使用 httpx 的弃用提醒。

## 三条可独立复算的路径

### ① 两张卡的去留

[输入与预期值](../tests/test_demo.py)固定三个已结束账期和 2026 年 12 月的计算基准。合计月费 138 元，原费用年化 1,656 元。两张卡都可调整时，合办 9 项、分办 253 项，第一项首年 936 元。把妈妈的状态改为保留后，22 项候选均保留原服务，第一项首年 1,176 元。每次都检查 12 个月的费用。

组合数随用量、约束和可选产品改变。28 款产品由 19 款个人和 9 款家庭产品构成，另有 39 条核对记录。两条省内询价不计入 67 条公示记录。

### ② 五张卡、三处宽带与两次回退

| 操作 | 月费 | 对应验证 |
| --- | ---: | --- |
| 选六款样表，保留手表 | 298 元 | 139 + 139 + 10 + 10 |
| 锁定父母原服务 | 436 元 | 三处宽带仍须覆盖 |
| 删除出租房宽带 | 327 元 | 169 + 10 + 49 + 89 + 10 |
| 在内存副本中把第二条宽带从 10 元改成 18 元 | 335 元 | 仅增加 8 元 |
| 第一次回退 | 327 元 | 恢复表内价格 |
| 第二次回退 | 436 元 | 恢复第三处宽带需求 |

浏览器五张样图只提供一个完整账期。另有[三期合成数据回归](../tests/test_planner.py)验证同月加总、峰值、统付冲突与宽带缺口，离线预览的五口之家用这组三期数据。两条路径初始月费一致。

### ③ 不能把同价当作同一产品

[按编号验证](../tests/test_tariffs.py)用两款 49 元产品分别算价。仅给其中一款模拟前六个月每月减 10 元，第六个月为 39 元，第七个月恢复 49 元，另一款仍为 49 元。另测专属加包、容量边界、优惠开始月和过期版本。

## 从干净目录运行

```powershell
uv venv --python 3.12 .venv
uv pip install --python .venv/Scripts/python.exe -r requirements-dev.txt
npm ci
npm run build
npm test -- --maxWorkers=1 --no-file-parallelism
.venv/Scripts/python.exe -X utf8 -m pytest tests -q
```

只看首页两卡案例可运行 `.venv/Scripts/python.exe -X utf8 -m pytest tests/test_demo.py -q`。修改扩展后须先运行 `.venv/Scripts/python.exe scripts/package_extension.py`，再构建前端。

在一个终端启动服务。

```powershell
.venv/Scripts/python.exe -X utf8 -m uvicorn backend.app:app --host 127.0.0.1 --port 8766
```

确认本机已安装 Chrome。在另一个终端安装 Playwright Chromium，再运行浏览器复验。以下命令使用本地模式，请勿额外附加付费模型参数。

```powershell
.venv/Scripts/python.exe -m playwright install chromium
.venv/Scripts/python.exe -X utf8 scripts/verify_tariffs.py
.venv/Scripts/python.exe -X utf8 scripts/verify_ui.py
.venv/Scripts/python.exe -X utf8 scripts/verify_extension.py
```

源码目录完成构建后，可在 `.work/release/` 重新生成两类下载件。

```powershell
.venv/Scripts/python.exe -X utf8 scripts/export_preview.py
.venv/Scripts/python.exe -X utf8 scripts/package_workbench.py
```

**验证边界**　普通上传按系统日期筛选已结束月份，示例图使用 2026 年 11 月，离开有效账期后应更新测试素材。产品按日期检查有效期。固定日期的回归只证明该快照上的结果。本轮没有登录真实运营商账号、调用付费模型或提交业务订单。测试数量和示例费用不能推算真实识别准确率、节费率或营业厅转化率。
