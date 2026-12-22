// 虚拟地理常量（d9 GIS 物流动线）：工厂收货点全局唯一——所有采购单的目的地恒定，不上单据冗余；
// 供应商侧发货地址见种子 suppliers 字典（随单快照）。坐标语义 = 虚构地名 + 真实经纬度（江浙沪一带散布，
// d9 若用 Leaflet + 真实离线底图可直接落点；换自定义底图也只改投影映射）。
import type { GeoAddress } from "./types";

/** 工厂原料仓收货点（d9 GIS 动线终点）：庐州 = 虚构市名（取合肥古称），坐标沿合肥市区 */
export const FACTORY_ADDRESS: GeoAddress = {
  text: "庐州经济技术开发区智造大道 1 号（原料仓收货点）",
  lng: 117.28,
  lat: 31.86,
};
