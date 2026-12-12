// 权限查询页（D7，d7-hrm-pages.md §4.5，只读）：按系统分段渲染 / 类别与系统筛选 / 三类计数 / 超管专属与依赖权限列。
// mock apis 层（目录是服务端数据），controller 走真实实例——分段与筛选是真实逻辑。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import type { DOMWrapper } from "@vue/test-utils";

import List from "@/modules/Admin/modules/HRM/modules/Permission/views/List.vue";
import PermissionController from "@/modules/Admin/modules/HRM/modules/Permission/controller";

import type { PermissionDef } from "@/modules/Admin/modules/Server/core";

/** 精简权限目录（形状同服务端 PERMISSION_CATALOG：扁平数组 + parent，顺序即树的先序）——
 *  四个系统各一段，覆盖管理类、超管专属、跨树枝依赖 */
function def(
  code: string,
  name: string,
  parent: string | null,
  kind: PermissionDef["kind"],
  extra: Partial<PermissionDef> = {},
): PermissionDef {
  return { code, name, parent, kind, management: false, superadminOnly: false, dependsOn: [], ...extra };
}

const MOCK_PERMISSIONS: PermissionDef[] = [
  def("menu:erp", "ERP 系统", null, "menu"),
  def("menu:erp-purchase", "采购管理", "menu:erp", "menu", { dependsOn: ["po:list"] }),
  def("po:list", "采购单列表", "menu:erp-purchase", "page"),
  def("po:create", "新建采购单", "menu:erp-purchase", "api"),
  def("menu:mes", "MES 系统", null, "menu"),
  def("menu:mes-workorder", "工单管理", "menu:mes", "menu", { dependsOn: ["wo:list"] }),
  def("wo:list", "工单列表", "menu:mes-workorder", "page"),
  def("wo:create", "新建工单", "menu:mes-workorder", "api"),
  def("menu:plm", "PLM 系统", null, "menu"),
  def("menu:plm-eco", "变更管理", "menu:plm", "menu", { dependsOn: ["eco:list"] }),
  def("eco:list", "变更单列表", "menu:plm-eco", "page"),
  def("menu:hrm", "HRM 系统", null, "menu"),
  def("menu:hrm-account", "账户管理", "menu:hrm", "menu", { management: true, dependsOn: ["user:list", "role:list"] }),
  def("user:list", "账户列表", "menu:hrm-account", "page", { management: true }),
  def("menu:hrm-role", "角色管理", "menu:hrm", "menu", { management: true, dependsOn: ["role:list", "permission:list"] }),
  def("role:list", "角色列表", "menu:hrm-role", "page", { management: true }),
  def("menu:hrm-permission", "权限管理", "menu:hrm", "menu", { superadminOnly: true, dependsOn: ["permission:list"] }),
  def("permission:list", "权限查询", "menu:hrm-permission", "page"),
  def("sys:reset", "重置演示数据", "menu:hrm", "api", { superadminOnly: true }),
];

