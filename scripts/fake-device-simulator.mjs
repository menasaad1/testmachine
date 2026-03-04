import { randomUUID } from "node:crypto";
import mqtt from "mqtt";

function env(name, fallback = "") {
  const value = process.env[name];
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  return fallback;
}

function envInt(name, fallback) {
  const raw = env(name, String(fallback));
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function envFloat(name, fallback) {
  const raw = env(name, String(fallback));
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function envBool(name, fallback) {
  const raw = env(name, fallback ? "true" : "false").toLowerCase();
  if (raw === "true" || raw === "1" || raw === "yes") {
    return true;
  }
  if (raw === "false" || raw === "0" || raw === "no") {
    return false;
  }
  return fallback;
}

const cfg = {
  machineUuid: env("LOCAL_MACHINE_UUID", "00000000-0000-0000-0000-000000000001"),
  mqttUrl: env("SIM_MQTT_URL", "mqtt://localhost:1883"),
  mqttUsername: env("SIM_MQTT_USERNAME", env("MQTT_INGEST_USERNAME", "backend_service")),
  mqttPassword: env("SIM_MQTT_PASSWORD", env("MQTT_INGEST_PASSWORD", "change_me")),
  telemetryIntervalSec: Math.max(1, envInt("SIM_TELEMETRY_INTERVAL_SEC", 10)),
  statusIntervalSec: Math.max(1, envInt("SIM_STATUS_INTERVAL_SEC", 15)),
  offlineCycleSec: Math.max(0, envInt("SIM_OFFLINE_CYCLE_SEC", 0)),
  offlineDurationSec: Math.max(5, envInt("SIM_OFFLINE_DURATION_SEC", 30)),
  spoolEnabled: envBool("SIM_SPOOL_ENABLED", true),
  spoolMaxEvents: Math.max(10, envInt("SIM_SPOOL_MAX_EVENTS", 500)),
  rebootIntervalSec: Math.max(0, envInt("SIM_REBOOT_INTERVAL_SEC", 0)),
  batteryStartMv: Math.max(3000, envInt("SIM_BATTERY_START_MV", 4100)),
  batteryMinMv: Math.max(2800, envInt("SIM_BATTERY_MIN_MV", 3400)),
  batteryDrainPerTick: Math.max(0, envInt("SIM_BATTERY_DRAIN_MV_PER_TICK", 2)),
  otaApplyDelaySec: Math.max(1, envInt("SIM_OTA_APPLY_DELAY_SEC", 8)),
  otaFail: envBool("SIM_OTA_FAIL", false),
  fwVersion: env("SIM_FW_VERSION", "local-sim-1.0.0"),
  startLat: envFloat("SIM_START_LAT", 30.0444),
  startLon: envFloat("SIM_START_LON", 31.2357),
  startStock: Math.max(0, envInt("SIM_START_STOCK_CURRENT", 150))
};

const topics = {
  telemetry: `v2/machines/${cfg.machineUuid}/telemetry`,
  status: `v2/machines/${cfg.machineUuid}/status`,
  cmd: `v2/machines/${cfg.machineUuid}/cmd`
};

let client;
let connected = false;
let offlineMode = false;
let offlineUntilTs = 0;
let seq = 0;
let lat = cfg.startLat;
let lon = cfg.startLon;
let batteryMv = cfg.batteryStartMv;
let stockCurrent = cfg.startStock;
let dispenseCounterTotal = 0;
let keepAwake = false;
let lowBatteryFaultSent = false;

const spool = [];
const timers = [];

function nowIso() {
  return new Date().toISOString();
}

function rssi() {
  return -65 - Math.floor(Math.random() * 18);
}

function nextGps() {
  lat += (Math.random() - 0.5) * 0.00035;
  lon += (Math.random() - 0.5) * 0.00035;
  return {
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    accuracy_m: Number((5 + Math.random() * 20).toFixed(1)),
    fix_ts: nowIso()
  };
}

function buildTelemetry(eventType, extra = {}) {
  return {
    schema_ver: "v2",
    event_id: randomUUID(),
    event_ts: nowIso(),
    seq: ++seq,
    event_type: eventType,
    fw_version: cfg.fwVersion,
    battery_mv: batteryMv,
    rssi: rssi(),
    stock_current: stockCurrent,
    dispense_counter_total: dispenseCounterTotal,
    gps: nextGps(),
    net: {
      attached: !offlineMode,
      rat: "LTE",
      operator: "local-sim"
    },
    ...extra
  };
}

function buildStatus() {
  return {
    schema_ver: "v2",
    event_id: randomUUID(),
    event_ts: nowIso(),
    machine_uuid: cfg.machineUuid,
    state: offlineMode ? "offline" : "online",
    battery_mv: batteryMv,
    fw_version: cfg.fwVersion,
    keep_awake: keepAwake
  };
}

function enqueuePacket(packet) {
  if (!cfg.spoolEnabled) {
    return;
  }
  if (spool.length >= cfg.spoolMaxEvents) {
    spool.shift();
  }
  spool.push(packet);
}

function publishPacket(packet) {
  if (!client || !connected || offlineMode) {
    enqueuePacket(packet);
    return;
  }

  client.publish(packet.topic, packet.payload, { qos: packet.qos }, (error) => {
    if (error) {
      console.error(`[sim] publish error on ${packet.topic}:`, error.message);
      enqueuePacket(packet);
    }
  });
}

function publishJson(topic, payload, qos = 1) {
  const packet = {
    topic,
    payload: JSON.stringify(payload),
    qos
  };
  publishPacket(packet);
}

function flushSpool() {
  if (!client || !connected || offlineMode || spool.length === 0) {
    return;
  }
  console.log(`[sim] flushing ${spool.length} spooled events`);
  while (spool.length > 0) {
    const packet = spool.shift();
    publishPacket(packet);
  }
}

function publishAck(cmdId, status) {
  publishJson(
    topics.telemetry,
    buildTelemetry("CMD_ACK", {
      cmd_id: cmdId,
      cmd_ack: {
        cmd_id: cmdId,
        status
      }
    })
  );
}

function publishFault(code, message) {
  publishJson(
    topics.telemetry,
    buildTelemetry("FAULT", {
      diag: {
        fault_code: code,
        reset_reason: message
      },
      errors: [{ code, message }]
    })
  );
}

function publishBoot(reason) {
  publishJson(
    topics.telemetry,
    buildTelemetry("BOOT", {
      diag: {
        reset_reason: reason
      }
    })
  );
}

function handleCommand(rawPayload) {
  let cmd;
  try {
    cmd = JSON.parse(rawPayload);
  } catch {
    console.warn("[sim] ignored invalid JSON command payload");
    return;
  }

  const cmdId = typeof cmd?.cmd_id === "string" ? cmd.cmd_id : "";
  const schemaOk =
    cmd &&
    cmd.schema_ver === "v2" &&
    typeof cmd.cmd_id === "string" &&
    typeof cmd.cmd_type === "string" &&
    typeof cmd.issued_at === "string" &&
    typeof cmd.expires_at === "string" &&
    typeof cmd.params === "object" &&
    cmd.params !== null;

  if (!schemaOk) {
    if (cmdId) {
      publishAck(cmdId, "INVALID_SCHEMA");
    }
    return;
  }

  const expiresAtMs = Date.parse(cmd.expires_at);
  if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
    publishAck(cmdId, "EXPIRED");
    return;
  }

  const params = cmd.params;
  switch (cmd.cmd_type) {
    case "PING":
      publishAck(cmdId, "OK");
      break;
    case "REFILL_SET":
      if (!Number.isInteger(params.stock_current) || params.stock_current < 0) {
        publishAck(cmdId, "INVALID_SCHEMA");
        return;
      }
      stockCurrent = params.stock_current;
      publishAck(cmdId, "OK");
      break;
    case "RESET_COUNTER":
      dispenseCounterTotal = 0;
      publishAck(cmdId, "OK");
      break;
    case "SET_KEEP_AWAKE":
      if (typeof params.enabled !== "boolean") {
        publishAck(cmdId, "INVALID_SCHEMA");
        return;
      }
      keepAwake = params.enabled;
      publishAck(cmdId, "OK");
      break;
    case "OTA_CHECK":
      publishAck(cmdId, "OK");
      break;
    case "OTA_APPLY":
      publishAck(cmdId, "OTA_APPLYING");
      setTimeout(() => {
        if (cfg.otaFail) {
          publishAck(cmdId, "OTA_APPLY_FAILED");
          publishFault("OTA_VERIFY_FAILED", "simulated OTA failure");
          return;
        }
        publishBoot("ota_apply_mock");
        publishAck(cmdId, "OK");
      }, cfg.otaApplyDelaySec * 1000);
      break;
    default:
      publishAck(cmdId, "UNSUPPORTED");
      break;
  }
}

function startClient() {
  if (client || offlineMode) {
    return;
  }

  client = mqtt.connect(cfg.mqttUrl, {
    username: cfg.mqttUsername,
    password: cfg.mqttPassword,
    clientId: `local-sim-${cfg.machineUuid}-${Math.floor(Math.random() * 10000)}`,
    reconnectPeriod: 2000,
    clean: true
  });

  client.on("connect", () => {
    connected = true;
    console.log(`[sim] connected to ${cfg.mqttUrl}`);
    client.subscribe(topics.cmd, { qos: 1 }, (error) => {
      if (error) {
        console.error("[sim] subscribe failed:", error.message);
        return;
      }
      console.log(`[sim] subscribed: ${topics.cmd}`);
      flushSpool();
    });
  });

  client.on("message", (topic, payload) => {
    if (topic !== topics.cmd) {
      return;
    }
    handleCommand(payload.toString("utf-8"));
  });

  client.on("reconnect", () => {
    console.log("[sim] reconnecting mqtt...");
  });

  client.on("close", () => {
    connected = false;
    if (!offlineMode) {
      console.log("[sim] mqtt disconnected");
    }
  });

  client.on("error", (error) => {
    console.error("[sim] mqtt error:", error.message);
  });
}

function stopClient() {
  if (!client) {
    return;
  }
  const current = client;
  client = undefined;
  connected = false;
  current.removeAllListeners();
  current.end(true);
}

function enterOffline(reason) {
  if (offlineMode) {
    return;
  }
  offlineMode = true;
  offlineUntilTs = Date.now() + cfg.offlineDurationSec * 1000;
  console.log(`[sim] offline scenario started (${reason}) for ${cfg.offlineDurationSec}s`);
  stopClient();
  publishJson(topics.status, buildStatus());
}

function exitOffline() {
  if (!offlineMode) {
    return;
  }
  offlineMode = false;
  offlineUntilTs = 0;
  console.log("[sim] back online, reconnecting...");
  startClient();
}

function telemetryTick() {
  if (batteryMv > cfg.batteryMinMv) {
    batteryMv = Math.max(cfg.batteryMinMv, batteryMv - cfg.batteryDrainPerTick);
  }

  if (batteryMv <= cfg.batteryMinMv && !lowBatteryFaultSent) {
    lowBatteryFaultSent = true;
    publishFault("LOW_BATTERY", "battery reached configured minimum");
  }

  publishJson(topics.telemetry, buildTelemetry("HEARTBEAT"));
}

function statusTick() {
  publishJson(topics.status, buildStatus());
}

function startTimers() {
  timers.push(setInterval(telemetryTick, cfg.telemetryIntervalSec * 1000));
  timers.push(setInterval(statusTick, cfg.statusIntervalSec * 1000));

  if (cfg.offlineCycleSec > 0) {
    timers.push(
      setInterval(() => {
        if (!offlineMode) {
          enterOffline("scheduled-cycle");
        }
      }, cfg.offlineCycleSec * 1000)
    );

    timers.push(
      setInterval(() => {
        if (offlineMode && Date.now() >= offlineUntilTs) {
          exitOffline();
        }
      }, 1000)
    );
  }

  if (cfg.rebootIntervalSec > 0) {
    timers.push(
      setInterval(() => {
        publishBoot("scheduled-reboot");
      }, cfg.rebootIntervalSec * 1000)
    );
  }
}

function stopTimers() {
  for (const timer of timers) {
    clearInterval(timer);
  }
  timers.length = 0;
}

function shutdown() {
  stopTimers();
  stopClient();
  console.log("[sim] stopped");
  process.exit(0);
}

console.log(
  JSON.stringify(
    {
      machine_uuid: cfg.machineUuid,
      mqtt_url: cfg.mqttUrl,
      telemetry_topic: topics.telemetry,
      status_topic: topics.status,
      command_topic: topics.cmd,
      telemetry_interval_sec: cfg.telemetryIntervalSec,
      status_interval_sec: cfg.statusIntervalSec,
      offline_cycle_sec: cfg.offlineCycleSec,
      offline_duration_sec: cfg.offlineDurationSec,
      spool_enabled: cfg.spoolEnabled,
      reboot_interval_sec: cfg.rebootIntervalSec,
      ota_fail: cfg.otaFail
    },
    null,
    2
  )
);

startClient();
startTimers();
publishBoot("simulator-start");
telemetryTick();
statusTick();

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
