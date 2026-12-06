# 参与开发

**简体中文** · [English](CONTRIBUTING.md)

## 贡献政策

本项目由维护者主导开发，不接受未经邀请的外部 Pull Request，此类 PR 将直接关闭，不进行代码审查。维护者和受邀协作者按下文的 PR 流程提交改动。欢迎通过 Issue 报告缺陷或提出需求；安全漏洞请按[安全报告指南](SECURITY.zh-CN.md)提交。

项目使用 Rust、React/TypeScript、Tauri 和 Python。依赖版本由各包配置和锁文件维护；开发使用 Node 24、npm 11、Python 3.12 或更新版本，Rust 由 rustup 读取 `rust-toolchain.toml`。

## 开始开发

在仓库根目录运行：

```powershell
npm ci --prefix ui
npm run dev --prefix ui
```

桌面调试使用 `npm run tauri --prefix ui -- dev`。先按[环境说明](docs/development/environment.md)准备平台依赖。开发 Python 工具运行 `uv sync --locked`；仅开发界面无需 Python、官方档案或 ECU 编译器。

## 检查改动

```powershell
npm run lint --prefix ui
npm run test --prefix ui
npm run build --prefix ui
cargo test --locked -p autosar-config-core
cargo clippy --locked -p autosar-config-core --all-targets --all-features -- -D warnings
uv run --locked python -B -m unittest discover -s tests/python
uv run --locked ruff check tools tests/python scripts
uv run --locked python -m autosar_tooling quality --scope all --merge-base origin/master
```

按实际改动选择常规本地检查：

```sh
uv run --locked python -m autosar_tooling verify --scope changed --base origin/master
uv run --locked python -m autosar_tooling verify --scope changed --base origin/master --list
```

第二条只列出检查，不运行工具或创建输出。分类与 CI 共用规则，包含提交、暂存、未暂存和未跟踪改动；改名与未知输入选择完整检查。changed 模式用同一 `native-tests` feature 运行 core 测试，同次调用共享新生成的样本。原有手选 scope 保持原行为。[本地反馈指南](docs/development/testing/feedback.md) 列出所选检查，以及各任务还需执行的 C、OS、检测器和桌面专项验收。

