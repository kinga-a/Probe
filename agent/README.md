# EdgeProbe Agent

Rust 主机指标采集 Agent。第一版支持 Linux 指标：

- CPU 使用率
- 内存与 Swap
- 最大文件系统磁盘用量
- 网卡收发速率
- Load Average
- 运行时间
- 主机名、系统和架构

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
