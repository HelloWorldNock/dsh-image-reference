# Changelog

## 1.9.6

- 适配 DSH 0.4.0-rc.1：`engines.dsh` 改为 `^0.4.0-rc.1`。按已安装 0.4.0-rc.1 的源码、构建产物与运行态检查逐项复核本插件用到的客户端契约（模块加载、`conversation.user.text.node` / `settings.section` 槽位、`userText` 规则、`inputTriggers` 源、`conversation.input` / `createDrafts`、`uiSession`、DOM 属性与 CSS Modules 类名），未发现需要改代码的破坏；本次只更新兼容声明、版本与文档。
- 实机验证（2026-12-27，本机运行中的 DSH Desktop 0.4.0-rc.1）：热重载后 `plugin_manager` 返回 `application:"applied"`、`warnings:[]`，`include:dsh-image-reference` 为 `enabled:true, fiberPhase:"active"`；`cordis_inspect` 记录到 `conversation.user.text.node` 的 `image`（priority 100）与 `settings.section` 的 `dsh-image-reference`（order 60）两个客户端槽位占用均为 `active:true`。未做真实浏览器 UI 交互与真实 React 渲染验证。

## 1.9.5

- 适配 DSH 0.3.0-rc.5：`engines.dsh` 改为 `^0.3.0-rc.5`；按已安装 rc.5 源码复核客户端契约（模块加载、槽位、`userText` 规则、`ReferenceCodec`、input shell、`uiSession`、DOM 属性与 CSS 类名）。
- 修复恢复 `【图片N】` 标记时的图片上传退化：rc.5 的 `conversation.createDrafts(sessionId, files, uploadImages)` 第三参必填，插件此前只传两参，普通会话的图片会退化为内联 base64、跳过 Host 上传。现在按官方输入路径同样读取 `sessions.binding(id).session.getSnapshot().subagent === null` 传入，subagent continuation 仍走内联。
- 新增 `test.mjs`（`node test.mjs` / `npm test`）：以假浏览器/Cordis 服务加载真实 `client.js`，覆盖模块与槽位注册、提示标记规则匹配、序列化往返、粘贴标记恢复（含上传标志）与卸载清理。

## 1.9.4

- 适配 DSH 0.3.0-rc.1：`engines.dsh` 改为 `^0.3.0-rc.1`。
- 修复「取当前 Session id」的兜底：`UiSession` 不再公开 `current`，改为读 `uiSession.adapter.current`，并从 `StandardSourceBinding` 的 `props.sessionId`（回退 `key`）取 id；原写法在 0.3.0-rc.1 下恒为 undefined，导致输入框没有 `data-conversation-session` 时找不到 composer。

## 1.9.3

- 截图工具的图片带真实文件名时也能折叠：同一次粘贴里所有图片文件**同名**（如 ScreenShot_2026-11-29_223608_231.png 按 png/bmp/tiff 各来一份）即视为同一张图，按格式优先级保留一张，其余草稿附件释放。1.9.2 只处理了占位名（image.png）的情况，因此带名字的截图仍会出多张。
- 文件去重键不再包含 lastModified：同一张位图由浏览器分多次构造时该字段会变，导致同名同大小同类型的项没被折叠。

## 1.9.2

- 修复微信截图、Windows 截图工具「一次粘贴出多张」：这两类工具会把同一张位图按多种格式（png / bmp / tiff 等）同时放进剪贴板，浏览器把每种格式都当一个文件项交过来。现在只要同一次粘贴里的图片文件都是占位名（image.png、image.bmp 之类），就按格式优先级（png > jpeg > webp > gif > bmp > tiff）只保留一张，并把宿主为其余格式建立的草稿附件一并释放。真实文件名的多文件粘贴不受影响。

## 1.9.1

- 修复「一次粘贴插入多张」：换新代码热更新时，旧实例的粘贴监听可能残留，同一个粘贴事件被多个监听各插一次芯片。现在加载时先注销上一实例，并给事件打标记，保证一个粘贴/拖入事件只被处理一次。
- 同一次粘贴里重复的图片文件（同一 name/size/type/lastModified，某些应用会把同一张位图发布成多种格式）会先去重，只插一个芯片。

