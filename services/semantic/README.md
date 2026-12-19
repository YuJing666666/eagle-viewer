# 本地语义服务

Studio 与推理进程共用 Unix socket。推理进程不需要访问外网、Magpie 凭据或原生素材库。不要公开 socket 或挂载到其他服务。

## 独立部署

使用 Python 3.12，在独立环境安装 requirements.txt。推理进程与 Studio 使用相同 UID。生产环境可在独立容器运行，关闭网络，限制 CPU 和内存，模型目录只读，缓存目录可写。

将 [Chinese-CLIP ViT-B/16 ONNX](https://huggingface.co/zihuv/chinese-clip-vit-base-patch16-onnx/tree/8001064569c647b9d9ae7756872ba8c334753d91) 的三个文件放在 CLIP_MODELS 目录。核对 SHA-256 后再启动。

| 文件 | SHA-256 |
|---|---|
| text.onnx | 6d8de6ba498ae2c944ec2b578371c1b3e9dd5a9a991dd4f7dabc16b8111c6f4d |
| visual.onnx | 303f72307943b7ef5e478ac0f8a5686bdfc62847b8b331e32e89fe223ffcfe35 |
| vocab.txt | 45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c |

从仓库根目录运行以下命令。CLIP_CACHE 必须映射到 Studio 的日志目录下的 semantic 子目录。

```bash
export CLIP_MODELS=/assets
export CLIP_CACHE=/cache
OPENBLAS_NUM_THREADS=1 python services/semantic/worker.py
```

先启动推理进程，再启动 Studio。socket 权限为 0600。如果推理进程稍晚就绪，可以在语义搜索中点击更新向量。EAGLE_VISUAL_PRELOAD=0 会同时关闭 Studio 启动时的视觉和语义预加载。

## 缓存与验证

- 每库使用独立缓存目录。切换模型、分词器或图像预处理时另建目录，保留旧目录用于回退。SQLite 存储素材 ID、版本与 512 维向量，仍需按私人数据保护。
- 仅当前可见且版本匹配的素材参与检索。版本取修改时间、大小、宽高。隐藏或删除的旧向量不会自动物理清除。
- 中文描述使用 WordPiece，输入最多 52 个 token。图像与文本均归一化。混合查询使用 70% 图像与 30% 文本，结果按余弦相似度排序，最多 240 张。分值不表示置信概率。
- 每批最多四张图片，批间主动等待 650 毫秒。初次建立时可搜索已完成部分。暂停在当前批次结束后生效，重启会复用已提交批次。新增或修改素材后点击更新向量。
- 用样例库检查中文描述、图片与混合检索。确认不启用 Magpie 时也能返回结果。外部模型仅由用户点击分析后调用。
