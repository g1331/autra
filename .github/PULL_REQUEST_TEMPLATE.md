> 本项目不接受未经邀请的外部 Pull Request，此类 PR 将直接关闭，不进行代码审查。欢迎通过 Issue 报告缺陷或提出需求；安全漏洞请按[安全报告指南](https://github.com/g1331/autra/security/policy)提交。以下模板供维护者和受邀协作者使用。
>
> Unsolicited external pull requests are not accepted and will be closed without code review. Bug reports and feature requests are welcome through Issues; report security vulnerabilities as described in the [security policy](https://github.com/g1331/autra/security/policy). This template is for maintainers and invited collaborators.

## 变更摘要

说明触发问题、改动后的行为和影响范围。

<!-- 另起一段填写关联 Issue。完成整项用 Closes #N，分阶段交付用 Refs #N。将 N 换成 Issue 编号。 -->

## 界面前后对比

涉及 UI 布局、交互或视觉改动时必填（非 UI 改动可删除本节）。请使用外部托管图片链接（例如 GitHub Gist 原始链接 `https://gist.githubusercontent.com/.../raw/...`）内嵌深浅双主题对比图，切勿将评审截图二进制文件提交进仓库。

| 主题 | Before | After |
| --- | --- | --- |
| 深色 | <!-- 深色主题改动前截图 --> | <!-- 深色主题改动后截图 --> |
| 浅色 | <!-- 浅色主题改动前截图 --> | <!-- 浅色主题改动后截图 --> |

<!-- 若改动触及 `.tsx` 但确属无视觉变化的纯逻辑重构，可删除上表并取消注释下一行填写具体原因： -->
<!-- UI-Screenshot: exempt (<具体原因>) -->

## 验证记录

列出运行的命令、结果和未运行范围。基础检查、原生运行、GUI / 安装包验收分别说明；如涉及 ARXML / 生成代码或交付资产范围变化，一并说明输入与输出影响。