共享编译缓存作为可选配置。开发者安装 `sccache` 后，可在 Cargo 或验证命令的环境中试用 `RUSTC_WRAPPER=sccache CARGO_INCREMENTAL=0`，用 `sccache --show-stats` 核对实际命中。[Rust 缓存约束](https://github.com/mozilla/sccache/blob/main/docs/Rust.md) 涉及增量编译、链接产物和工作目录身份，按所用工作树实测。默认命令无需缓存服务；并发构建保留各工作树独立的 Cargo target，uv 沿用正常共享缓存。

执行一次 `uv run --locked pre-commit install --allow-missing-config`，之后每次推送前自动运行上面最后一条 `quality`，未通过时阻止推送；它不替代 CI 的同一检查。`--allow-missing-config` 让尚无该配置的旧分支（共用同一 `.git/hooks` 的工作树也在内）照常推送。

`quality` 按索引及未被忽略的未跟踪路径读取工作区内容，包括未暂存修改。卫生检查先于改动行过滤；`--base` 和 `--merge-base` 只选比较基准，不选择源码快照。已安装的 pre-push 钩子通过 pre-commit 临时收起已跟踪文件的未暂存修改，完成后恢复；未跟踪文件仍参与检查。直接运行时，合法工作区内容可能遮蔽索引违规；暂存修复也可能遮蔽待推送提交中的违规。验证推送前先提交需要交付的修复。

必须原样保留本地修改时，从待推送的准确提交建立干净检出，在其中检查并推送。例如，在主题分支提交预期修改后，从原检出运行下列命令，将目标目录替换为检出之外尚未使用的目录：

```sh
git worktree add --detach ../autsaro-quality-check HEAD
cd ../autsaro-quality-check
uv sync --locked
npm ci --prefix ui
uv run --locked python -m autosar_tooling quality --scope all --merge-base origin/master
git push origin HEAD:refs/heads/<topic-branch>
```

保留正常 pre-push 钩子；关联工作树共用 Git hooks。此检出只含提交字节，既不带本地暂存修复，也不带无关修改，待推送提交中的违规仍会暴露。推送成功后回到原检出，执行 `git worktree remove ../autsaro-quality-check` 清理临时工作树。

IPC 声明从 Rust 命令签名及实际序列化 DTO 生成。修改后运行 `npm run ipc:generate --prefix ui`，提交 `ui/src/ipc/bindings.ts`；`npm run ipc:check --prefix ui` 重新生成并逐字比较，不修改已跟踪文件。命令运行一次锁定的 Cargo 导出并由项目 Prettier 格式化，先执行 `npm ci --prefix ui`。默认构建与 `native-webdriver` 共享同一份命令签名；正常 TypeScript 构建还验证错误命令名、payload 和返回值假设会被拒绝。类型导出须保持 Serde 属性及原生 transport 不变。

默认 Cargo 测试不要求官方资源或受控原生工具。真实进程、官方对照和桌面验收见[测试说明](docs/development/testing/README.md)，进入调查、行为证伪、变异确认和独立审查见[工程验证、调查与独立审查](docs/development/testing/verification-and-review.md)。行为改动须从正常入口实测成功、失败与关键状态变化（不放宽期限、弱化断言、重试、固定延时或扩大排除），并沿用附带 stdout／stderr 的共用子进程执行入口。格式检查按配置工具检查全部改动行（含夹具与 Rust 测试），不整体重排历史代码。运行时 C 已整体符合 `.clang-format`；执行一次 `git config blame.ignoreRevsFile .git-blame-ignore-revs`，`git blame` 即跳过那次全量重排。生成的 C 由 emitter 直接写成同一排版，必需检查核对生成样本。

解析、生成和运行行为的修改应有独立预期及关键拒绝路径。生成代码每个输出只渲染一次，计划不能保证的前提报告为诊断；Clippy 在这些模块拒绝 panic 和文本修补，见测试说明。修改 C 或生成 C 模板时遵守 [C 编码规范](docs/development/c-coding-standard.md)，并按仓库 MISRA 指导执行；公开 C 接口说明输入、输出和错误契约。

执行 `uv run --locked pre-commit install --hook-type commit-msg --allow-missing-config` 安装提交说明钩子。
它只检查当前说明，规则与 `quality` 共用：type 使用下文列出的小写值，可选 scope 写受影响的模块或区域，
`!` 搭配 `BREAKING CHANGE:` 脚注。标题和正文均拒绝 GitHub 的九种关闭关键字加 `#N`、
`owner/repo#N` 或 Issue URL，也检查大写关键字和可选冒号；普通引用使用 `Refs #N`。
合并提交和 `git revert` 生成的说明跳过。`quality --merge-base origin/master` 检查分叉点之后的每条新提交，
已有历史保持原样。CI 按真实 PR head 与 base 检查提交区间；master push 检查新引入的 `before..HEAD`。
首次 push 检查全部可达提交；手动 CI 使用必填的基准输入。

## 资源与提交

修改交付资源后运行 `uv run --locked python -m autosar_tooling assets check`。运行时摘要由构建计算；`assets update` 只更新独立 seal guard 清单。BSW ABI 与第三方身份单独审阅；资产测试核对固定检出换行，见[资源维护](docs/maintainers/assets.md)。

提交前检查整个 diff，包括新增文件与生成内容。提交信息采用 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/v1.0.0/)：`<type>(<scope>): <description>`，type 为 `feat`、`fix`、`docs`、`test`、`refactor`、`perf`、`build`、`ci` 或 `chore`，scope 写受影响的模块或区域（如 `dcm`），破坏性变更加 `!` 并附 `BREAKING CHANGE:` 脚注；描述用英文写实际能力或修复，不用内部任务编号代替改动含义。提交说明引用 Issue 时不用 close、fix、resolve 等关闭关键字加编号，GitHub 会在提交进入 master 时据此关闭 Issue；关闭关系只写在 PR 正文：全部完成用 `Closes #N`，部分交付用 `Refs #N`（合并前核对 `closingIssuesReferences` 并解除中间交付的整项关闭关联）。按可独立验证的阶段及时提交（模块整改通常分为定义与配置校验、运行时与生成器、规范处置与清单）；仓库规则与流程文档（AGENTS、CONTRIBUTING、编码规范）的修改单独提交并在 PR 正文列出。标题说明实际改动；PR 说明问题、改动、验证和未运行范围，并把 Issue 的每条验收标准及移交事项对应到证据位置（测试、样本或文档），未完成的写原因和承接的 Issue；完整证据放在 PR（正文与最终评论），Issue 与相关跨模块 Issue 只写结论、链接及与其相关的部分，同一份证据不在多处复述。

