# 宿主兼容要求

本插件 0.5.1 为开发预览。开发基线为 Shinsekai main `2f6c3665a`（2.8.0），另加配套宿主扩展；该基线的原始 main 不能直接运行完整插件。仅将版本号填写为 2.8.0 不代表已满足要求。

| 宿主能力 | 插件用途 |
| --- | --- |
| `register.document_store()` | 题库、学习进度、偏好与完成记录 |
| `register.blob_store()` | 分块保存并读取已核验音频副本 |
| `register.unit_of_work()` | 音频与题库、完成状态与归档原子提交 |
| `ShinsekaiHost.openWindow()` 及独立插件窗口 | 从聊天选择页打开、复用学习窗口 |
| `FrontendPageContribution.show_in_plugin_detail` | 配置页留在插件管理，运行页面不增加入口 |
| `BeforeChatContext.learning_guidance_locale` 及三语 Prompt catalog | 原聊天中的角色陪学规则 |

插件只通过 SDK 使用这些能力，宿主实现不复制进插件业务目录。正式上架前需先让 SDK 扩展进入可供用户下载的宿主版本，再声明并实测最低兼容版本。

## 本地测试

使用含以上扩展的宿主 Python 环境，并设置 `PYTHONPATH` 指向该宿主源码根目录，然后在本仓库根目录运行：

```text
python -m pytest tests -q -o addopts=
node --test tests/*.test.js
```

Python 测试使用真实 SDK 契约及宿主内存／SQLite 测试存储，需要 `requirements-dev.txt` 中的测试依赖。缺少 SDK 时应修复测试环境，不将契约测试跳过或伪造通过。

## 正式发布前

- 在干净的官方桌面运行时中验证依赖安装、插件启用、升级及卸载行为。
- 在注册流程中核对安装目录与推导入口；本地推荐目录为 `plugins/cet_listening/`。
- 保持 `plugin_id = studio.shinsekai.cet-listening` 稳定，以保留已有预览用户的数据归属。
- 真实模型、TTS、语音输入、Windows 文件夹选择、MP3 解码与重启恢复仍需人工验证。
