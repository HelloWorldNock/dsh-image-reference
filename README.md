# 图片内联引用 · Image Reference Chips

一个 DeepSeek Harness（DSH）客户端插件：粘贴到输入框的图片不再只是一条缩略图，而是变成**留在文字里的内联引用芯片**，发送时在文本中写入 `【图片N】` 标记，让模型能对上「你说的是哪张图」。

![悬停预览](docs/hover-preview.png)

> **English.** A client plugin for DeepSeek Harness. Pictures pasted or dropped into the composer stay in the draft text as inline reference chips and serialize to `【图片N】` markers on send, so the model can tell which picture a sentence points at — the shipped `{type:"image"}` blocks carry no filename. Deleting a chip withdraws its attachment, hovering a chip opens a large preview, and the shipped picture strip can be switched off under *Settings → Image references*. Install with `plugin_manager action=install_bundle target="<absolute path to this repo>"`, then reload the page. MIT licensed.


## 解决的问题

DSH 官方把粘贴的图片放进草稿附件，发送时按 `{type:"image"}` 内容块提交——**这些图片块不带文件名**，模型只能看到 N 个无名的 `image.png` 加一段纯文本，于是「这个文件」「第一张」这类指代无法落地。

本插件把图片同时登记进文本流：芯片保留在草稿里、在光标处，发送时序列化成 `【图片1】`、`【图片2：重量.xlsx】` 这样的位置标记。图片块仍由官方通道送达，标记让两者可以对齐。

## 功能

- **粘贴即内联**：粘贴图片时在光标处插入芯片（文件名来自剪贴板，剪贴板位图显示为「图片N」）。
- **拖入同样内联**：从文件管理器把图片拖进窗口（拖到输入框或页面任意位置）也会插入芯片，非图片文件不拦。
- **发送带标记**：`codec` 把芯片序列化为 `【图片N】`；有真实文件名时写 `【图片N：文件名】`。删掉中间某张后，剩余芯片会自动重新编号，始终和实际发出的图片顺序一致。
- **删芯片即撤图**：在输入框里删掉芯片，对应草稿附件会一起移除，不会误发。
- **悬停大图**：鼠标停在芯片上约 240ms 弹出尺寸明确的预览（最长边 344px，带 `宽×高`），不占正文空间。
- **收起官方缩略图横条**：默认把输入框下方的官方图片缩略图横条隐藏；可在 **设置 → 图片内联引用** 里用开关实时切换（偏好存在浏览器 `localStorage`）。
- **对话回渲染**：已发送消息里的 `【图片N】` 会重新渲染成芯片样式，而不是裸文本。
- **复制粘贴保留标记**：芯片在输入框里复制出去就是 `【图片1】` 文本；在已发送的消息里选中复制，也会把渲染成芯片的部分还原成 `【图片1】` 而不是只剩「图片1」这种标签文字，粘回输入框或别的编辑器都不丢标记。
- **粘回输入框变回芯片**：粘贴带 `【图片N】` 的文本时，标记会重新变成芯片；图片也会一起回来——剪贴板里带了图片数据就用剪贴板里的，否则用本页面当初粘贴同一个标记时用过的图片（同一会话内的复制粘贴可完整还原）。
- **选中可见**：芯片是 `contenteditable="false"` 的宿主元素，浏览器不会给它画选区高亮；插件按当前选区给被覆盖的芯片加一圈描边，选中整句时能看出芯片也在选区内。

![设置分区](docs/settings.png)

## 安装

插件是一个 DSH bundle（`dsh.bundle.patch` 指向包内的 `cordis.patch.yml`），用插件管理器安装：

```
plugin_manager action=install_bundle target="<本仓库目录的绝对路径>"
```

安装后 **刷新页面**（必要时 Ctrl+F5）生效。用 `link:` 方式安装时，改代码只要刷新页面即可；复制安装则需要重启才能加载新代码。

包名保持 `@local/dsh-image-reference`（DSH 的本地 bundle 惯例）。要改成自己的作用域，需同时修改 `package.json` 的 `name` 与 `cordis.patch.yml` 里的 `name`。

## 配置

设置面板：**Settings → 图片内联引用 → 隐藏官方附件缩略图横条**。

- 偏好键：`localStorage["dsh-image-reference.hideAttachmentRail"]`，值为 `"1"` / `"0"`；未设置时用 composition 配置的默认值。
- 想在 composition 里直接定默认值：

```yaml
- id: dsh-image-reference
  name: '@local/dsh-image-reference'
  config:
    hideAttachmentRail: false # true（默认）隐藏官方缩略图横条
```

## 工作原理