合并前不设人工批准或等待门槛，先自审完整 diff；涉及 AUTOSAR 规范的结论按条目原文复核编号、签名、返回／错误语义、状态转换与处置标记，不凭记忆或现有代码判断；模块整改、交付布局／ABI、并发或独占区等高风险改动另做一轮与 CI 并行的独立审查（详见[工程验证、调查与独立审查](docs/development/testing/verification-and-review.md)）。完整工程推进覆盖分支、实现、验证、提交、PR、审查、必需 CI、合并及目标分支核对。必需检查失败时立即查看处理，不等其余作业结束。单人维护时，高风险或核心改动须经独立审查确认无未解决的 P0–P2，小改动须通过完整自审，满足相应条件后才运行 `gh pr merge --auto --merge`。与 master 冲突时先同步。必需检查通过后自动合并并删除分支；仅在合并后套件是 Issue 出口证据时等待它并回写结果；确认 PR 已合并再删除工作树、勾选总览（未获合并授权时交付止于 PR 最终评论，由合并者勾选总览）。master 每次 push 跑完整 Development 矩阵，按输入选择 Extended 检查。`Post-merge checks result` 汇总失败并开 `area:quality-ci` Issue。开 PR 或合并前查看最近完成的 master 汇总。无关失败已有 Issue 跟踪时照常推进，相关或归属未明的先查清。确认回归后由引入它的 PR 作者修复，影响交付或关键主线行为时维护者及时回滚。涉及 UI 变更的 PR 须在正文附上 Before / After 对比截图（并排表格形式，不将临时截图提交进仓库）。不要提交官方下载、个人配置或临时测试产物。主机测试的结论限定为主机能力。

对使用者或集成者可见的改动在 `CHANGELOG.md` 的 `Unreleased` 下加一条：交付的 C 接口与 ABI、配置接受或拒绝、生成物、工具与界面行为；重构、测试、CI 和文档不记。每项一行，写清效果，末尾附 PR 号（如 `(#166)`），细节放 PR。条目按 `Breaking`、`Added`、`Changed`、`Fixed` 分组，破坏性或契约变化写明集成者要做的修改。发版时把 `Unreleased` 改为带日期的版本标题。CHANGELOG 只维护英文。

做任何流程、工具或设计决策，先查同类成熟项目的通行做法，再选其中高效且可靠的方案；偏离通行做法要写明具体理由。范围内的设计、ABI、交付与第三方身份按当前明确委托和规范决定，重大合同、路线、发布、法律承诺、保护绕过及范围外操作需保留授权（详见[工程验证、调查与独立审查](docs/development/testing/verification-and-review.md)）。

任务与进度用 GitHub Issues 和 Milestones 跟踪（只为已承诺的阶段建 Milestone；2026-10 之前 `planning-archive-2026-10` 规划归档只作追溯；状态查询只读，不新增代理专用编排、报告、矩阵或台账）。一个 Issue 应能由一个 PR 关闭：预计需要多个 PR 的工作开工前拆成 GitHub 子 Issue，每个 PR 写 `Closes <子 Issue>`，`Refs` 只用于父 Issue；范围在创建时写成可数清单；父 Issue 正文顶部放一张状态表，原地更新；评论只记录决定、阻塞和范围变化，发现新工作就新建子 Issue，不悄悄扩大已有 Issue。新建 Issue、开始实现或补充规则前先搜索已有 Issue（含已关闭）、进行中的 PR 和分支，已有覆盖的在原处补充或接续，相关但不同的互相引用并保持单一信息来源。开工时读范围、依赖、进入条件、验收标准、评论、关联 PR 及 Milestone `tracking` 总览规则，对照当前代码不重做已完成部分；关键模块 Issue 等依赖全部合并后开工，不与前置工作并行开预调查。进入条件未满足时先调查，把证据写回 Issue 评论再实现（见[工程验证、调查与独立审查](docs/development/testing/verification-and-review.md)）。

每个 Issue 使用独立分支，开工时用 `gh issue develop <N> --base master --name <分支>` 创建并关联到子 Issue（本地已建好同名分支时同样执行，推送即快进），合并时直接关闭该子 Issue 而无需手动解除整项关闭关联。分支在关联前按实际功能或修复命名，改名或拆分时为新分支重新关联并删除旧远端分支；并行推进的 Issue 使用独立工作树隔离。顺带完成了其他 Issue 的内容时，在该 Issue 留言写明完成了什么及所在 PR 并勾选清单，全部完成的用 `Closes #N` 或核实后附理由关闭。超出本次范围的差距（含只因当前配置收窄才成立的实现捷径，如静态交付文件写死生成器决定的名字）按依据、影响与退出条件新建 `known-gap`／`tech-debt`／`question` Issue，归入承接 Milestone 或留在未排期。改变路线顺序、产品契约或支持边界时先写 ADR 并更新 [docs/roadmap/](docs/roadmap/README.md) 与 [docs/architecture/](docs/architecture/README.md)，被取代的 ADR 只改状态。

真实 GUI 验收使用隔离环境，不占用开发者正在使用的桌面。原生 GUI／IPC 全量场景在 master 运行，Extended 仅在手动触发时运行这些场景。选中 C 分析的 PR 继续产出 Linux／Windows 八份回执及用于[重绑源码验收记录](docs/development/testing/source-acceptance.md)的输入。

