describe("MqttService.publishCommand", () => {
  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  async function buildService(mqttV1Enabled: boolean) {
    const publish = jest.fn(
      (_topic: string, _payload: string, _options: unknown, callback?: (error?: Error) => void) => {
        callback?.();
      }
    );
    const client = {
      publish,
      on: jest.fn(),
      once: jest.fn(),
      end: jest.fn()
    };

    jest.doMock("@/config/env", () => ({
      env: {
        MQTT_URL: "mqtt://localhost:1883",
        MQTT_INGEST_USERNAME: "ingest",
        MQTT_INGEST_PASSWORD: "ingest_pw",
        MQTT_COMMAND_USERNAME: "command",
        MQTT_COMMAND_PASSWORD: "command_pw",
        MQTT_CLIENT_ID_API: "client_api",
        MQTT_CLIENT_ID_WORKER: "client_worker",
        MQTT_V1_CMD_ENABLED: mqttV1Enabled
      }
    }));
    jest.doMock("mqtt", () => ({
      __esModule: true,
      default: {
        connect: jest.fn(() => client)
      }
    }));

    const { MqttService } = await import("./mqtt.service");
    return {
      service: new MqttService(),
      publish
    };
  }

  it("publishes v2 and v1 when MQTT_V1_CMD_ENABLED=true", async () => {
    const { service, publish } = await buildService(true);
    await service.publishCommand("machine-1", { test: true });

    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[0][0]).toBe("v2/machines/machine-1/cmd");
    expect(publish.mock.calls[1][0]).toBe("v1/machines/machine-1/cmd");
  });

  it("publishes only v2 when MQTT_V1_CMD_ENABLED=false", async () => {
    const { service, publish } = await buildService(false);
    await service.publishCommand("machine-1", { test: true });

    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][0]).toBe("v2/machines/machine-1/cmd");
  });
});
