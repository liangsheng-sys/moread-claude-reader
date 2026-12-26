# 第三方代码

| 目录 | 来源 | 版本 | 许可 |
| --- | --- | --- | --- |
| `foliate-js/` | https://github.com/johnfactotum/foliate-js | `78914aef4466eb960965702401634c2cb348e9b1`（2026-05-01） | MIT，见 `foliate-js/LICENSE` |
| `uqr/`（二维码） | https://github.com/unjs/uqr（npm `uqr` 的 `dist/index.mjs`） | `0.1.3` | MIT，见 `uqr/LICENSE` |
| `../web/icons.js`（图标路径内联在里面） | https://github.com/lucide-icons/lucide（npm `lucide-static`） | `1.73.0` | ISC，见该文件头注释 |

foliate-js 没有发布版本，按其 README 建议以源码形式随项目分发。升级时整体替换该目录并更新上表的 commit。

npm 依赖（pdf.js、MCP SDK、transformers.js、marked 等）的许可见各自 `node_modules/<包名>/LICENSE`。