## 1.9.0

- 选中可见：芯片宿主是 contenteditable=false，浏览器不会为它绘制选区高亮，导致选中整句时芯片看起来没被选中。插件监听 selectionchange（40ms 合并），给被选区覆盖的芯片加 data-dsh-image-selected，用描边画出选中范围；选区收起即移除。

## 1.8.0

- 粘贴带标记的文本时，【图片N】 会重新变成芯片，而不是留在输入框里当方括号文本。
- 图片一起还原：剪贴板里带图片数据（复制消息时同时带上了图）就优先用剪贴板里的；否则按标记文本精确匹配本页面粘贴过的图片，用原文件重新建立草稿附件并绑定到芯片上。
- 该路径接管粘贴（阻止默认插入与事件冒泡），按「文本 → 芯片 → 文本」逐段写入，不依赖对坐标换算；插入失败时保留原文本不丢内容。

## 1.7.0

- 复制粘贴保留标记：已发送消息里渲染成芯片的 【图片N】，选中复制时按标记文本进入剪贴板（而不是只剩「图片1」这类标签）；输入框里的芯片本来就以 【图片N】 复制。输入框内的复制仍交给 Lexical 处理，插件不介入。

## 1.6.1

- 修复删掉芯片后图片仍留在草稿里：对账原来用「防抖」跟随 DOM 变更，而新版宿主的附件栏在上传进度时持续改动 DOM，导致对账被无限推迟。改为节流（最短 240ms 一次）、订阅草稿 store、并在粘贴后立刻跑一次 pass。
- 删图判定简化为「芯片确实出现过就算删除」：出现过的方式包括出现在草稿快照里，或页面上挂载了带该附件 id 的芯片。
- 恢复草稿（刷新后）也能被接管：点击或悬停到芯片时补挂观察与订阅。

## 1.6.0

- 打包元数据修正：`description` 不再声称芯片自带缩略图（1.3 起改为悬停预览）。

## 1.5.0

- 支持**拖入**：从文件管理器拖进窗口的图片也会插入芯片；落点不在输入框内时按「焦点 → 上次点击过的输入框 → 页面唯一输入框」回退，非图片文件不处理。
- 适配 DSH 0.2.2 的客户端契约：`InputTriggerSource.onPick` 变为必填；附件 id 改从草稿快照 `snapshot.attachmentIds` 读取；`InputActions.removeAttachment` 返回 void，改为通过快照确认移除结果；`package.json` 声明 `engines.dsh`。

## 1.4.0

- 设置面板新增「图片内联引用」分区，提供**隐藏官方附件缩略图横条**的开关，偏好存 `localStorage`，开关即时生效。
- `config.hideAttachmentRail` 退化为默认值。

## 1.3.1

- 修复悬停预览与「删芯片撤图」失效：读取草稿芯片的字段从并不存在的 `snapshot.references` 改为 `snapshot.occurrences`。
- 悬停解析增加回退（属性缺失时按附件 id、再按芯片位置）。
- 撤回前若宿主在提交阶段拒绝移除，保留记录待下一轮重试，避免图片漏发。

## 1.3.0

- 去掉芯片内联缩略图，改为**悬停大图预览**（带 `宽×高`）。
- **删芯片即撤回对应图片**：按草稿快照对账，只撤回本插件插过芯片的附件，其余不受影响。
- 剩余芯片按实际发出的图片顺序重新编号。

## 1.2.0

- 收起官方附件缩略图横条（纯 CSS，按类名稳定后缀匹配）。
- 芯片显示附件缩略图（1.3 起被悬停预览取代）。

## 1.1.0

- 芯片序列化为位置标记 `【图片N】` / `【图片N：文件名】`，让模型能把文本与图片块对上。
- 已发送消息里的标记重新渲染成芯片。

## 1.0.0

- 粘贴图片时在光标处插入内联引用芯片，图片仍走官方附件通道。
