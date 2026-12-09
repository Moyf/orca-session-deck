# Session Deck for Orca

[English](README.md) · [Orca 插件目录](https://orca.dev/plugins/moyf/orca-session-deck) · [Session Deck Plus](https://github.com/Moyf/orca-session-deck-plus)

[![许可证：MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Orca 1.4.300+](https://img.shields.io/badge/Orca-1.4.300%2B-4169e1)](https://orca.dev/plugins/moyf/orca-session-deck) [![GitHub Release](https://img.shields.io/github/v/release/Moyf/orca-session-deck)](https://github.com/Moyf/orca-session-deck/releases)

在 Orca 右侧边栏查看会话状态灯，并在状态栏查看数量。需要 Windows 桌面版 Orca 1.4.300 或更高版本；插件从源码加载。

![展示模拟 Bot 目录和会话状态灯的 Session Deck 封面](assets/cover.png)

![使用模拟数据展示的 Bot 目录和会话状态灯](assets/banner.png)

![展示 Bot 首字母和模拟会话状态灯的紧凑面板](assets/sessions.png)

## 安装与使用

从 [Orca 插件目录页面](https://orca.dev/plugins/moyf/orca-session-deck) 安装，或在终端执行：

```powershell
orca plugin install Moyf/orca-session-deck --json
```

按 Orca 提示批准权限并启用插件，点击状态栏条目打开右侧边栏并选择 **Session Deck**。也可执行 `orca plugin open moyf.session-deck --panel session-deck --json`。

- 黄色表示工作中，橙色表示等待，绿色表示完成，红色表示失败；状态栏显示工作中、等待和错误的数量，可在插件设置中关闭。
- 面板运行期间观察到工作中或等待中的会话完成时，会显示绿色「待我查看」提醒。这是插件自己的内存提醒，不是 Orca 的未读状态；重启不会补记已经完成的会话。
- 点击终端灯时，Orca 确认后聚焦对应终端。点击聊天灯只请求打开其工作区，仍需在 Orca 中选择聊天；打开工作区不会清除提醒，也不会标记已读。
- 可按名称搜索，按状态和时间筛选，切换布局及排序。可验证的本地聊天时间戳可用于时间排序；未知值排在最后。**Details** 显示覆盖范围与警告。
- 新设置默认使用 CLI 工作中聊天模式；已有的明确来源选择保持不变，设置中可切换回 Host。CLI 模式显示 `agent list` 报告的本机聊天标题，并保留 Host 终端灯和 Bot 目录。`worktree ps` 唯一匹配的任务标题仅作为悬浮信息补充。CLI 的最近报告状态不能证明标签已打开或可见；等待和完成的 Host 聊天可切回 Host 模式查看。CLI 聊天清单不可用或截断时回退 Host 并提示。
- **Bot sessions** 用中性圆形首字母展示本机 Bot；点击徽记或名称可请求打开唯一核验且未关闭的 Home 聊天，Home 不可用或有歧义时提示失败。这些是目录条目，不代表实时状态；请求成功不声称标签已实际选中，也不声称它们创建了某个工作会话。
- Host API 未提供完整的已保存 Bot/聊天清单、当前聊天标签、逐轮未读状态或已验证的 Bot 与工作会话连线。目录版不会猜测这些信息。

## 选择版本

[Session Deck Plus](https://github.com/Moyf/orca-session-deck-plus) 是独立维护的手动安装版，面向希望显示经本机身份匹配的自定义标题，以及在身份可验证时请求聚焦 Bot 聊天的用户。CLI 接受请求不代表已读回实际选中标签，因此提醒保留，直到手动确认。普通聊天仍只打开工作区。

两版插件 ID、版本和 Release 相互独立。检查 Plus 的[源码和安装说明](https://github.com/Moyf/orca-session-deck-plus)后，可安装其 v0.1.0 预发行版：

```powershell
orca plugin install Moyf/orca-session-deck-plus@v0.1.0
```

两版可独立安装；一般只需启用一个以避免重复的侧栏和状态栏。Plus 不提交到插件目录。

## 权限与隐私

插件使用 `trusted-worker`、`workspace:read`、`agent:read`、`workspace:write` 和 `settings:own`。会话清单、状态和导航使用 Orca 公开 Host API；仅在用户点击后打开工作区或聚焦终端。不查找私有运行时凭据，不连接私有传输，不发送聊天输入，不修改 Orca 已读标记。显示偏好保存在面板本地存储中，没有遥测。

可信工作进程以本机用户的系统权限运行；声明的能力范围本身不是文件系统沙箱。下述本机 CLI 和只读时间戳访问是 Host API 权限之外的访问。

**本机 Bot 目录：**工作进程通过固定参数、不经 shell 调用本机 `agent list` 和 `bot list`；明确点击后只读取目标 Bot 的聊天，核验唯一未关闭 Home，再请求 `bot chats open`。CLI 只从运行中的 Windows Orca 安装位置确定，并使用 Orca 提供的配置目录；无法确定时不显示目录。命令设有超时和数量上限，重复刷新合并，失败后退避。Orca 的聊天响应包含最近问答正文，插件仅在执行边界解析，不记录或保存正文。目录不提供实时状态、已确认的精确导航、头像或已验证的工作会话连线。

CLI 工作中聊天模式还会以固定参数、不经 shell 调用本机 `worktree ps` 和 `worktree list`。前者的响应可能包含提示词和回复正文；工作进程只在执行边界解析，保留唯一匹配本机身份和任务标题所需的字段，不记录或保存正文。后者将原始工作区 ID 映射到 Host 公开身份，清单不可用、不完整或身份有歧义时不猜测；可选任务标题短暂缓存，读取慢或清单不完整时本次省略，后续刷新可使用已完成的结果。没有匹配的工作中 CLI 聊天但有 Host 聊天行时，保留 Host 灯并说明原因。

**只读时间戳例外：**为支持按最后消息或创建时间排序，插件以只读方式打开 Orca 提供的配置目录内的 `agent-session-domain.db`，仅查询 Host API 已列出的本地聊天的时间戳，不导出消息正文或查询远程聊天。配置、数据库、结构或身份无法验证时，时间戳保持不可用。详见[目录审核者的例外说明](https://github.com/Moyf/orca-session-deck/issues/1#issuecomment-7521137022)。

## 开发与两版维护

目录仓库的 `shared-core.json` 是共享 UI、模型、协议和导航规则的白名单，Plus 固定完整 Git 提交并同步源码；不要手动修改 Plus 的同步副本。各版维护独立适配器、清单、安装说明和 Release。Plus 的专属代码位于 `src/plus/`，不加 `orca-plugin` topic，不投递目录。更新共享源码后，在 Plus 仓库按其 README 中的命令同步、重建面板并验证锁文件。

目录版的开发和验证命令见 [英文 README](README.md#development)。许可证为 [MIT](LICENSE)。

本机聊天灯继续使用 Host 清单和事件，以保留失败结果与逐轮提醒。仅当工作区和完整聊天身份唯一精确匹配时才补入 CLI 标题，否则保留 Host 标题；CLI 已知 agent 清单不能证明聊天当前打开或可见。普通聊天只请求打开工作区，不保证选中具体标签。面板重开时先显示常驻 worker 的最近完整快照并静默刷新；权威空结果会清空旧灯，失败或不完整空结果保留并提示，跳转仍重新核验。worker 重启后内存快照清空。
