# dsh-vfxsmith

[VfxSmith](https://vfxsmith.com) 的像素特效 MCP 服务器，接入 DSH 后每个会话都能用 `mcp__vfxsmith__<tool>` 调用。

## 为什么需要这个插件

VfxSmith 用 Streamable HTTP + OAuth 2.0（动态注册、PKCE、浏览器授权、refresh），而 DSH 自带的 MCP 桥只做传输、不实现交互式 OAuth。插件自带 `bridge/proxy.mjs` 补上这段：stdio 进、HTTP 出，只用 Node 内置模块，没有第三方运行时依赖，也不引用宿主上的任何脚本或检出目录。

## 结构

```
dsh-vfxsmith/
├─ bridge/proxy.mjs      stdio ↔ Streamable HTTP 代理 + OAuth（Node 内置模块，零依赖）
├─ cordis.patch.yml      insert @deepseek-ai/dsh-mcp-client，走 bridge/proxy.mjs
├─ locale/{en,zh}.json   插件列表里的标题与描述
├─ docs/DETAIL.md        插件详情页
└─ icon.svg              原创像素图标
```

`cordis.patch.yml` 里的路径由 `DSH_PROFILE_DIR` 拼接，指向 profile 里 `node_modules/dsh-vfxsmith`（pnpm 建的目录联接），所以换机器、换用户名都不用改。

## 首次授权

授权文件写在 `%USERPROFILE%\.vfxsmith-mcp\auth.json`，不进仓库、不进 profile。

- 如果机器上已有 mcp-remote 的授权缓存（`%USERPROFILE%\.mcp-auth`），首次启动会自动继承并刷新，无需再点一次。
- 需要重新授权（过期、换账号、加生成权限）时，在 DSH 外跑一次：

```powershell
node "$env:DSH_PROFILE_DIR\node_modules\dsh-vfxsmith\bridge\proxy.mjs" --authorize
```

浏览器里选 scope、额度上限、1–30 天有效期。`assets:read offline_access` 够检索、预览、免费下载与导出；生成与资产编辑需要写权限和大于零的额度。

## 成本

库检索、预览、免费库下载、PNG/Godot 导出不花钱。`generate_asset` 按用量计费：0.05 USD/credit，单次通常 4–8 credits，起 4、最多预留 16，按模型实际成本 ×2 计费。调用前先 `account_usage`，并传明确的 `maxCredits`。

## 配置

要改端点、超时或让授权失败直接阻断激活，在 profile 自己的 `cordis.patch.yml` 里覆盖 `vfxsmith-mcp` 行即可（`toolCallTimeoutMs` 默认 120 s，因为一次生成轮询可能超过 60 s 默认值）。

## 限制

- DSH 的 MCP 客户端没有 needs-auth 状态，授权过期表现为普通连接失败，需要手动跑一次 `--authorize`。
- 下载链接是签名的、会过期，导出要立刻落盘。
- 服务器不能写本地文件，安装导出物由智能体用自己的文件工具完成。
- 本插件只管连接；本地免费出图/改色/精修走另一套 `pixelfx` skill（纯代码渲染，不需要本插件）。

## 许可证

MIT。
