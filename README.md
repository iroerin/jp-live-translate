# 日语同传 · JP Live Translate

Windows x64 桌面应用和 DeepSeek Harness 插件，面向日语直播、视频及歌回。语音在本机识别，字幕以简体中文和日文分行显示。可使用 Chrome 标签页采集、置顶悬浮窗、鼠标穿透和画中画。

[下载桌面版](https://github.com/iroerin/jp-live-translate/releases/latest) · [详细使用说明](desktop/使用说明.txt)

## 桌面版快速开始

1. 安装 Chrome，解压完整的 Windows x64 压缩包到可写目录。双击 **日语同传.exe**，不需要启动 DeepSeek，也无需单独安装 Node.js。
2. 公开包不包含任何模型。首次打开时点 **下载语音模型**，确认后从上游下载约 410 MB 的识别文件，按 SHA-256 校验并保留已有模型。若已有不同版本的 ReazonSpeech，请整套使用，避免混搭。
3. 主窗口集成了音频采集、翻译和歌回设置。若本机已配置 Sakura 默认本地翻译。否则默认只显示日文，可手动选择 Bing 在线翻译。桌面版不读取 DSH 账号和模型设置。
4. 点 **开始翻译**，在 Chrome 分享框选择目标标签页，打开「同时分享标签页音频」并确认。每次都要由你授权。桌面版只接收标签页音频。仅识别日文时按钮显示 **开始识别日语**。
5. 分享后默认自动显示置顶悬浮字幕，点 **停止翻译** 会同时收起自动打开的字幕。可以调整不透明度、鼠标穿透、字幕方式，或关闭自动显示。观看时可最小化日语同传。

桌面版采用 .NET Framework 4.8 原生启动程序和悬浮窗，翻译主窗口使用本机 Chrome 应用模式，以便选择同一浏览器里的标签页。应用只在本机随机端口运行。关闭主窗口后，服务会在短暂的重连等待后退出。启动异常时请确认已完整解压，目录可写，并装有 Chrome 和 Microsoft Visual C++ x64 运行库。

## 歌回辅助

| 选项 | 工作方式 |
| --- | --- |
| 关闭 | 默认使用普通同传。不会检测歌声或请求识曲服务。 |
| 本地对词 | 导入 UTF-8 编码的 LRC 文件，在本机用听到的唱词匹配时间轴。一次最多选择 16 份，单份 100 KB，总计 750 KB。 |
| 自动识曲 | 本机检测到持续歌声后尝试联网识曲、检索同步歌词。也可以点击「识曲一次」，或输入歌名选择对应版本。 |

分享音频后大约需要积累 10 到 12 秒声音才能首次自动识别。现场翻唱、清唱、变调、伴奏版本和观众声音都可能影响命中。识别服务不是官方 SDK，可能限流或失效。手动选择或导入歌词后，听到匹配的唱词才开始跟随。可用「提前 2 秒」和「推迟 2 秒」校时。唱词持续不匹配、歌曲结束或恢复聊天时会退出跟词。

同一时间戳的日文和中文可直接双语显示。整首已有中文时，翻译队列空闲约 12 秒后释放本地翻译模型。只有日文时才按所选方式翻译歌词，重复句可复用缓存。关闭翻译时只显示原文。停止采集会关闭歌回辅助并清除导入的时间轴。

## 模型和本地翻译

以下路径均相对于程序目录。发布包仅含运行环境，模型从各自上游另行取得。

| 相对路径 | 用途和来源 |
| --- | --- |
| models/sensevoice-onnx | [SenseVoice](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17) 句尾定稿 |
| models/silero | [Silero VAD](https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models) 语音活动检测 |
| models/reazon-ja | [ReazonSpeech](https://huggingface.co/reazon-research/reazonspeech-k2-v2) 日语草稿 |
| models/song-tags | [Zipformer Audio Tagging](https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15) 本机检测歌声 |
| models/llm | 可选的 [Sakura-GalTransl-7B-v3.7](https://huggingface.co/SakuraLLM/Sakura-GalTransl-7B-v3.7) 日中翻译权重 |
| runtime/llama/cpu、runtime/llama/cuda | 可选的 [llama.cpp Windows x64 运行环境](https://github.com/ggml-org/llama.cpp/releases) |

下载按钮只安装前四项。离线中文翻译需另行准备 Sakura-Galtransl-7B-v3.7-IQ4_XS.gguf 和与该机器兼容的 llama-server.exe 及同目录 DLL。建议保留 CPU 版作为备用。使用支持 --fit、--fit-target、--load-mode mmap、--ctx-checkpoints 和 ChatML 的版本，完整参数见 [translator.js](translator.js)。安装后重开程序。可用 JP_TRANSLATE_SAKURA_MODEL、JP_TRANSLATE_SAKURA_ENGINE、JP_TRANSLATE_SAKURA_CPU_ENGINE 自定义路径，JP_TRANSLATE_DEVICE=cpu 强制使用 CPU。

## DeepSeek Harness 插件

插件入口为 [index.js](index.js) 和 [client.js](client.js)。使用本地目录安装 @local/jp-live-translate，注册文件为 [cordis.patch.yml](cordis.patch.yml)。把模型和运行文件放在同一项目目录。更新后若主程序仍在运行旧代码，请正常退出 DeepSeek Harness 后重开，并重新打开采集助手。

插件版可选本地 Sakura、DSH 当前模型或 Bing。自动模式优先本地，常规引擎失败时可回退 DSH 或 Bing。需要纯本地时选 Sakura 并关闭联网识曲。程序监测系统内存、提交余量和显存，资源紧张时会尝试 CPU 句尾翻译或暂时显示日文。后台采集用 AudioWorklet，限制积压的音频、待译队列和历史字幕，识别进程异常时会尝试重启。跳过过旧音频可能造成短暂漏字。

## 数据处理

- 采集仅在用户授权共享后开始。语音识别在本机运行，应用不会将原始音频写到磁盘或发给识曲服务。字幕最多保留 60 条，点「清空字幕」可清除。
- 选择 DSH 或 Bing 时，需要翻译的文本会交给相应服务。自动回退也可能使用这些服务。
- 选择联网识曲后，保留最多 12 秒音频用于本机计算指纹。非官方 Shazam 接口收到指纹和识别请求信息，LRCLIB 收到歌名及可能的歌手名。网络服务可看到请求的来源 IP。歌回开关对当前采集生效。
- 个人数据、密钥、直播音频、歌词库、模型权重、llama.cpp 和 DeepSeek 程序均未打包发布。第三方服务和模型各自适用其使用条件。使用者应自行取得必要的许可。

## 开发和验证

在 Windows x64 上准备 Node.js 24、pnpm 和 .NET Framework 4.8。PowerShell 中运行以下命令。

~~~powershell
pnpm install --frozen-lockfile
node tests/captioning-test.mjs
node tests/song-test.mjs
node tests/pressure-test.mjs
.\desktop\package.ps1
~~~

打包脚本用系统的 C# 编译器构建窗口和资源监控程序，获取并核验固定版本的 Node.js Windows 运行文件，使用文件白名单生成 ZIP 与 SHA-256 清单。第三方运行组件说明见 [desktop/notices](desktop/notices)。

浏览器测试需要 Playwright、Chrome 和本地测试用日语语音。可用 JP_TEST_PLAYWRIGHT 指定 Playwright 路径，JP_TEST_WAV 指向自备的 16 kHz 单声道 PCM16 WAV。运行 node tests/standalone-check.mjs . 验证本地 Sakura，或在未安装 Sakura 的发布目录运行 node tests/standalone-check.mjs 目录 --source 验证仅日语模式。测试用虚拟流，不会请求真实桌面、麦克风或用户标签页。
