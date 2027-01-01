&lt;div align=&quot;center&quot;&gt;

&lt;img src=&quot;icon.svg&quot; alt=&quot;JP Live Translate Logo&quot; width=&quot;88&quot; height=&quot;88&quot; /&gt;

# 日语同传 · JP Live Translate

**Windows x64 独立桌面日语实时同传工具**  
系统声卡回环 / 指定设备采集 · 原生双语悬浮字幕 · 网易云歌回识曲跟词 · VTuber 场景与个性化称呼

[Release](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Firoerin%2Fjp-live-translate%2Freleases%2Flatest)
[Platform](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Firoerin%2Fjp-live-translate%2Freleases%2Flatest)
[Runtime](https://www.google.com/search?q=https%3A%2F%2Fdotnet.microsoft.com%2F)
[](https://b23.tv/pvG1C66)

[⬇️ 下载最新桌面版 (v1.0.1)](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Firoerin%2Fjp-live-translate%2Freleases%2Flatest) · [**🎬 1.0 正式版发布视频（B站）**](https://b23.tv/pvG1C66) · [⚡ 72 秒快速介绍](https://www.google.com/search?q=https%3A%2F%2Fb23.tv%2F1mIb5EF) · [📖 使用说明](https://www.google.com/search?q=desktop%2F%E4%BD%BF%E7%94%A8%E8%AF%B4%E6%98%8E.txt)

&lt;/div&gt;

> **v1.0.1 正式版**：完全独立运行，不依赖 DeepSeek Harness 或浏览器插件，默认在本机处理音频和文字。日语识别固定为 Windows 优先 + SenseVoice 本机复核，支持最近 2–6 句上下文分析、原生双语悬浮字幕、全局热键与系统托盘、本场字幕导出（`.txt` / `.srt`）、国内下载镜像与代理、指定音频输出设备与 Chrome / Edge 标签页采集，以及精简后的「网易云 · 翻唱」歌回识曲与跟词。

&lt;!--
📸 建议在此处放入 2~3 张界面截图（可使用 `.\日语同传.exe --check &quot;$env:TEMP\jp-check.png&quot;` 快速生成并放到 docs/images/ 目录）：
&lt;p align=&quot;center&quot;&gt;
  &lt;img src=&quot;docs/images/overlay-preview.png&quot; alt=&quot;双语悬浮字幕效果&quot; width=&quot;760&quot; /&gt;
&lt;/p&gt;
--&gt;

---

## ✨ 核心特性

- **原生双语悬浮字幕 + 热键与托盘**：基于 Windows 原生 WPF 的置顶悬浮字幕，支持拖动、调宽、自定义字号/透明度、一键锁定、全局热键开关鼠标穿透/显隐字幕，以及主窗口最小化到系统托盘。
- **灵活音频采集**：默认通过 Windows WASAPI 听取系统播放声（支持选择指定输出设备，不占麦克风）；也可切换为 **Chrome / Edge 标签页**，只采集单个网页音频。
- **混合日语识别 + 上下文同传**：Windows 桌面听写优先、SenseVoice 本机复核，同一句只出一次定稿；支持参考最近 **2–6 句**（默认 3 句）对话上下文，并支持一键导出本场双语字幕（`.txt` / `.srt`）。
- **精简高效的歌回识曲与跟词**：专注 **「网易云 · 翻唱」**（音频指纹 + 唱词检索双保险），内置本机歌声检测与人声/伴奏分离，自动试跟、时间轴校时、手动微调（±0.5s / ±1s）、可折叠手动搜歌，唱完自动回到杂谈。
- **四档离线模型 + 主流在线 API**：从 80 MB 轻量 CPU 模型到 7B 本地 GPU 模型任选，支持国内镜像源回退与代理下载（全程 SHA-256 校验）；也支持 DeepSeek、OpenAI、Gemini、Claude、通义千问、Ollama 等兼容接口，密钥通过 Windows DPAPI 本机加密存储。
- **七大场景包 & VTuber 个性化**：内置通用直播、我的主播、彩虹社、hololive、VSPO!、日语学习、日企会议（强制纯本地），支持自定义 JSON 词表、简称映射与可选的本机口癖学习。

---

## 🚀 3 步快速开始

### 运行环境要求
- **系统**：Windows 10 / 11（x64）
- **依赖**：.NET Framework 4.8、Microsoft Visual C++ x64 运行库（如使用 GPU 本地翻译，需 NVIDIA 显卡及支持 CUDA 12.4 的驱动）

### 安装与使用
1. **解压启动**：从 [Releases 页面](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Firoerin%2Fjp-live-translate%2Freleases%2Flatest) 下载 `JP-Live-Translate-v1.0.1-windows-x64.zip`，完整解压到可写目录后双击 **`日语同传.exe`**。
2. **下载基础模型**：首次启动按向导选择场景（可跳过），点击 **「下载所需模型」**（约 490 MB，支持镜像与代理，按 SHA-256 校验，中断保留已完成文件，不覆盖已有模型）。
3. **开始同传**：播放直播或视频，点击 **「开始翻译」**，原生置顶双语悬浮字幕会自动弹出，主窗口可最小化到系统托盘。
   - **仅听单个网页**：停止翻译后将音源切为 **Chrome / Edge 标签页**，选择目标标签页并勾选共享音频即可隔离其他软件声音。

---

## 🧠 翻译引擎与档位选择

先解压 [Windows x64 主程序](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Firoerin%2Fjp-live-translate%2Freleases%2Fdownload%2Fv1.0.1%2FJP-Live-Translate-v1.0.1-windows-x64.zip)，如需更高翻译质量，可在主程序「模型与 API」内下载，或运行下方独立下载入口（均按 SHA-256 校验并支持断点续传）：

| 档位 | 模型 | 权重大小 | 上下文分析 | 适用硬件 | 独立下载入口 |
| :--- | :--- | :---: | :---: | :--- | :---: |
| **CPU 轻量** | OPUS-MT INT8 | ~80 MB | ❌ | 任意 CPU，低延迟直译 | [下载 OPUS](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Firoerin%2Fjp-live-translate%2Freleases%2Fdownload%2Fv1.0.1%2FJP-Model-CPU-Lite-OPUS.exe) |
| **CPU 高配** | [混元 Hy-MT3 1.8B](https://www.google.com/search?q=https%3A%2F%2Fhuggingface.co%2Ftencent%2FHy-MT3-1.8B-GGUF) Q4_K_M | ~1.3 GB | ✅ (2–6句) | 主流多核 CPU | [下载 HY-MT](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Firoerin%2Fjp-live-translate%2Freleases%2Fdownload%2Fv1.0.1%2FJP-Model-CPU-High-HY-MT.exe) |
| **GPU 轻量** | [Qwen3 4B Instruct](https://www.google.com/search?q=https%3A%2F%2Fhuggingface.co%2Funsloth%2FQwen3-4B-Instruct-2507-GGUF) | ~2.3 GB | ✅ (2–6句) | NVIDIA GPU (CUDA 12.4) | [下载 Qwen3](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Firoerin%2Fjp-live-translate%2Freleases%2Fdownload%2Fv1.0.1%2FJP-Model-GPU-Lite-Qwen3.exe) |
| **GPU 高配** | Sakura GalTransl 7B | ~4.3 GB | ✅ (2–6句) | 高显存 NVIDIA GPU | [下载 Sakura](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Firoerin%2Fjp-live-translate%2Freleases%2Fdownload%2Fv1.0.1%2FJP-Model-GPU-High-Sakura.exe) |
| **在线 API** | DeepSeek / OpenAI / Gemini / Claude / Qwen / Ollama 等 | 0 MB | ✅ (2–6句) | 无硬件门槛，按量计费 | 应用内配置 |

> GPU 两档共用约 657 MB 的 [llama.cpp b11541](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Fggml-org%2Fllama.cpp%2Freleases%2Ftag%2Fb11541) CUDA 运行库。显存不足时 Qwen3 自动暂停，Sakura 在已安装 CPU 组件时可回退至 CPU。打开应用不会预加载大模型。

---

## 🎭 内置场景包

桌面版自带七个不可删除的基础场景，也可[单独下载基础 JSON 词表](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Firoerin%2Fjp-live-translate%2Freleases%2Fdownload%2Fv1.0.1%2FJP-Scene-Packs-v1.0.1.zip)，或导入最多 24 个自定义 UTF-8 JSON 场景。

| 场景 | 用途说明 |
| :--- | :--- |
| [通用直播](https://www.google.com/search?q=packs%2Flive.json) | 公开版默认。覆盖直播常用术语、游戏杂谈、个人势与其他社团。 |
| [我的主播](https://www.google.com/search?q=packs%2Fvtuber.json) | 跨社团常看名单、自动预选近期联动对象、支持自我介绍自动切换主播。 |
| [彩虹社](https://www.google.com/search?q=packs%2Fniji.json) | 优先常用中文名，结合读音、称呼与联动语境辨别成员与组合；支持每日联动同步。 |
| [hololive](https://www.google.com/search?q=packs%2Fholo.json) | 成员、期生组合、读音与常用昵称。 |
| [VSPO\!](https://www.google.com/search?q=packs%2Fvspo.json) | 成员姓名、日语读音与社团名称。 |
| [日语学习](https://www.google.com/search?q=packs%2Fstudy.json) | 侧重敬语、时态、否定与疑问，主窗口提示常见句型（自动停用歌回与口癖学习）。 |
| [日企会议](https://www.google.com/search?q=packs%2Fmeeting.json) | 商务礼貌表达与会议术语，**强制仅使用本机模型/识别，禁用在线翻译与识曲**。 |

---

## 📖 进阶功能与机制说明（点击展开）

&lt;details&gt;
&lt;summary&gt;&lt;b&gt;🎙️ 日语识别、边听边翻与断句机制&lt;/b&gt;&lt;/summary&gt;

- **混合识别**：默认固定为 Windows 系统听写优先（直接接收声卡回环音频，无需麦克风、无需开启 Windows 实时字幕，不限 Windows 11）。把握高时直接定稿；可疑、过短或把握低时由本机 SenseVoice 复核，每句只出一次定稿。若未安装 Windows 日语语音识别组件，本机模型自动接替。
- **边听边翻 vs 稳定字幕**：「边听边翻」约每 0.7 秒输出实时草稿，句尾定稿与草稿一致时直接复用译文；想只看完整译文可切换「稳定字幕」。异常输出（日文回显、沿用上句、专名编号丢失）会被自动拦截并最多尝试一次本地补译。
- **日语断句优化**：单独切出的「で」「て」「と」不会直接送译，会结合前后句判断是否承接，仅在确认独立疑问且持续安静时单独显示「然后呢？」。
- **上下文分析**：主窗口底部点击 **上下文 · N 句** 可在 2–6 句间实时调整；切换引擎、清空字幕或新会话会自动重置上下文。歌回歌词与固定短语不混入对话上下文。

&lt;/details&gt;

&lt;details&gt;
&lt;summary&gt;&lt;b&gt;🎵 歌回识曲、试跟与时间轴校准&lt;/b&gt;&lt;/summary&gt;

- **精简识曲模式**：歌回辅助提供 **「网易云 · 翻唱（推荐）」「仅本机 · 不识曲」「歌回关闭」** 三档（旧版配置会自动迁移至网易云 · 翻唱）。网易云翻唱模式先查 6 秒音频指纹，未命中时用最近 1–2 句不超过 18 字的日文唱词检索网易云，不上传原始录音。
- **试跟与自动校时**：候选基本确定但未完全锁定时进入「试跟」（最长 24 秒），期间最多自动纠错一次；锁定后在 20 秒内（长前奏最多延长 20 秒）用本机识别字词时间自动对齐进度。
- **手动微调与折叠搜歌**：支持 ±0.5 秒 / ±1 秒连续微调、「归零」、「从首句」重放、一键「回到杂谈」；需要手动搜歌时点击 **「手动搜歌」** 展开输入框查歌词，选定后自动收起。

&lt;/details&gt;

&lt;details&gt;
&lt;summary&gt;&lt;b&gt;🛠️ 我的主播、联网更新名单与自定义 JSON 词表&lt;/b&gt;&lt;/summary&gt;

- **「我的主播」与联动预选**：在「场景 → 观看偏好」中选择社团与常看主播后，程序会结合公开联动记录与官方分组预选最多 8 位可能联动对象（仅补充称呼，不触发自动切换）。多选主播时可根据日语自我介绍自动切换，也可在主窗口手动指定本场主播。
- **名单来源**：联网更新仅请求固定公开页面（[彩虹社官网](https://www.google.com/search?q=https%3A%2F%2Fwww.nijisanji.jp%2Ftalents) / [彩虹社 Wiki](https://www.google.com/search?q=https%3A%2F%2Fwikiwiki.jp%2Fnijisanji%2F%E3%83%A1%E3%83%B3%E3%83%90%E3%83%BC%E3%83%87%E3%83%BC%E3%82%BF%E4%B8%80%E8%A6%A7%2F%E4%B8%AD%E5%9B%BD%E8%AA%9E%E8%A1%A8%E8%A8%98) / [hololive 官网](https://www.google.com/search?q=https%3A%2F%2Fhololive.hololivepro.com%2Ftalents%2F) / [VSPO\! 官网](https://www.google.com/search?q=https%3A%2F%2Fvspo.jp%2Fmember%2F)），不上传任何字幕、音频、用户词条或 API 密钥。
- **自定义词表 / 场景格式**（UTF-8 JSON，最大 128 KB，单场景最多 128 条）：

```json
{
  "format": "jp-live-pack/1",
  "title": "示例场景",
  "description": "可选简介，最多 160 字",
  "terms": [
    ["こめつぶ先生", "米粒老师", "コメツブ先生", "", "name"],
    ["定例会", "例会"],
    ["承知いたしました", "明白了。", "", "", "exact"]
  ]
}
```
> 数组字段依次为：`[原文, 译文, 别名(|分隔), 需线索别名, 类型]`。类型支持 `term`、`name`、`group`、`unit`、`exact`、`hint`。

&lt;/details&gt;

&lt;details&gt;
&lt;summary&gt;&lt;b&gt;😂 笑声过滤、个人学习与悬浮字幕操作&lt;/b&gt;&lt;/summary&gt;

- **非语音过滤**：默认过滤咳嗽、静音和短促敲击，连续笑声只出一次 **（笑）**，边笑边说时保留对白。
- **个人学习（默认关闭）**：主窗口底部点击「个人学习 · 关」可开启。仅统计日常对话定稿中重复出现 ≥3 次且译法稳定的短语与句尾语气（最多 96 条），支持手动覆盖或清空，随设置通过 Windows DPAPI 加密存储在本地，不存录音也不上传。
- **悬浮字幕快捷操作**：点击字幕或齿轮展开工具栏，支持 `A− / A+` 调字号、调节背景不透明度、切换原文显示与行数（最多 6 组）、拖动右侧双向箭头调宽、右键单独调日文字号。支持全局快捷键快速切换鼠标穿透与显隐悬浮字幕，也可通过系统托盘右键菜单控制。

&lt;/details&gt;

&lt;details&gt;
&lt;summary&gt;&lt;b&gt;🔒 数据处理、隐私与自动更新&lt;/b&gt;&lt;/summary&gt;

- **本地优先**：音频采集仅在点击「开始翻译」后启动，不保存录音，支持导出本场双语字幕（`.txt` / `.srt`）；本地服务仅监听 `127.0.0.1` 随机端口。
- **外发边界**：仅在选用在线 API 时将待译文字（及开启上下文后的最近 N 句）发送给所选服务商；联网识曲仅发送音频指纹（未命中时发送最多 2 句短唱词给网易云）；API 密钥与个人配置加密保存在 `%LOCALAPPDATA%\JP-Live-Translate`。
- **安全自动更新**：每次启动静默检查一次 GitHub 最新正式版（可在设置中关闭或开启自动更新），下载后严格校验文件大小与 `.sha256`，保留 `models` 与本地设置，失败自动回滚。

&lt;/details&gt;

&lt;details&gt;
&lt;summary&gt;&lt;b&gt;📦 模型路径清单与上游来源&lt;/b&gt;&lt;/summary&gt;

以下路径均相对于程序目录（详细哈希见 [desktop/models.js](https://www.google.com/search?q=desktop%2Fmodels.js) 与 [desktop/offline.js](https://www.google.com/search?q=desktop%2Foffline.js)）：

| 相对路径 | 用途与上游来源 |
| :--- | :--- |
| `models/sensevoice-onnx` | [SenseVoice](https://www.google.com/search?q=https%3A%2F%2Fhuggingface.co%2Fcsukuangfj%2Fsherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17) 本机日语识别、低把握复核与定稿 |
| `models/silero` | [Silero VAD](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Fk2-fsa%2Fsherpa-onnx%2Freleases%2Ftag%2Fasr-models) 语音活动检测 |
| `models/reazon-ja` | [ReazonSpeech](https://www.google.com/search?q=https%3A%2F%2Fhuggingface.co%2Freazon-research%2Freazonspeech-k2-v2) 日语草稿 |
| `models/song-tags` | [Zipformer Audio Tagging](https://www.google.com/search?q=https%3A%2F%2Fhuggingface.co%2Fk2-fsa%2Fsherpa-onnx-zipformer-small-audio-tagging-2024-04-15) 本机歌声检测 |
| `models/opus-ja-zh` | [OPUS-MT 日中直译 INT8](https://www.google.com/search?q=https%3A%2F%2Fhuggingface.co%2Fguxiangzhuier%2Fopus-mt-ja-zh-ct2-int8) 默认本地翻译 |
| `models/llm` | [混元 Hy-MT3 1.8B](https://www.google.com/search?q=https%3A%2F%2Fhuggingface.co%2Ftencent%2FHy-MT3-1.8B-GGUF)、[Qwen3 4B](https://www.google.com/search?q=https%3A%2F%2Fhuggingface.co%2Funsloth%2FQwen3-4B-Instruct-2507-GGUF)、[Sakura-GalTransl-7B-v3.7](https://www.google.com/search?q=https%3A%2F%2Fhuggingface.co%2FSakuraLLM%2FSakura-GalTransl-7B-v3.7) |
| `runtime/llama/{cpu,cuda}` | [llama.cpp Windows x64](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Fggml-org%2Fllama.cpp%2Freleases) 推理组件 |

> 混元 Hy-MT3 许可见其上游仓库；Sakura 模型须遵守其上游非商业许可。第三方运行组件声明见 [desktop/notices](https://www.google.com/search?q=desktop%2Fnotices)。

&lt;/details&gt;

---

## ❓ 常见问题

- **没有安装 Windows 日语语音包能用吗？**  
  可以。下载基础模型后，本机 SenseVoice 会自动接替识别；如需启用更快的 Windows 听写优先模式，可在「Windows 设置 → 时间和语言 → 语言」中为日语安装语音识别组件后重启应用。
- **国内下载模型速度慢或失败怎么办？**  
  在设置中开启下载镜像源（如 `hf-mirror.com`）或填写本地代理地址即可，所有下载均强制校验 SHA-256。
- **开启鼠标穿透后点不到悬浮字幕怎么办？**  
  按全局快捷键一键关闭穿透，或通过系统托盘右键菜单 / 主窗口「悬浮字幕设置」关闭。
- **系统播放声把微信提示音/游戏声音也录进去了怎么办？**  
  停止翻译后可切换为指定输出设备，或切换音源为 **Chrome / Edge 标签页**，仅共享直播所在的标签页音频。

---

## 🙏 方案参考与致谢

- [Simul-Subtitle](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2FKorenKrita%2Fsimul-subtitle)：草稿合并、定稿优先、译文复用及悬浮字幕交互设计参考
- [Music Lyrics](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Fyuerana%2Fmusic-lyrics) & [Auto-Song-Cutter](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Fngrict%2FAuto-Song-Cutter)：直播翻唱语音对词与多片段指纹轮换思路
- [Ameya-Clips](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Falprazolam-odv%2FAmeya-Clips) & [CoverHunter](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2FLiu-Feng-deeplearning%2FCoverHunter)：歌声/伴奏/人声区分与跨版本检索参考
- [ncm-audio-recognize 1.4.0](https://www.google.com/search?q=https%3A%2F%2Fgithub.com%2Fakinazuki%2FNeteaseCloudMusic-Audio-Recognize)：网易云音频指纹编码器

---

## 💻 开发与构建

&lt;details&gt;
&lt;summary&gt;&lt;b&gt;展开查看本地开发环境、测试套件与打包命令&lt;/b&gt;&lt;/summary&gt;

在 Windows x64 上准备 **Node.js 24**、**pnpm**、带 `pip` 的 **Python 3** 和 **.NET Framework 4.8**，在 PowerShell 中运行：

```powershell
pnpm install --frozen-lockfile
node tests/captioning-test.mjs
node tests/sound-filter.mjs
node tests/speech-context.mjs
node tests/scenes-test.mjs
node tests/roster-network-test.mjs
node tests/context-test.mjs
node tests/personal-test.mjs
node tests/song-test.mjs
node tests/song-transitions.mjs
.\desktop\prepare.ps1
node tests/netease-test.mjs
node tests/cover-search.mjs
node tests/song-position.mjs
node tests/song-lock.mjs
node tests/song-speed.mjs
node tests/song-vocal.mjs
node tests/song-recovery.mjs
node tests/song-decision.mjs
node tests/song-trial.mjs
node tests/song-realign.mjs
node tests/song-trial-desktop.mjs
node tests/soft-voice.mjs
powershell.exe -NoProfile -STA -File tests/timing-buttons.ps1
powershell.exe -NoProfile -File tests/playback-layout.ps1
node tests/api-test.mjs
node tests/pressure-test.mjs
node tests/windows-speech.mjs
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File tests/update-test.ps1
.\desktop\package.ps1
```

**扩展/硬件测试**：
- 界面回归离屏截图：`& .\日语同传.exe --check "$env:TEMP\jp-check.png"`
- 原生悬浮窗自检：`& .\日语同传.exe --overlay-check`
- 悬浮窗行数测试：`powershell.exe -STA -File tests/overlay-test.ps1`
- 完整桌面档案与隐私边界：`node tests/desktop-profiles.mjs`
- 声音事件过滤全链路：设置 `JP_TEST_EVENTS` 指向 16 kHz 单声道 PCM16 WAV 后运行 `node tests/sound-filter.mjs`
- 实际声卡回环硬件测试：`node tests/native-session.mjs --play-sample`（请在无其他声音干扰时运行）

&lt;/details&gt;