每个开着的 Issue 至少有一个性质标签和一个模块标签；跨模块的 `tracking` 总览只需性质标签。性质标签为 `bug`、`known-gap`（能力、标准或验证差距）、`tech-debt`、`enhancement`、`question`、`story` 或 `tracking`（阶段总览）。模块标签可以有多个：

- `area:os`：OS 运行时、OS 配置生成与目标端口
- `area:bsw`：BSW 模块的运行时与配置
- `area:rte`：RTE／SchM 生成与组件契约
- `area:generator`：配置模型、ARXML 读写、定义目录与 C 生成主线
- `area:ui`：工作台界面、交互与文案
- `area:desktop`：Tauri 桌面后端、安装包与桌面场景测试
- `area:quality-ci`：CI、`quality`、C 静态检查与测试设施
- `area:delivery`：交付包、资产清单与离线 ECU 工具

等待实机或其他 Issue 的加 `blocked`，并在正文写明等待对象。进度由 Milestone 与关联的分支或 PR 表示，不另设状态标签；PR 的模块标签由 `Pull request labels` 工作流按改动路径自动添加（映射见 `.github/labeler.yml`）；并行推进的工作尽量不落在同一 `area`。

## 界面文案与语言

前端文案位于 `ui/src/i18n/` 的分域资源；后端文案以 `core/src/messages.json` 为唯一来源，由 Cargo 构建生成 Rust 静态模板，前端直接导入同一资源。新增产品消息使用稳定的语义键，并同时维护中英文完整句子和相同的插值参数；不要通过原句匹配或 DOM 替换翻译。

控制器和 IPC 保存消息键及参数，在显示时翻译，避免语言切换后旧提示残留。AUTOSAR 标识符、用户数据及外部工具证据保持原文。语言偏好不得参与工程指纹、生成内容或结果失效判断。修改文案后走正常 npm/Cargo 检查，并实际检查中英文的成功、失败及窄窗场景。

Windows MSI 分别构建 `zh-CN` 与 `en-US` 安装界面。英文 WiX 资源 `src-tauri/wix/locales/en-US.wxl` 使用代码页 936，容纳既有中文产品身份；不能恢复默认代码页 1252，否则英文 MSI 会因品牌与安装路径字符无法编码而链接失败。安装包语言与应用保存的语言偏好独立。

根目录面向读者的文档以英文为默认入口，中文版使用 `.zh-CN.md` 后缀。修改双语文档时同步两版的功能、命令、限制和链接；`CHANGELOG.md` 只维护英文；内部规格和子目录技术文档保持各自原有语言。

## 文档组织

一篇文档只讲一个主题。单篇超过约 20 KB（中文约 7000 字），或包含多个可独立阅读的主题时，拆成同名目录，目录下的 `README.md` 作为索引，每个子文档一行说明用途；原位置保留指向索引的链接。按版本追加的 CHANGELOG、单项决定 ADR 与只作追溯的归档不受此限；`quality` 对其余 Markdown 按 20 KiB（换行按 LF 计）检查。新增内容先放进已有的合适文档或目录，不另起平行文件。

README 向新读者介绍能力、使用／开发入口、限制及真实截图，不放进度、代理叙述、设计解释或修复流水；证据归 PR，阶段结论归 Issue/Milestone，路线变化归 `docs/roadmap/`。用法或支持变化时同步指南，核查冗余、层级和双语一致性。开发文档面向常规贡献者，特定环境或协作要求注明条件，不作默认门槛。从用户背景材料提炼通用需求；未经明确要求，不把个人经历、组织或项目来源写入文档、文件名、提交或 PR。

流程约定调整或调试／验收暴露重复性、高代价错误后，主动把已确认、可复用且尚未覆盖的规则写入仓库，不留在会话记忆：[AGENTS.md](AGENTS.md) 保持 8 KB 以内，仅放跨任务目录与核心原则；流程与专题细节写入本指南或专题文档（`<= 20 KiB`），新增或改名专题文档时同步“按任务先读”表。删除或改名功能、链路、工具或文件时清理或改写旧条目，新增教训先查已有规则合并或替换，不为方便执行而放宽验收、数据保护或授权边界。

## 许可与安全报告

原创贡献按 [Apache-2.0](LICENSE) 提供，第三方内容保留原许可；加入依赖或代码前确认有权分发。具体分发要求见[许可说明](docs/maintainers/licensing.md)。安全问题按 [SECURITY.md](SECURITY.zh-CN.md) 报告，普通问题可提交包含复现步骤和预期结果的 Issue。