vi.mock("@/modules/Admin/modules/HRM/modules/Permission/apis", () => ({
  QueryPermissions: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/HRM/modules/Permission/apis";

function restubApis(): void {
  vi.mocked(apis.QueryPermissions).mockResolvedValue({ code: 0, data: MOCK_PERMISSIONS });
}

function resetModel(): void {
  const c = PermissionController.Inst;
  c.Permissions = [];
  c.Loading = false;
  c.Error = "";
  c.FilterKind = "";
  c.FilterSystem = "";
}

type Wrapper = Awaited<ReturnType<typeof mountList>>;

async function mountList(attach = false) {
  // attach：高亮滚动定位用 document.querySelector 查目标行（决议 20），须挂在 document 上才能命中
  const wrapper = attach ? mount(List, { attachTo: document.body }) : mount(List);
  await flushPromises();
  return wrapper;
}

const segmentTitles = (wrapper: Wrapper) =>
  wrapper.findAll(".hrm-perm__segment-title").map((t) => t.text());

/** 行内各单元格文本（去掉空白）：权限点 / 类别 / 上级 / 依赖权限 / 标记 */
const cells = (row: DOMWrapper<Element>) =>
  row.findAll(".data-table__td").map((td) => td.text().replace(/\s+/g, ""));

const rowOf = (wrapper: Wrapper, code: string) =>
  wrapper.findAll(".data-table__row").find((r) => r.text().includes(`（${code}）`))!;

describe("权限查询页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restubApis();
    resetModel();
  });

  it("按系统分段渲染：段标题 = 系统菜单点，段内保持目录先序（返回顺序即树的先序）", async () => {
    const wrapper = await mountList();
    expect(segmentTitles(wrapper)).toEqual([
      "ERP 系统（menu:erp）",
      "MES 系统（menu:mes）",
      "PLM 系统（menu:plm）",
      "HRM 系统（menu:hrm）",
    ]);
    const segments = wrapper.findAll(".hrm-perm__segment");
    expect(segments.map((s) => s.findAll(".data-table__row").length)).toEqual([4, 4, 3, 8]);
    // 段内逐行：系统 → 业务域 → 权限点，"名称（编码）"
    expect(segments[0]!.findAll(".data-table__row").map((r) => cells(r)[0])).toEqual([
      "ERP系统（menu:erp）",
      "采购管理（menu:erp-purchase）",
      "采购单列表（po:list）",
      "新建采购单（po:create）",
    ]);
    wrapper.unmount();
  });

  it("StatCard：权限点总数 / 接口操作点 / 页面访问点 / 菜单结构点", async () => {
    const wrapper = await mountList();
    const stats = wrapper.findAll(".stat-card").map((c) => c.text().replace(/\s+/g, ""));
    expect(stats).toEqual(["权限点总数19", "接口操作点3", "页面访问点6", "菜单结构点10"]);
    wrapper.unmount();
  });

  it("类别筛选：接口操作点 / 页面访问点 / 菜单结构点（即时生效）", async () => {
    const wrapper = await mountList();
    const kindSelect = wrapper.findAll(".filter-bar__select")[0]!;
    expect(kindSelect.findAll("option").map((o) => o.text())).toEqual(["全部", "接口操作点", "页面访问点", "菜单结构点"]);

    await kindSelect.setValue("page");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(6);
    expect(wrapper.findAll(".data-table__row").every((r) => r.text().includes("页面访问点"))).toBe(true);

    await kindSelect.setValue("api");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(3);
    expect(wrapper.findAll(".data-table__row").every((r) => r.text().includes("接口操作点"))).toBe(true);

    await kindSelect.setValue("menu");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(10);
    await kindSelect.setValue("");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(19);
    wrapper.unmount();
  });

  it("系统筛选：选项 = 系统菜单点；与类别叠加；无符合行时给出提示", async () => {
    const wrapper = await mountList();
    const selects = wrapper.findAll(".filter-bar__select");
    const kindSelect = selects[0]!;
    const systemSelect = selects[1]!;
    expect(systemSelect.findAll("option").map((o) => o.text())).toEqual(["全部", "ERP 系统", "MES 系统", "PLM 系统", "HRM 系统"]);

    await systemSelect.setValue("menu:hrm");
    expect(segmentTitles(wrapper)).toEqual(["HRM 系统（menu:hrm）"]);
    expect(wrapper.findAll(".data-table__row")).toHaveLength(8);

    // 叠加类别：HRM 段内只有"重置演示数据"是接口操作点
    await kindSelect.setValue("api");
    expect(wrapper.findAll(".data-table__row")).toHaveLength(1);
    expect(wrapper.find(".data-table__row").text()).toContain("重置演示数据（sys:reset）");

    // PLM 系统没有接口操作点：整段不出，给出提示
    await systemSelect.setValue("menu:plm");
    expect(segmentTitles(wrapper)).toEqual([]);
    expect(wrapper.find(".hrm-perm__empty").text()).toBe("没有符合条件的权限点");
    wrapper.unmount();
  });

  it("超管专属与依赖权限列：标记 / 依赖权限名称；上级列；无内容显示 —", async () => {
    const wrapper = await mountList();
    expect(cells(rowOf(wrapper, "menu:hrm-permission"))).toEqual([
      "权限管理（menu:hrm-permission）", "菜单结构点", "HRM系统", "权限查询", "超管专属",
    ]);
    expect(cells(rowOf(wrapper, "sys:reset"))).toEqual([
      "重置演示数据（sys:reset）", "接口操作点", "HRM系统", "—", "超管专属",
    ]);
    expect(cells(rowOf(wrapper, "user:list"))).toEqual([
      "账户列表（user:list）", "页面访问点", "账户管理", "—", "管理类",
    ]);
    // 跨树枝依赖：角色管理依赖角色列表与权限查询（后者在超管专属的菜单组下）
    expect(cells(rowOf(wrapper, "menu:hrm-role"))).toEqual([
      "角色管理（menu:hrm-role）", "菜单结构点", "HRM系统", "角色列表、权限查询", "管理类",
    ]);
    expect(cells(rowOf(wrapper, "menu:erp-purchase"))).toEqual([
      "采购管理（menu:erp-purchase）", "菜单结构点", "ERP系统", "采购单列表", "—",
    ]);
    expect(cells(rowOf(wrapper, "menu:erp"))).toEqual(["ERP系统（menu:erp）", "菜单结构点", "—", "—", "—"]); // 系统菜单点没有上级
    wrapper.unmount();
  });

  it("只读：无抽屉、无操作区、无新建入口（依赖权限链接是查看辅助，不是操作按钮）", async () => {
    const wrapper = await mountList();
    await wrapper.findAll(".data-table__row")[0]!.trigger("click");
    expect(wrapper.find(".detail-drawer").exists()).toBe(false);
    expect(wrapper.find(".doc-list__ops").exists()).toBe(false);
    expect(wrapper.find(".doc-list__new").exists()).toBe(false);
    expect(wrapper.find(".form-dialog").exists()).toBe(false);
    expect(wrapper.findAll(".hrm-perm__dep-link").length).toBeGreaterThan(0); // 依赖链接存在（决议 20）
    wrapper.unmount();
  });

  it("依赖权限超链接（决议 20）：点击 → 目标行高亮并滚动定位；点击页面其它位置取消", async () => {
    const scrollSpy = vi.fn(); // jsdom 没有 scrollIntoView：直接注入 stub（测完删除）
    (Element.prototype as unknown as Record<string, unknown>).scrollIntoView = scrollSpy;
    const wrapper = await mountList(true);
    // 跨树枝依赖：角色管理行的依赖"权限查询"（其树上级是超管专属的权限管理组，同段不同位置）
    const link = rowOf(wrapper, "menu:hrm-role").findAll(".hrm-perm__dep-link").find((b) => b.text() === "权限查询")!;
    await link.trigger("click");
    await flushPromises();
    const highlighted = wrapper.findAll(".data-table__row.is-highlighted");
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0]!.text()).toContain("权限查询（permission:list）");
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    // 再点同一链接：重新定位（高亮不变）；点击页面其它位置：取消高亮
    await link.trigger("click");
    await flushPromises();
    expect(wrapper.findAll(".data-table__row.is-highlighted")).toHaveLength(1);
    expect(scrollSpy).toHaveBeenCalledTimes(2);
    document.body.click();
    await flushPromises();
    expect(wrapper.findAll(".data-table__row.is-highlighted")).toHaveLength(0);
    expect(scrollSpy).toHaveBeenCalledTimes(2); // 取消不触发滚动
    wrapper.unmount();
    delete (Element.prototype as unknown as Record<string, unknown>).scrollIntoView;
  });

  it("查询失败（1001 无权限）：错误条取 ERROR_MESSAGES 文案", async () => {
    vi.mocked(apis.QueryPermissions).mockResolvedValue({ code: 1001 });
    const wrapper = await mountList();
    expect(wrapper.find(".doc-list__error").text()).toBe("登录已失效或无权限");
    expect(wrapper.find(".hrm-perm__empty").text()).toBe("暂无权限目录数据");
    wrapper.unmount();
  });
});
