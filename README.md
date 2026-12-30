# 日语同传 · JP Live Translate

Windows x64 桌面应用与 DeepSeek Harness 插件。桌面版可以直接听电脑的播放声，识别日语并显示中日双语悬浮字幕。默认在本机处理音频和文字。

[下载桌面版](https://github.com/iroerin/jp-live-translate/releases/latest) · [使用说明](desktop/使用说明.txt)

## 桌面版快速开始

1. 把压缩包完整解压到可写目录，双击 **日语同传.exe**。默认模式无需 Chrome、扩展或 DeepSeek。运行环境为 Windows x64、.NET Framework 4.8 和 Microsoft Visual C++ x64 运行库。
2. 公开包不含模型。首次打开点 **下载所需模型**，确认后从 Hugging Face 和 GitHub 下载约 490 MB。程序按 SHA-256 校验下载内容，重试时保留已完成的文件。已有模型不会被覆盖。
3. 播放直播，点 **开始翻译**。默认打开置顶悬浮字幕，主窗口可以最小化。可拖动字幕、调节背景、开关鼠标穿透。点 **停止翻译** 可停止采集并收起自动打开的字幕。
4. 默认的 **系统播放声** 通过 Windows WASAPI 读取默认播放设备，不使用麦克风。它也会听到其他应用和通知，请留意私人通话等声音。需要单独听某个网页时，停止采集，点音源切到 **Chrome 标签页**，选择要分享的标签页并勾选分享音频。该模式有 Chrome 的授权和共享提示。

默认 **稳定字幕** 在停顿或分句后一次显示定稿。选 **实时草稿** 可以更早看到文字，句尾会修订。默认的 **本地轻量** 用 CPU 做日中直译，内存占用较低，俚语、人名和长句可能译错。可手动切换到本地 Sakura、Bing 在线或仅日文。打开主窗口不会预加载大模型。停止后，后台进程会在处理完剩余语音后释放模型。

## 歌回辅助

- **本机检测** 是桌面版默认值。检测到持续歌声时，先按听到的唱词翻译。可导入 UTF-8 编码的 LRC 在本机匹配，最多 16 份，每份 100 KB，合计 750 KB。
- **联网识曲** 在开唱后积累约 8 到 12 秒声音，用音频指纹尝试匹配歌名和时间轴。可以点 **识曲一次**，或输入歌名点 **查歌词** 并选择版本。服务可能限流或不可用，现场翻唱、清唱、变调和混音也可能匹配失败。此时仍按听到的内容翻译。
- 匹配到时间轴后，用 **提前 2 秒** 或 **推迟 2 秒** 校正。导入或选择的歌词会等待唱词匹配。同一时间戳的中日双语行可直接显示译文，只有日文的行会送给所选翻译引擎。恢复聊天后退出跟词。**歌回关闭** 会停用检测并清除本次导入。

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

下载按钮安装前五项。如要使用 Sakura，另行准备 Sakura-Galtransl-7B-v3.7-IQ4_XS.gguf 和与该机器兼容的 llama-server.exe 及同目录 DLL。建议保留 CPU 版作为备用。使用支持 --fit、--fit-target、--load-mode mmap、--ctx-checkpoints 和 ChatML 的版本，完整参数见 [translator.js](translator.js)。安装后重开程序。可用 JP_TRANSLATE_SAKURA_MODEL、JP_TRANSLATE_SAKURA_ENGINE、JP_TRANSLATE_SAKURA_CPU_ENGINE 自定义路径，JP_TRANSLATE_DEVICE=cpu 强制使用 CPU。

## DeepSeek Harness 插件

插件入口为 [index.js](index.js) 和 [client.js](client.js)。使用本地目录安装 @local/jp-live-translate，注册文件为 [cordis.patch.yml](cordis.patch.yml)。把模型和运行文件放在同一项目目录。更新后若主程序仍在运行旧代码，请正常退出 DeepSeek Harness 后重开，并重新打开采集助手。

插件版使用 Chrome 标签页采集。已配置轻量运行环境和模型时，默认本地轻量翻译。也可选 Sakura、DSH 当前模型、Bing 或自动选择。自动选择优先 Sakura，启动失败时可能尝试 DSH 或 Bing。需要离线时请明确选择本地引擎，关闭联网识曲。

程序限制音频缓冲和翻译队列。后台识别进程异常时会尝试重启。跳过过旧音频可能漏字。使用 Sakura 时会检查内存、提交余量和显存，资源紧张时尝试 CPU 或暂时显示日文。

## 数据处理

- 桌面版在点击开始后才采集系统播放声。Chrome 标签页模式还需要用户确认分享。应用只监听本机随机端口，桌面系统音频的启动命令通过本地进程管道发送。
- 识别在本机完成，不保存音频。每次最多保留 40 条字幕。点 **清空字幕** 可清除。桌面版不读取 DeepSeek 账号或会话。
- 选择 DSH 或 Bing 时，识别文字和需要翻译的歌词会交给相应服务。自动选择也可能用到这些服务。
- 歌回辅助在内存中保留最近最多 12 秒声音。选择联网识曲后，非官方 Shazam 接口收到本机计算的音频指纹，LRCLIB 收到歌名和可能的歌手名。联网服务可以看到请求来源 IP。
- 个人数据、密钥、直播音频、歌词库、模型权重、llama.cpp 和 DeepSeek 程序均未打包发布。第三方服务和模型各自适用其使用条件。使用者应自行取得必要的许可。

## 开发和验证

在 Windows x64 上准备 Node.js 24、pnpm、带 pip 的 Python 3 和 .NET Framework 4.8。PowerShell 中运行以下命令。

~~~powershell
pnpm install --frozen-lockfile
node tests/captioning-test.mjs
node tests/song-test.mjs
node tests/song-transitions.mjs
node tests/pressure-test.mjs
.\desktop\package.ps1
~~~

打包脚本从上游准备 Node.js、嵌入版 Python、固定版本的推理依赖和 NAudio。用系统 C# 编译器构建窗口、系统音频采集与资源监控程序，按白名单生成 ZIP 和 SHA-256 文件。第三方运行组件说明见 [desktop/notices](desktop/notices)。

浏览器测试需要 Playwright、Chrome 和本地测试用日语语音。可用 JP_TEST_PLAYWRIGHT 指定 Playwright 路径，JP_TEST_WAV 指向自备的 16 kHz 单声道 PCM16 WAV。安装上述五组模型后，用 `node tests/standalone-check.mjs .` 测试 Chrome 备用路径，附加 `--source` 可以测试只显示日文。测试用虚拟流，不会请求真实桌面或用户标签页。

硬件测试 `node tests/native-session.mjs --play-sample` 会在默认设备实际播放自备的日语语音并测试回环、定稿、自动悬浮与内存释放，请只在没有其他声音且方便播放时运行。
