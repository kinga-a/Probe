# EdgeProbe Agent

Rust 主机指标采集 Agent。第一版支持 Linux 指标：

- CPU 使用率
- 内存与 Swap
- 最大文件系统磁盘用量
- 网卡收发速率
- Load Average
- 运行时间
- 主机名、系统和架构

## 下载预编译版本

`agent-v0.3.1` 起提供 Linux x86_64（glibc 2.35+）预编译包：

```bash
curl -L -o edgeprobe-agent.tar.gz \
  https://github.com/kinga-a/Probe/releases/download/agent-v0.3.1/edgeprobe-agent-v0.3.1-linux-x86_64.tar.gz

tar -xzf edgeprobe-agent.tar.gz
cd edgeprobe-agent-v0.3.1-linux-x86_64
./edgeprobe-agent --version
```

也可在 GitHub Releases 页面下载 `.sha256` 校验文件。推送 `agent-v*` 标签时，GitHub Actions 会自动编译并发布对应版本。

## 编译

```bash
cargo build --release
```

## 运行

```bash
./target/release/edgeprobe-agent \
  --endpoint "http://127.0.0.1:8787" \
  --token "eps_xxx" \
  --interval 60
```

参数也可通过 `EDGEPROBE_ENDPOINT`、`EDGEPROBE_TOKEN`、`EDGEPROBE_INTERVAL` 环境变量提供。

`--insecure` 仅用于自签名证书排查，不建议长期使用。
