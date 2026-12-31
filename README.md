# 日语同传 · JP Live Translate

Windows x64 桌面应用与 DeepSeek Harness 插件。桌面版可以直接听电脑的播放声，识别日语并显示中日双语悬浮字幕。默认在本机处理音频和文字。

[下载桌面版](https://github.com/iroerin/jp-live-translate/releases/latest) · [使用说明](desktop/使用说明.txt)

## 桌面版快速开始

1. 把压缩包完整解压到可写目录，双击 **日语同传.exe**。默认模式无需 Chrome、扩展或 DeepSeek。运行环境为 Windows x64、.NET Framework 4.8 和 Microsoft Visual C++ x64 运行库。
2. 首次启动时选择使用场景，也可跳过。公开包不含模型。点 **下载所需模型**，确认后从 Hugging Face 和 GitHub 下载约 490 MB。程序按 SHA-256 校验下载内容，重试时保留已完成的文件。已有模型不会被覆盖。
3. 播放直播，点 **开始翻译**。默认打开置顶悬浮字幕，主窗口可以最小化。可拖动字幕、调节背景、开关鼠标穿透。点 **停止翻译** 可停止采集并收起自动打开的字幕。
4. 默认的 **系统播放声** 通过 Windows WASAPI 读取默认播放设备，不使用麦克风。它也会听到其他应用和通知，请留意私人通话等声音。需要单独听某个网页时，停止采集，点音源切到 **Chrome 标签页**，选择要分享的标签页并勾选分享音频。该模式有 Chrome 的授权和共享提示。

## 桌面版场景包

首次启动时可以选择通用直播、VTuber 直播、日语学习或日企会议。更新会沿用原设置。停止翻译后点 **场景 → 观看偏好** 可重新设置。桌面版自带八个场景，也可以[单独下载全部 JSON 词表](https://github.com/iroerin/jp-live-translate/releases/download/v0.22.0/JP-Scene-Packs-v0.22.0.zip)。

### 设置「我的主播」

1. 选择 **VTuber 直播**，多选常看社团和主播。只选社团会加载该社团的本机名单，指定成员后只保留该社团中选中的人。按原名、读音或译名搜索，也可手动添加原名。需要更多成员时，点 **联网补全** 读取所选社团的公开名单。
2. 在 **联动与语境** 勾选相关主播。推荐来自内置的部分组合与联动关系，也可以跨社团搜索。联动对象只补充称呼，不触发自动切换。
3. **加载专有语境** 默认关闭，保留姓名和组合。开启后会结合当前主播处理简称、自称和直播用语。铃鸣缀另有游戏报点词表。偏好保存在本机，个人学习仍由单独的开关控制。
4. 只有一位常看主播时默认用该主播。多选时，翻译期间根据定稿的日语自我介绍切换，只匹配常看名单，不读取浏览器或识别声纹。中途进直播、漏听开场或遇到联动时，点主窗口 **自动 · 等待自我介绍** 或当前主播名手动指定。点 **自动判断** 或停止翻译可解除指定。

### 测试游戏直播

在 **场景** 中直接选 **铃鸣缀 · 游戏**。待机时点 **换个例句** 预览八条中日对照。这个场景和「我的主播」中启用了专有语境的铃鸣缀都会暂停识曲，优先处理方位、人数、技能和队友称呼。只有整句都能匹配的短报点才直接出字幕，其余照常翻译。切回其他直播语境时恢复原来的识曲设置。

名字和组合参考 [鈴鳴つづり的官方资料](https://hololive.hololivepro.com/talents/suzuna-tsuzuri/)与[组合介绍](https://hololive.hololivepro.com/special/22482/)。铃鸣缀采用[社区译名](https://holo-clips.com/archives/713078)，可在词表中改写。

### 场景一览

| 场景 | 用途 |
| --- | --- |
| [通用直播](packs/live.json) | 公开版默认。直播术语、游戏杂谈、个人势和其他社团。 |
| [我的主播](packs/vtuber.json) | 跨社团常看名单、联动对象和可选专有语境。 |
| [铃鸣缀 · 游戏](packs/tsuzuri.json) | 固定主播，覆盖无畏契约、怪物猎人、马力欧卡丁车等游戏用语。 |
| [彩虹社](packs/niji.json) | 优先使用常用中文名，没有可靠译名时保留官方名。结合读音、称呼和联动语境辨别主播与组合。 |
| [hololive](packs/holo.json) | 主播、组合、读音和常用昵称。 |
| [VSPO!](packs/vspo.json) | 成员姓名、日语读音和社团名称。 |
| [日语学习](packs/study.json) | 侧重敬语、时态、否定和疑问。主窗口提示常见句型，可配合中日对照字幕。 |
| [日企会议](packs/meeting.json) | 商务礼貌表达、会议纪要、交期和报价等术语。仅允许本地模型或日文识别，不调用在线翻译和识曲。 |

学习和会议会停用歌回辅助，暂停直播口癖的学习与应用。切回直播包会恢复之前的歌回偏好。会议包沿用选定音源，默认只听电脑播放的声音，不会自动加入会议或收录自己的麦克风。轻量翻译模型主要依靠词表和固定译法，大模型还会调整翻译指令。请核对会议中的金额、日期、责任人等重要内容。

### 本场主播与简称

如果从直播中途开始听，在「场景」中选中主播，点「设为本场主播」。停止翻译或切换场景后重置。也可以选中词条，在「简称」里用 | 分开填写常见叫法，点「保存词条」。例如町田ちま的简称可填 ちま|まちた。程序会结合称呼、自我介绍和留言语境判断，重名时优先本场主播。日文原文保留识别结果，个人学习关闭时也能用。

### 更新主播名单

社团包中点 **联网更新名单**。程序只请求对应社团的公开页面，在本机匹配姓名，不把字幕、音频、用户词条或 API 密钥发给名单网站。更新失败时继续使用之前的名单或内置词表。名单仅缓存在当前 Windows 用户的本机目录，不随公开包分发。此操作独立于在线翻译和联网识曲。

- [彩虹社官网](https://www.nijisanji.jp/talents)提供原名和英文名。中文名用[彩虹社 Wiki 中文表记](https://wikiwiki.jp/nijisanji/メンバーデータ一覧/中国語表記)与官网姓名匹配，[组合索引](https://wikiwiki.jp/nijisanji/ユニットページの最終更新日時一覧)只作为候选，出现组合或联动线索时才使用。社区整理的译名和组合可能有误。
- [hololive 官网](https://hololive.hololivepro.com/talents/)和 [VSPO! 官网](https://vspo.jp/member/)用于补充各自的名单。部分日语读音由罗马字推算，昵称和同音词仍可能漏认或误判。
- 开启个人学习后，仅在日常对话中统计匹配到的常见名字，最多 64 个。重复 3 次后可结合其他称呼线索辅助判断简称。清空档案会清除这些计数。个人词表和翻译档案保存在当前账户的加密设置中，独立于公开名单。

### 制作或分享词表

先选对应场景，填写 **日文或识别写法** 和 **指定中文或保留原名**，点 **保存词条**。也可搜索一个名字直接修改。自定义词优先于公开名单。**重置本包** 只会移除当前场景的自定义词。

**导入词表** 接受 UTF-8 JSON，最多 128 KB，每个场景最多 128 条自定义词。导入只合并词条，同名以新值为准，不改变场景功能，不运行第三方代码。**导出自定义** 保存当前场景的自定义词条明文，分享前请检查机密信息。

~~~json
{
  "format": "jp-live-pack/1",
  "title": "示例",
  "terms": [
    ["こめつぶ先生", "米粒老师", "コメツブ先生", "", "name"],
    ["定例会", "例会"],
    ["承知いたしました", "明白了。", "", "", "exact"]
  ]
}
~~~

数组前两项依次为原文和译文。后面三项可选，依次为别名、需要称呼等线索的别名、类型。多个别名用竖线分隔。类型包括普通词 `term`、人名 `name`、组合 `group`、需要上下文的组合 `unit`、整句 `exact` 和学习提示 `hint`。其他场景的提示词不会改变当前翻译风格。

## 日语断句

翻译时，单独切出来的「で」「で。」「で？」不立即送给模型。若主播紧接着说下去，程序会根据上一句的结尾和下一句判断是否承接。离线模式可把附近的常见地点、工具等短词接回原句，例如「学校」＋「で」＋「待ち合わせしよう」。在线模式不会为此额外上传上一句。只有前文像完整陈述、识别出的「で？」后又持续安静时，才会单独显示「然后呢？」。

单独断开的「て」「と」也会跳过。只有一个音的旧自动学习条目会标为「已忽略」，保留原记录和手动指定的译法。已确认字幕保持原样，普通句子不增加等待时间。该处理默认开启，独立于个人学习。仅识别日文、歌声转写和已匹配的歌词保持原有处理方式。

## 笑声、杂音与个人学习

桌面版和插件默认处理非语音片段。连续的明确笑声只出一次 **（笑）**，尽量过滤咳嗽、静音和短促敲击，不送去翻译。边笑边说时保留对白。歌回跟词时优先显示歌词。直播混音、很轻的人声和连续拟声词可能误判。

桌面版底部点 **个人学习 · 关**，勾选 **跨场学习口癖和语气，应用个人译法** 后生效。默认关闭。每个 Windows 账户一份本机档案，所有直播共用。系统播放声也可能混入别的应用，请按需暂停。

- 只用开启后识别并翻译的日常对话定稿，跳过草稿、识别出的歌声、歌词与非语音。自动短语最长 12 个字符，首次见到只暂存在内存。重复且译法一致时记录，出现至少 3 次且译法稳定后优先复用。程序也会统计常见日语句尾，达到 3 次后尝试保留相应语气。
- 可选中短语修正，或填一组日文短语和指定译法，点 **保存译法**。以后整句匹配时直接使用，已显示的定稿保持原样。**忘记选中** 可重置一条，包括句尾。取消勾选会暂停学习和应用。**清空档案** 会删除档案内容、重置统计并关闭学习。
- 最多 96 条，优先保留手动指定的译法。仅将短语、译法、句尾和统计随设置用当前用户的 Windows DPAPI 加密保存，不存录音或整场转写，不上传档案，不修改模型权重。使用在线翻译时，未命中个人译法的原文仍按所选服务处理。档案采用短语复用和语气提示，不识别说话人。

## 四档离线翻译与悬浮字幕

先解压 [Windows x64 主程序](https://github.com/iroerin/jp-live-translate/releases/download/v0.22.0/JP-Live-Translate-v0.22.0-windows-x64.zip)。下面是四个可选下载入口，均不含权重。

| 档位 | 模型与翻译权重大小 | GitHub 下载入口 |
| --- | --- | --- |
| CPU 轻量 | OPUS-MT INT8，约 80 MB | [下载 OPUS](https://github.com/iroerin/jp-live-translate/releases/download/v0.22.0/JP-Model-CPU-Lite-OPUS.exe) |
| CPU 高配 | [混元翻译 1.8B](https://huggingface.co/tencent/HY-MT1.5-1.8B-GGUF)，约 1.1 GB | [下载 HY-MT](https://github.com/iroerin/jp-live-translate/releases/download/v0.22.0/JP-Model-CPU-High-HY-MT.exe) |
| GPU 轻量 | [Qwen3 4B Instruct](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF)，约 2.3 GB | [下载 Qwen3](https://github.com/iroerin/jp-live-translate/releases/download/v0.22.0/JP-Model-GPU-Lite-Qwen3.exe) |
| GPU 高配 | Sakura GalTransl 7B，约 4.3 GB | [下载 Sakura](https://github.com/iroerin/jp-live-translate/releases/download/v0.22.0/JP-Model-GPU-High-Sakura.exe) |

点主窗口的「悬浮字幕设置」即可预览和调整样式。每组上方是译文，下方是对应的日文原文，最多显示 6 组。可分别设置两种文字的字号与颜色、背景色和不透明度，也可隐藏原文、设置自动显示或恢复默认。长句和屏幕放不下的多行会适当缩小。正常退出桌面版会保留设置。

点一下字幕或齿轮展开工具栏，再点一次收起。用 A− 和 A+ 改字号，点「背景」旁的加减号调不透明度，也能切换原文、组数和配色。拖动字幕可以移动位置，拖动工具栏右端的双向箭头可调宽度。锁定后仍能点按解锁，窗口高度随文字自动调整。右键可单独设置日文字号。开启穿透后，请在主窗口的「悬浮字幕设置」中关闭穿透。

主窗口的模型菜单显示当前选择和安装状态，点未安装的模型可进入下载页。

右上角「使用指南」提供快速开始、歌回识曲、场景与隐私和版本更新入口。「检查更新」会按需访问 GitHub 最新正式版，检测到新版可在浏览器下载。更新前请退出应用，解压后保留原来的 models 文件夹。

稳定字幕只显示定稿，实时草稿会在句尾修订。

在「模型与 API」里切换或下载离线模型。默认 CPU 轻量使用 OPUS-MT，CPU 高配使用混元翻译，GPU 轻量使用 Qwen3 4B，GPU 高配使用 Sakura 7B。GPU 模式需要 NVIDIA 显卡和支持 CUDA 12.4 的驱动。显存不足时 Qwen3 暂停，Sakura 可在已安装 CPU 推理组件时回退。打开应用不会预加载大模型。

GitHub 发布页也提供四个 JP-Model 开头的入口。先打开同一版本的日语同传，再运行所需入口，确认后即可下载。程序从模型原站和 GitHub 获取文件，核对 SHA-256，支持 GGUF 与推理组件的断点续传。首次还需下载共享的语音模型和运行库。

## 在线 API

选择服务商，核对地址，填写模型 ID 和 API Key。请以各平台控制台中的可用模型为准。点「测试连接」会发送一句固定日语，可能按量收费。「保存并使用」会把待译文字交给此服务，「仅保存」可保留本地翻译并单独使用 AI 辅助识曲。默认不发送唱词来推测歌名。

支持 DeepSeek、OpenAI、通义千问、智谱、Kimi、豆包、硅基流动、Gemini、Claude、OpenRouter、Ollama 及自定义 OpenAI Chat Completions 或 Anthropic Messages 兼容地址。远程接口必须使用 HTTPS，本机回环地址可用 HTTP。不要在网址里放密钥。配置用当前 Windows 账户加密保存在 %LOCALAPPDATA%\JP-Live-Translate，可在设置中逐个删除。

## 歌回辅助

主窗口在「歌回辅助」右侧点开菜单，直播翻唱推荐选「网易云 · 翻唱」。新安装默认只在本机检测歌声。正常退出会记住选择。联网模式在检测到连续歌声后自动识曲，也可以点「识曲一次」。未命中会换一段重试，期间照常翻译。

- 前一句聊天声较响时，程序会单独分析随后变轻的声音，结合连续歌声和音高变化判断开唱。只调整本机分析音量。轻唱连续出现后也能按唱词检索。前奏或间奏中有人讲话时继续同传，静音和纯伴奏不强行出字。
- 快速唱念会结合节奏和连续人声判断。识别结果与时间轴分句不一致时，在本机最多合并四个相邻片段核对。可从「查歌词」搜索任意曲名，再从候选中选择版本。
- 开唱后的前 30 秒优先识别。网易云最快在积累 6 秒有效唱段后开始核对，未命中时会换段重试。前奏清晰时可利用开唱前的音乐，立体声会尝试提取左右声道的差异，单声道会尝试保留重复出现的声音。原混音仍用于转写。伴奏命中后需由混音、唱词或报出的歌名进一步确认。30 秒是目标，受曲库、网络、混音和翻唱版本影响，不能保证每次命中。证据不足时保留候选并继续同传。
- 联网识曲仅向所选服务发送混音与伴奏的指纹，不发送录音。额外的伴奏核对最多三轮，锁定歌曲后停止。仅本机模式不联网识曲。
- 网易云 · 翻唱先尝试指纹。未命中时，程序在本机挑选最近的日文唱词，用网易云歌词检索找歌，每次最多两条，每条不超过 18 个字，间隔至少 20 秒。没有可用分句时会复用本机语音模型补听最近 5 秒。系统混音可能夹入其他应用的声音。该模式的识曲只使用网易云，不会调用 AI 猜歌，也不上传录音。翻译服务仍由你单独选择。
- 唱词明确对上时直接锁定。同一曲目的现场版、不同编曲版等会一起核对歌名，时间轴保留各自的版本。网易云模式下，首选有混音或唱词依据但还不够确定时，先按首选滚动，显示「试跟」和剩余秒数。单独的伴奏命中仍需其他线索。
- 网易云翻唱模式试跟最长 24 秒，指纹模式最长 12 秒。试跟期间最多再查两次混音指纹，翻唱模式可在原有间隔后再查一次唱词。有更可靠的结果时最多自动纠正一次，确认或倒计时结束就锁定。重复出现同一个候选不会重置进度。
- 试跟时可点「提前锁定或更换歌曲」选择当前曲目，网页端可直接点「锁定」。手动选歌、校时或从首句开始也会结束自动纠错。起点不明时按开唱时间估算。
- 自动锁定或手动选定歌曲后，显示「已锁定 · 校时中」。歌词继续滚动，程序用本机识别的字词时间核对正在唱的句子。遇到重复副歌时，会结合前后句判断段落。这一步只检查已选歌词，不联网，也不会换歌。
- 通常在锁定后 20 秒内核对，前奏较长时最多延长 20 秒。确认后显示「已锁定 · 已对齐」，最多自动调整一次。偏差小于 0.3 秒时维持原进度。如果无法确定位置，会沿用原时间轴。之后按收到的音频时长继续滚动。
- 需要手动调整时，每点一次可提前或推迟 0.5 秒或 1 秒，可以连续点击。中间数字显示手动偏移。字幕出现太晚就点「提前」，太早就点「推迟」。「归零」恢复本次定位，「从首句」从第一句重新开始。手动校时或从首句开始会停止本次自动校准。
- 认错歌时，在候选里换歌或换版本。也可以输入歌名点「查歌词」或导入 UTF-8 的 LRC。当前歌词会一直滚动到你选中新版本。锁定期间不再自动发指纹或检索唱词。
- 完整演唱按曲库给出的时长结束。时长缺失或与歌词冲突时，依次参考 LRC 的长度、结尾空白时间戳，最后才按末句后 8 秒估算。只唱一段后开始持续说话，会提前回到杂谈。识别出结束语并有说话声时会更快切换。想立即结束可点「回到杂谈」，下一首仍会自动检测。
- 网易云 · 指纹接收本机生成的 6 秒音频指纹。命中后优先按歌曲编号查找日文和中文时间轴。
- Shazam 接收音频指纹，LRCLIB 按歌名和歌手查词。
- 各渠道独立，不自动切换。联网模式可能用主播明确报出的曲名查词，不上传原始音频。识曲为非官方接入，可能受地区、曲库或服务变更影响。

翻唱、变调或清唱不保证识别成功。在「网易云 · 指纹」及 Shazam 模式中，可以另外勾选 API 设置里的「翻唱辅助」，允许指纹未命中时将最多三句唱词文字交给 AI 推测歌名。AI 推荐的歌名还需本机核对唱词。双语歌词可直接显示中文，日文歌词用所选引擎翻译。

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

[Ameya-Clips](https://github.com/alprazolam-odv/Ameya-Clips) 区分歌声、伴奏和说话。[CoverHunter](https://github.com/Liu-Feng-deeplearning/CoverHunter) 研究跨版本歌曲检索。本程序复用本机声音分类器和已选曲库，没有打包参考录音或这两个项目的模型。[Simul-Subtitle](https://github.com/KorenKrita/simul-subtitle) 的点按展开、拖动和锁定交互为悬浮字幕提供了设计参考。

## 开发和验证

在 Windows x64 上准备 Node.js 24、pnpm、带 pip 的 Python 3 和 .NET Framework 4.8。PowerShell 中运行以下命令。

~~~powershell
pnpm install --frozen-lockfile
node tests/captioning-test.mjs
node tests/sound-filter.mjs
node tests/speech-context.mjs
node tests/scenes-test.mjs
node tests/tsuzuri-test.mjs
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
.\desktop\package.ps1
~~~

打包脚本从上游准备 Node.js、嵌入版 Python、固定版本的推理依赖和 NAudio。网易云指纹编码器来自 [ncm-audio-recognize 1.4.0](https://github.com/akinazuki/NeteaseCloudMusic-Audio-Recognize)。准备脚本会校验压缩包和两个运行文件。插件单独安装时也请运行 `desktop/prepare.ps1`。`node tests/netease-test.mjs` 使用随机噪声和模拟接口，增加 `--probe` 可将一次随机噪声指纹发给网易云测试连通性。用系统 C# 编译器构建窗口、系统音频采集与资源监控程序，按白名单生成 ZIP 和 SHA-256 文件。第三方运行组件说明见 [desktop/notices](desktop/notices)。

浏览器测试需要 Playwright、Chrome 和本地测试用日语语音。可用 JP_TEST_PLAYWRIGHT 指定 Playwright 路径，JP_TEST_WAV 指向自备的 16 kHz 单声道 PCM16 WAV。安装上述五组模型后，用 `node tests/standalone-check.mjs .` 测试 Chrome 备用路径，附加 `--source` 可以测试只显示日文。测试用虚拟流，不会请求真实桌面或用户标签页。

安装模型并提供本地语音后，运行 `node tests/desktop-profiles.mjs` 测试桌面控制、个人译法、API 和隐私边界。可将 JP_TEST_EVENTS 指向只含一阵笑声与短促敲击的 16 kHz 单声道 PCM16 WAV，再运行 `node tests/sound-filter.mjs` 测试完整的音频与字幕流程。用 `powershell.exe -STA -File tests/overlay-test.ps1` 测试悬浮窗行数。

硬件测试 `node tests/native-session.mjs --play-sample` 会在默认设备实际播放自备的日语语音并测试回环、定稿、自动悬浮与内存释放，请只在没有其他声音且方便播放时运行。
