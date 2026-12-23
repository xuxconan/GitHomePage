// 运货单列表 controller 单测（d9 G4b）：快照装载/错误文案/状态映射/Reset。只读列表无命令面（用户裁决不做取消）。
// apis 层整体 vi.mock（绕开真实加密管线）；轮询计时器归视图层（List.vue），不入 controller 单测。
import { beforeEach, describe, expect, it, vi } from "vitest";

import ShipmentController, { SHIPMENT_STATUS_META } from "@/modules/Admin/modules/GIS/modules/Shipment/controller";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import type { Shipment } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/GIS/modules/Shipment/apis", () => ({
  QueryShipments: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/GIS/modules/Shipment/apis";

function makeShipment(id: string, overrides: Partial<Shipment> = {}): Shipment {
  return {
    id,
    poId: id.replace("SH", "PO"),
    supplier: "华东原料",
    shipFrom: { text: "庐州市庐阳区工业南路 45 号", lng: 117.25, lat: 31.89 },
    createdBy: "U-001",
    route: { points: [[0, 0], [0.1, 0]], totalKm: 11.1 },
    status: "in_transit",
    departedAt: 0,
    progressKm: 5,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function resetModel(): void {
  const c = ShipmentController.Inst;
  c.Shipments = [];
  c.Loading = false;
  c.Error = "";
}

describe("运货单列表 controller（d9 G4b）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetModel();
  });

  it("LoadShipments：快照落 Model；查询失败置错误文案且不落数据", async () => {
    const shipments = [makeShipment("SH-1")];
    vi.mocked(apis.QueryShipments).mockResolvedValue({ code: 0, data: shipments });
    const c = ShipmentController.Inst;
    await c.LoadShipments();
    expect(c.Shipments).toEqual(shipments);
    expect(c.Error).toBe("");
    expect(c.Loading).toBe(false);

    vi.mocked(apis.QueryShipments).mockResolvedValue({ code: ERROR_CODE.FORBIDDEN, data: undefined });
    await c.LoadShipments();
    expect(c.Error).toBe("登录已失效或无权限");
    expect(c.Shipments).toEqual(shipments); // 失败保留上次快照（不闪空列表）
  });

  it("StatusMetaOf/StatusLabelOf：三态受控映射（SHIPMENT_STATUS_META 单一映射处）", () => {
    const c = ShipmentController.Inst;
    expect(c.StatusMetaOf("in_transit")).toEqual({ label: "运输中", type: "primary" });
    expect(c.StatusMetaOf("arrived")).toEqual({ label: "已到达", type: "success" });
    expect(c.StatusMetaOf("completed")).toEqual({ label: "已完成", type: "info" });
    expect(c.StatusLabelOf("in_transit")).toBe("运输中");
    expect(SHIPMENT_STATUS_META.in_transit.label).toBe("运输中");
  });

  it("Reset：全量归零（会话清理链登记项）", () => {
    const c = ShipmentController.Inst;
    c.Shipments = [makeShipment("SH-1")];
    c.Error = "x";
    c.Reset();
    expect(c.Shipments).toEqual([]);
    expect(c.Error).toBe("");
    expect(c.Loading).toBe(false);
  });
});
