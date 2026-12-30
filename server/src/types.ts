export type AppVariables = {
  adminId: string;
  username: string;
};

export type DiskInfo = {
  name?: string;
  mount_point?: string;
  file_system?: string;
  total_bytes?: number;
  available_bytes?: number;
};

export type MetricInput = {
  cpu_percent?: number;
  memory_percent?: number;
  memory_used_bytes?: number;
  memory_total_bytes?: number;
  swap_used_bytes?: number;
  disk_percent?: number;
  disk_used_bytes?: number;
  disk_total_bytes?: number;
  net_rx_bps?: number;
  net_tx_bps?: number;
  load_1?: number;
  load_5?: number;
  load_15?: number;
  uptime_seconds?: number;
  disks?: DiskInfo[];
};