| 环节 | 做法 | 依赖的宿主契约 |
| --- | --- | --- |
| 粘贴 | `document` 捕获阶段监听 `paste`，**不** `preventDefault`，让官方 intake 照常收图；下一轮任务再插芯片 | `[data-composer-card]`、`[data-conversation-session]` |
| 拖入 | 捕获阶段监听 `drop`；官方 intake 是 document 级监听且会 `preventDefault`，所以同样只观察不拦截 | 同上；落点不在输入框内时用最近交互过的输入框 |
| 插入芯片 | `conversation.input.shell(sessionId).insertReference(ref, span)` | `SessionInputShell.insertReference` |
| 序列化 | 注册 `inputTriggers` source，`codec.serialize` 返回 `【图片N】` | `sinkSerialized` 逐个 occurrence 调 `serializeReference` |
| 回渲染 | `uiConversation.userText.register(rule)` + `conversation.user.text.node` 槽 | 文本 token 规则契约 |
| 粘回输入框 | 按标记拆段写回文本/芯片；图片优先取剪贴板文件，否则用本页记住的同标记图片重建草稿 | `conversation.createDrafts(sessionId, files, uploadImages)`、`conversation.resolveDraftAttachments`、`shell.actions.addAttachments` |
| 对账 | `shell.snapshot.occurrences` 为权威来源 + `MutationObserver` | `compose()` 的 `occurrences` 字段 |
| 悬停 | 自建 `position:fixed` 预览层，读草稿附件的 `previewUrl` | `conversation.resolveDraftAttachments` |
| 横条 | 注入 CSS，按类名稳定后缀 `[class*="_imageItem"]` 匹配 | attachment 包的 rail DOM |

## 已知限制

- 标记是**文本协议**：模型靠 `【图片N】` 与图片块顺序对齐，插件无法把文件名塞进图片块本身。
- 图片块的顺序由官方按草稿附件顺序提交，所以删图后重编号是为了让「发出的图片」与标记始终一致。
- 横条收起后，移除图片只能通过删芯片完成（删芯片会撤回附件）。
- 偏好是浏览器本地存储，不做跨设备同步。
- 依赖的宿主细节按已安装的 DSH `0.4.0-rc.1` 源码核对（相关 `@deepseek-ai/*` 包与运行时 `getVersion` 均为 `0.4.0-rc.1`）：`[data-composer-card]`、`[data-conversation-session]`、`[data-composer-chip="<source>"]` 仍由官方输入框/芯片节点写出；attachment 横条的 CSS Modules 类名映射仍为 `<hash>_imageItem` / `<hash>_item` / `<hash>_rail`（如 `yTDIAG_imageItem`、`Onur9G_item`、`Onur9G_rail`），`[class*="_imageItem"]` 这类后缀匹配仍然命中；`conversation.createDrafts` 的第三参 `uploadImages` 在 0.4.0-rc.1 仍为必填，普通会话传 `true`、subagent continuation 传 `false`；`conversation.user.text.node`（key `image` 未被占用）与 `settings.section` 槽位仍在，`uiSession.adapter.current` 仍提供 `props.sessionId` / `key`。宿主升级后若改名或改签名，需要同步调整（`client.js` 顶部的常量与调用点已集中声明）。
- 已知契约收窄：0.4.0-rc.1 的 `conversation.input` 公共类型面改为 `SessionInputResolver`（`for(actx)` / `requestDraftInitialization`），`shell(id)` 不在该类型面中；但运行时 `conversation.input` 仍是 `InputHub` 实例，`shell(id)` 仍存在且行为不变（源码 `input/hub.ts` 与构建产物 `lib/client.js` 均已核对），所以本版未改调用点。若后续版本移除 `InputHub.shell(id)`，需改用 `conversation.input.for(binding.ctx)`。
- 验证范围：已做 0.4.0-rc.1 源码逐项核对，并在假浏览器/模块 harness 中加载真实 `client.js` 跑回归（见「测试」）。2026-12-27 在本机运行中的 DSH Desktop 0.4.0-rc.1 上完成实机热重载验证：`plugin_manager set_bundle {target:"@local/dsh-image-reference", enabled:true}` 返回 `application:"applied"`、`warnings:[]`；`plugin_manager list_plugins`（total 265）显示 `include:dsh-image-reference`（moduleName `@local/dsh-image-reference`）`enabled:true`、`fiberPhase:"active"`；`cordis_inspect` Host `Config.listConfigs {name:"@local/dsh-image-reference"}` 返回条目 `{id:"include:dsh-image-reference", patchId:"dsh-image-reference", name:"@local/dsh-image-reference", status:"absent"}`（Host 半边只有空 `apply`，属预期）；Client `Slots.listSubTree` 中 `conversation.user.text.node` 的占用含 `{registrant:"Av", key:"image", priority:100, active:true}`，`settings.section` 的占用含 `{registrant:"Av", id:"dsh-image-reference", order:60, priority:0, active:true}`。**仍未验证**：真实浏览器 UI 交互（粘贴/拖入/悬停预览/设置开关/发送）与真实 React 渲染；本机 Computer Use 授权不可用，无法驱动真实窗口，这些路径的运行时行为以源码核对与无 DOM 测试为准。`conversation.input.shell` 在后续版本的稳定性见上一条风险。

## 测试

```
node --check client.js
node --check index.js
node test.mjs
```

`test.mjs` 用假的 `window.__ModuleLoader__`、Cordis 服务与最小 DOM 加载真实 `client.js`，覆盖模块 factory/导出、`image-reference` source 与标记 codec、user-text 规则匹配、两个槽位与样式注册、粘贴标记往返（含 0.4.0-rc.1 仍必填的 `uploadImages` 参数）以及卸载清理；不启动 React DOM，也不驱动真实浏览器。`npm test` 等价于 `node test.mjs`。

## License

MIT
