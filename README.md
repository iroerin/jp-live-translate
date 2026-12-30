# 日语同传 · JP Live Translate

Windows x64 桌面应用与 DeepSeek Harness 插件。桌面版可以直接听电脑的播放声，识别日语并显示中日双语悬浮字幕。默认在本机处理音频和文字。

[下载桌面版](https://github.com/iroerin/jp-live-translate/releases/latest) · [使用说明](desktop/使用说明.txt)

## 桌面版快速开始

1. 把压缩包完整解压到可写目录，双击 **日语同传.exe**。默认模式无需 Chrome、扩展或 DeepSeek。运行环境为 Windows x64、.NET Framework 4.8 和 Microsoft Visual C++ x64 运行库。
2. 公开包不含模型。首次打开点 **下载所需模型**，确认后从 Hugging Face 和 GitHub 下载约 490 MB。程序按 SHA-256 校验下载内容，重试时保留已完成的文件。已有模型不会被覆盖。
3. 播放直播，点 **开始翻译**。默认打开置顶悬浮字幕，主窗口可以最小化。可拖动字幕、调节背景、开关鼠标穿透。点 **停止翻译** 可停止采集并收起自动打开的字幕。
4. 默认的 **系统播放声** 通过 Windows WASAPI 读取默认播放设备，不使用麦克风。它也会听到其他应用和通知，请留意私人通话等声音。需要单独听某个网页时，停止采集，点音源切到 **Chrome 标签页**，选择要分享的标签页并勾选分享音频。该模式有 Chrome 的授权和共享提示。

## 笑声、杂音与个人学习

桌面版和插件默认处理非语音片段。连续的明确笑声只出一次 **（笑）**，尽量过滤咳嗽、静音和短促敲击，不送去翻译。边笑边说时保留对白。歌回跟词时优先显示歌词。直播混音、很轻的人声和连续拟声词可能误判。

桌面版底部点 **个人学习 · 关**，勾选 **跨场学习口癖和语气，应用个人译法** 后生效。默认关闭。每个 Windows 账户一份本机档案，所有直播共用。系统播放声也可能混入别的应用，请按需暂停。

- 只用开启后识别并翻译的日常对话定稿，跳过草稿、识别出的歌声、歌词与非语音。自动短语最长 12 个字符，首次见到只暂存在内存。重复且译法一致时记录，出现至少 3 次且译法稳定后优先复用。程序也会统计常见日语句尾，达到 3 次后尝试保留相应语气。
- 可选中短语修正，或填一组日文短语和指定译法，点 **保存译法**。以后整句匹配时直接使用，已显示的定稿保持原样。**忘记选中** 可重置一条，包括句尾。取消勾选会暂停学习和应用。**清空档案** 会删除档案内容、重置统计并关闭学习。
- 最多 96 条，优先保留手动指定的译法。仅将短语、译法、句尾和统计随设置用当前用户的 Windows DPAPI 加密保存，不存录音或整场转写，不上传档案，不修改模型权重。使用在线翻译时，未命中个人译法的原文仍按所选服务处理。档案采用短语复用和语气提示，不识别说话人。

## 四档离线翻译与悬浮字幕

先解压 [Windows x64 主程序](https://github.com/iroerin/jp-live-translate/releases/download/v0.13.0/JP-Live-Translate-v0.13.0-windows-x64.zip)。下面是四个可选下载入口，均不含权重。

| 档位 | 模型与翻译权重大小 | GitHub 下载入口 |
| --- | --- | --- |
| CPU 轻量 | OPUS-MT INT8，约 80 MB | [下载 OPUS](https://github.com/iroerin/jp-live-translate/releases/download/v0.13.0/JP-Model-CPU-Lite-OPUS.exe) |
| CPU 高配 | [混元翻译 1.8B](https://huggingface.co/tencent/HY-MT1.5-1.8B-GGUF)，约 1.1 GB | [下载 HY-MT](https://github.com/iroerin/jp-live-translate/releases/download/v0.13.0/JP-Model-CPU-High-HY-MT.exe) |
| GPU 轻量 | [Qwen3 4B Instruct](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF)，约 2.3 GB | [下载 Qwen3](https://github.com/iroerin/jp-live-translate/releases/download/v0.13.0/JP-Model-GPU-Lite-Qwen3.exe) |
| GPU 高配 | Sakura GalTransl 7B，约 4.3 GB | [下载 Sakura](https://github.com/iroerin/jp-live-translate/releases/download/v0.13.0/JP-Model-GPU-High-Sakura.exe) |

点「中日对照 · 2 组」可选 1 到 6 组悬浮字幕。每组上方是中文译文，下方是对应的日文原文，两行一起滚动。长句单独缩放。取消「每行译文下方显示日文原文」可只看译文。稳定字幕只显示定稿，实时草稿会在句尾修订。

在「模型与 API」里切换或下载离线模型。默认 CPU 轻量使用 OPUS-MT，CPU 高配使用混元翻译，GPU 轻量使用 Qwen3 4B，GPU 高配使用 Sakura 7B。GPU 模式需要 NVIDIA 显卡和支持 CUDA 12.4 的驱动。显存不足时 Qwen3 暂停，Sakura 可在已安装 CPU 推理组件时回退。打开应用不会预加载大模型。

GitHub 发布页也提供四个 JP-Model 开头的入口。先打开同一版本的日语同传，再运行所需入口，确认后即可下载。程序从模型原站和 GitHub 获取文件，核对 SHA-256，支持 GGUF 与推理组件的断点续传。首次还需下载共享的语音模型和运行库。

## 在线 API

选择服务商，核对地址，填写模型 ID 和 API Key。请以各平台控制台中的可用模型为准。点「测试连接」会发送一句固定日语，可能按量收费。「保存并使用」会把待译文字交给此服务，「仅保存」可保留本地翻译并单独使用 AI 辅助识曲。默认不发送唱词来推测歌名。

支持 DeepSeek、OpenAI、通义千问、智谱、Kimi、豆包、硅基流动、Gemini、Claude、OpenRouter、Ollama 及自定义 OpenAI Chat Completions 或 Anthropic Messages 兼容地址。远程接口必须使用 HTTPS，本机回环地址可用 HTTP。不要在网址里放密钥。配置用当前 Windows 账户加密保存在 %LOCALAPPDATA%\JP-Live-Translate，可在设置中逐个删除。

## 歌回辅助

主窗口在「歌回辅助」右侧点开菜单，直播翻唱推荐选「网易云 · 翻唱」。新安装默认只在本机检测歌声。正常退出会记住选择。联网模式在检测到连续歌声后自动识曲，也可以点「识曲一次」。未命中会换一段重试，期间照常翻译。

- 网易云 · 翻唱先尝试指纹。未命中时，程序在本机挑选最近的日文唱词，用网易云歌词检索找歌，每次最多两条，每条不超过 18 个字，间隔至少 20 秒。没有可用分句时会复用本机语音模型补听最近 5 秒。系统混音可能夹入其他应用的声音。该模式的识曲只使用网易云，不会调用 AI 猜歌，也不上传录音。翻译服务仍由你单独选择。
- 查到候选后自动核对最近几句和先后顺序，匹配后显示歌名、时间和句数。标有「候选」时仍在定位，不需要点击。版本不对可以手动改选，程序立即回查刚才的唱词。重复副歌或相似版本暂时无法区分时，继续同传，等下一句再定位。
- 歌词没有推进或语音分句被漏掉时，会利用最近 12 秒的本机音频缓冲重新定位，并保留普通字幕。连续轻唱、换气和短间奏会尽量保持歌回状态。辅助增益只用于本机歌声检测，系统音量不变。持续说话、明确的结束语或长时间静音会退出跟词。
- 网易云 · 指纹接收本机生成的 6 秒音频指纹。命中后优先按歌曲编号查找日文和中文时间轴，再用本机识别的唱词校时。有歌名但进度未对上时，可以等下一句或手动跟词。
- Shazam 接收音频指纹，LRCLIB 按歌名和歌手查词。
- 各渠道独立，不自动切换。联网模式可能用主播明确报出的曲名查词，不上传原始音频。识曲为非官方接入，可能受地区、曲库或服务变更影响。

翻唱、变调或清唱不保证识别成功。在「网易云 · 指纹」及 Shazam 模式中，可以另外勾选 API 设置里的「翻唱辅助」，允许指纹未命中时将最多三句唱词文字交给 AI 推测歌名。只有唱词匹配才自动跟随候选歌词。也可输入歌名点「查歌词」让程序核对版本，或导入 UTF-8 的本地 LRC。需要时点「从首句跟词」手动开始，用「提前 2 秒」「推迟 2 秒」校时。双语歌词可直接显示中文，日文歌词用所选引擎翻译。恢复聊天后会退出跟词。

## 模型和本地翻译

以下路径均相对于程序目录。发布包仅含运行环境，模型从各自上游另行取得。

| 相对路径 | 用途和来源 |
| --- | --- |
| models/sensevoice-onnx | [SenseVoice](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17) 句尾定稿 |
| models/silero | [Silero VAD](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models) 语音活动检测 |
| models/reazon-ja | [ReazonSpeech](https://huggingface.co/reazon-research/reazonspeech-k2-v2) 日语草稿 |
| models/song-tags | [Zipformer Audio Tagging](https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15) 本机检测歌声 |
| models/opus-ja-zh | [OPUS-MT 日中直译 INT8](https://huggingface.co/guxiangzhuier/opus-mt-ja-zh-ct2-int8) 默认本地翻译 |
| models/llm | 可选的 [Sakura-GalTransl-7B-v3.7](https://huggingface.co/SakuraLLM/Sakura-GalTransl-7B-v3.7) 日中翻译权重 |
| runtime/llama/cpu、runtime/llama/cuda | 可选的 [llama.cpp Windows x64 运行环境](https://github.com/ggml-org/llama.cpp/releases) |

文件版本及摘要见 [语音和轻量模型](desktop/models.js) 及 [离线模型和运行库](desktop/offline.js)。混元翻译与 Qwen3 的 GGUF 文件也放在 models/llm。推理组件来自 [llama.cpp b11541](https://github.com/ggml-org/llama.cpp/releases/tag/b11541)，GPU 两档共用的运行库需额外下载约 657 MB。Sakura 的使用须遵守其上游非商业许可。

## DeepSeek Harness 插件

插件入口为 [index.js](index.js) 和 [client.js](client.js)。使用本地目录安装 @local/jp-live-translate，注册文件为 [cordis.patch.yml](cordis.patch.yml)。把模型和运行文件放在同一项目目录。更新后若主程序仍在运行旧代码，请正常退出 DeepSeek Harness 后重开，并重新打开采集助手。

插件版使用 Chrome 标签页采集。已配置轻量运行环境和模型时，默认本地轻量翻译。可使用已安装的四档离线模型、DSH 当前模型、Bing 或自动选择。桌面 API 密钥与 DSH 隔离。自动选择优先 Sakura，启动失败时可能尝试 DSH 或 Bing。需要离线时请明确选择本地引擎，关闭联网识曲。

程序限制音频缓冲和翻译队列。后台识别进程异常时会尝试重启。跳过过旧音频可能漏字。使用 Sakura 时会检查内存、提交余量和显存，资源紧张时尝试 CPU 或暂时显示日文。

## 数据处理

- 桌面版在点击开始后才采集系统播放声。Chrome 标签页模式还需要用户确认分享。应用只监听本机随机端口，桌面系统音频的启动命令通过本地进程管道发送。
- 识别在本机完成，不保存音频。每次最多保留 40 条字幕。点 **清空字幕** 可清除。桌面版不读取 DeepSeek 账号或会话。
- 选择在线 API、DSH 或 Bing 时，识别文字和需要翻译的歌词会交给相应服务。自动选择也可能用到这些服务。
- 歌回辅助在内存中保留最近最多 12 秒声音。选择联网识曲后，向所选识曲服务发送音频指纹，查词使用歌曲编号、歌名或歌手。仅在选择网易云翻唱模式时，网易云歌词检索还会收到短句。联网服务可以看到请求来源 IP。
- 个人数据、密钥、直播音频、歌词库、模型权重、llama.cpp 和 DeepSeek 程序均未打包发布。第三方服务和模型各自适用其使用条件。使用者应自行取得必要的许可。

## 方案参考

[Music Lyrics](https://github.com/yuerana/music-lyrics) 使用语音转写辅助直播翻唱对词。[Auto-Song-Cutter](https://github.com/ngrict/Auto-Song-Cutter) 对不同位置的音频片段分别尝试指纹匹配。本项目在直播中轮换片段，使用网易云歌词索引查询候选，并在本机核对时间轴。自动测试使用自编的车站播报文字、模拟响应和可选的本地日语语音，不代表真实曲库命中率。

## 开发和验证

在 Windows x64 上准备 Node.js 24、pnpm、带 pip 的 Python 3 和 .NET Framework 4.8。PowerShell 中运行以下命令。

~~~powershell
pnpm install --frozen-lockfile
node tests/captioning-test.mjs
node tests/sound-filter.mjs
node tests/personal-test.mjs
node tests/song-test.mjs
node tests/song-transitions.mjs
.\desktop\prepare.ps1
node tests/netease-test.mjs
node tests/cover-search.mjs
node tests/song-position.mjs
node tests/api-test.mjs
node tests/pressure-test.mjs
.\desktop\package.ps1
~~~

打包脚本从上游准备 Node.js、嵌入版 Python、固定版本的推理依赖和 NAudio。网易云指纹编码器来自 [ncm-audio-recognize 1.4.0](https://github.com/akinazuki/NeteaseCloudMusic-Audio-Recognize)。准备脚本会校验压缩包和两个运行文件。插件单独安装时也请运行 `desktop/prepare.ps1`。`node tests/netease-test.mjs` 使用随机噪声和模拟接口，增加 `--probe` 可将一次随机噪声指纹发给网易云测试连通性。用系统 C# 编译器构建窗口、系统音频采集与资源监控程序，按白名单生成 ZIP 和 SHA-256 文件。第三方运行组件说明见 [desktop/notices](desktop/notices)。

浏览器测试需要 Playwright、Chrome 和本地测试用日语语音。可用 JP_TEST_PLAYWRIGHT 指定 Playwright 路径，JP_TEST_WAV 指向自备的 16 kHz 单声道 PCM16 WAV。安装上述五组模型后，用 `node tests/standalone-check.mjs .` 测试 Chrome 备用路径，附加 `--source` 可以测试只显示日文。测试用虚拟流，不会请求真实桌面或用户标签页。

安装模型并提供本地语音后，运行 `node tests/desktop-profiles.mjs` 测试桌面控制、个人译法、API 和隐私边界。可将 JP_TEST_EVENTS 指向只含一阵笑声与短促敲击的 16 kHz 单声道 PCM16 WAV，再运行 `node tests/sound-filter.mjs` 测试完整的音频与字幕流程。用 `powershell.exe -STA -File tests/overlay-test.ps1` 测试悬浮窗行数。

硬件测试 `node tests/native-session.mjs --play-sample` 会在默认设备实际播放自备的日语语音并测试回环、定稿、自动悬浮与内存释放，请只在没有其他声音且方便播放时运行。
