use std::thread;
use std::time::{Duration, Instant};

use clap::Parser;
use serde::Serialize;
use sysinfo::{Disks, Networks, System};

#[derive(Parser, Debug)]
#[command(name = "edgeprobe-agent", version, about = "EdgeProbe host reporter")]
struct Args {
    /// EdgeProbe server URL, for example https://probe.example.com
    #[arg(long, env = "EDGEPROBE_ENDPOINT")]
    endpoint: String,

    /// Per-server agent token generated in the admin panel
    #[arg(long, env = "EDGEPROBE_TOKEN")]
    token: String,

    /// Report interval in seconds
    #[arg(long, env = "EDGEPROBE_INTERVAL", default_value_t = 60)]
    interval: u64,

    /// Skip TLS certificate verification (diagnostics only)
    #[arg(long, env = "EDGEPROBE_INSECURE", default_value_t = false)]
    insecure: bool,
}

#[derive(Serialize)]
struct HostInfo {
    hostname: Option<String>,
    os: Option<String>,
    arch: Option<String>,
    kernel: Option<String>,
    cpu_model: Option<String>,
    cpu_cores: Option<usize>,
}

#[derive(Serialize)]
struct DiskInfo {
    name: Option<String>,
    mount_point: Option<String>,
    file_system: Option<String>,
    total_bytes: u64,
    available_bytes: u64,
}

#[derive(Serialize)]
struct Metrics {
    cpu_percent: f32,
    memory_percent: f64,
    memory_used_bytes: u64,
    memory_total_bytes: u64,
    swap_used_bytes: u64,
    disk_percent: Option<f64>,
    disk_used_bytes: Option<u64>,
    disk_total_bytes: Option<u64>,
    net_rx_bps: Option<f64>,
    net_tx_bps: Option<f64>,
    load_1: f64,
    load_5: f64,
    load_15: f64,
    uptime_seconds: u64,
    disks: Vec<DiskInfo>,
}

#[derive(Serialize)]
struct Report {
    timestamp: i64,
    agent_version: &'static str,
    host: HostInfo,
    metrics: Metrics,
}

fn root_disk_usage(disks: &Disks) -> (Option<f64>, Option<u64>, Option<u64>) {
    let mut best: Option<&sysinfo::Disk> = None;
    for disk in disks.list() {
        if disk.total_space() == 0 {
            continue;
        }
        if best.map_or(true, |current| disk.total_space() > current.total_space()) {
            best = Some(disk);
        }
    }

    match best {
        Some(disk) => {
            let total = disk.total_space();
            let available = disk.available_space();
            let used = total.saturating_sub(available);
            let percent = if total > 0 {
                used as f64 / total as f64 * 100.0
            } else {
                0.0
            };
            (Some(percent), Some(used), Some(total))
        }
        None => (None, None, None),
    }
}

fn disk_details(disks: &Disks) -> Vec<DiskInfo> {
    let mut result: Vec<DiskInfo> = disks
        .list()
        .iter()
        .filter(|disk| {
            let fs = disk.file_system().to_string_lossy().to_ascii_lowercase();
            disk.total_space() >= 1024 * 1024 * 1024
                && !matches!(fs.as_str(), "tmpfs" | "devtmpfs" | "squashfs" | "iso9660")
        })
        .map(|disk| DiskInfo {
            name: Some(disk.name().to_string_lossy().to_string()),
            mount_point: Some(disk.mount_point().to_string_lossy().to_string()),
            file_system: Some(disk.file_system().to_string_lossy().to_string()),
            total_bytes: disk.total_space(),
            available_bytes: disk.available_space(),
        })
        .collect();

    result.sort_by(|a, b| b.total_bytes.cmp(&a.total_bytes));
    result.truncate(16);
    result
}

fn main() -> anyhow::Result<()> {
    let args = Args::parse();
    let endpoint = format!("{}/api/agent/report", args.endpoint.trim_end_matches('/'));
    let interval = Duration::from_secs(args.interval.clamp(10, 3600));

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .danger_accept_invalid_certs(args.insecure)
        .user_agent(concat!("edgeprobe-agent/", env!("CARGO_PKG_VERSION")))
        .build()?;

    let mut sys = System::new_all();
    let mut networks = Networks::new_with_refreshed_list();
    let mut disks = Disks::new_with_refreshed_list();

    let mut last_network_at = Instant::now();
    let mut last_rx = networks.iter().map(|(_, n)| n.received()).sum::<u64>();
    let mut last_tx = networks.iter().map(|(_, n)| n.transmitted()).sum::<u64>();

    println!("EdgeProbe agent started. Reporting every {}s to {}", args.interval, endpoint);

    loop {
        thread::sleep(interval);

        sys.refresh_cpu_all();
        sys.refresh_memory();
        networks.refresh(true);
        disks.refresh(true);

        let now = Instant::now();
        let elapsed = now.duration_since(last_network_at).as_secs_f64().max(0.001);
        let rx = networks.iter().map(|(_, n)| n.received()).sum::<u64>();
        let tx = networks.iter().map(|(_, n)| n.transmitted()).sum::<u64>();

        let rx_bps = rx.saturating_sub(last_rx) as f64 / elapsed;
        let tx_bps = tx.saturating_sub(last_tx) as f64 / elapsed;
        last_rx = rx;
        last_tx = tx;
        last_network_at = now;

        let memory_total = sys.total_memory();
        let memory_used = sys.used_memory();
        let memory_percent = if memory_total > 0 {
            memory_used as f64 / memory_total as f64 * 100.0
        } else {
            0.0
        };

        let (disk_percent, disk_used, disk_total) = root_disk_usage(&disks);
        let load = System::load_average();

        let report = Report {
            timestamp: chrono_like_now(),
            agent_version: env!("CARGO_PKG_VERSION"),
            host: HostInfo {
                hostname: System::host_name(),
                os: System::os_version().or_else(|| Some(System::name().unwrap_or_default())),
                arch: Some(std::env::consts::ARCH.to_string()),
                kernel: System::kernel_version(),
                cpu_model: sys.cpus().first().map(|cpu| cpu.brand().to_string()),
                cpu_cores: Some(sys.cpus().len()),
            },
            metrics: Metrics {
                cpu_percent: sys.global_cpu_usage(),
                memory_percent,
                memory_used_bytes: memory_used,
                memory_total_bytes: memory_total,
                swap_used_bytes: sys.used_swap(),
                disk_percent,
                disk_used_bytes: disk_used,
                disk_total_bytes: disk_total,
                net_rx_bps: Some(rx_bps),
                net_tx_bps: Some(tx_bps),
                load_1: load.one,
                load_5: load.five,
                load_15: load.fifteen,
                uptime_seconds: System::uptime(),
                disks: disk_details(&disks),
            },
        };

        match client
            .post(&endpoint)
            .bearer_auth(&args.token)
            .json(&report)
            .send()
        {
            Ok(response) if response.status().is_success() => {
                println!("report ok");
            }
            Ok(response) => {
                let status = response.status();
                let text = response.text().unwrap_or_default();
                eprintln!("report failed: HTTP {status} {}", text.chars().take(300).collect::<String>());
            }
            Err(error) => eprintln!("report error: {error}"),
        }
    }
}

fn chrono_like_now() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
