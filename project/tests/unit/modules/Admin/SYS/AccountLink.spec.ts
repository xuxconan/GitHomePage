// SYS 账户新建页关联员工（D12-S4）：待办下拉（accountLinkRequests）/ 选中自动回填姓名手机号 /
// 提交带 employeeId（未选不带）/ 未选时保持旧行为。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";

import Create from "@/modules/Admin/modules/SYS/modules/Account/views/Create.vue";
import AccountController from "@/modules/Admin/modules/SYS/modules/Account/controller";
import { useToasts } from "@/modules/Admin/components/Toast/toast";

import type { AccountLinkRow, Role } from "@/modules/Admin/modules/Server/core";

vi.mock("@/modules/Admin/modules/SYS/modules/Account/apis", () => ({
  QueryAccounts: vi.fn(),
  QueryRoles: vi.fn(),
  QueryAccountLinkRequests: vi.fn(),
  CreateUser: vi.fn(),
  UpdateUser: vi.fn(),
  ResetUserPassword: vi.fn(),
  RevealUserPassword: vi.fn(),
  DeleteUser: vi.fn(),
}));
vi.mock("@/modules/Admin/modules/Login/apis", () => ({ CurrentUser: vi.fn(() => null) }));

import * as apis from "@/modules/Admin/modules/SYS/modules/Account/apis";

const T0 = 1_700_000_000_000;
const ROLE: Role = { id: "role-mes-operator", name: "MES 操作员", level: 1, permissions: [], dataScope: "own", deleted: false, createdAt: T0, updatedAt: T0 };
const PENDING: AccountLinkRow = {
  id: "AL-0001", employeeId: "EE-0019", employeeName: "新工人", employeeNo: "EMP197001010019",
  phone: "13900003333", positionId: "POS-08", positionName: "一线操作工", deptName: "制造部", createdAt: T0,
};

function resetModel(): void {
  const c = AccountController.Inst;
  c.Accounts = [];
  c.Roles = [];
  c.PendingLinks = [];
  c.LinkedEmployeeId = "";
  c.Username = "";
  c.DisplayName = "";
  c.Phone = "";
  c.Password = "";
  c.RoleIds = [];
  c.Submitting = false;
  c.CreateError = "";
  c.Loading = false;
  c.Acting = false;
  c.Error = "";
}

async function mountCreate(): Promise<{ wrapper: ReturnType<typeof mount>; router: ReturnType<typeof createRouter> }> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/admin/sys/account/create", name: "sys-account-create", component: Create },
      { path: "/admin/sys/account/list", name: "sys-account-list", component: { template: "<div />" } },
    ],
  });
  await router.push("/admin/sys/account/create");
  await router.isReady();
  const wrapper = mount(Create, { global: { plugins: [router], stubs: { teleport: true } } });
  await flushPromises();
  return { wrapper, router };
}

describe("SYS 账户新建页关联员工（D12）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apis.QueryAccounts).mockResolvedValue({ code: 0, data: [] });
    vi.mocked(apis.QueryRoles).mockResolvedValue({ code: 0, data: [ROLE] });
    vi.mocked(apis.QueryAccountLinkRequests).mockResolvedValue({ code: 0, data: [PENDING] });
    vi.mocked(apis.CreateUser).mockResolvedValue({ code: 0, data: { id: "U-012" } });
    vi.mocked(apis.UpdateUser).mockResolvedValue({ code: 0, data: { id: "U-012" } });
    useToasts().items.length = 0;
    resetModel();
  });

  it("待办下拉出现；选中自动回填姓名/手机号；提交带 employeeId", async () => {
    const { wrapper, router } = await mountCreate();
    const select = wrapper.find('select[aria-label="关联员工"]');
    expect(select.exists()).toBe(true);
    const options = select.findAll("option").map((o) => o.text());
    expect(options).toEqual(["不关联", "新工人（EMP197001010019 · 一线操作工）"]);

    await select.setValue("EE-0019");
    await flushPromises();
    expect((wrapper.find('input[aria-label="姓名"]').element as HTMLInputElement).value).toBe("新工人");
    expect((wrapper.find('input[aria-label="手机号"]').element as HTMLInputElement).value).toBe("13900003333");

    await wrapper.find('input[aria-label="账号"]').setValue("xinren");
    await wrapper.find('input[aria-label="初始密码"]').setValue("123456");
    await wrapper.find(".sys-account__role input").setValue(true);
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    expect(vi.mocked(apis.CreateUser)).toHaveBeenCalledWith({
      username: "xinren",
      password: "123456",
      displayName: "新工人",
      phone: "13900003333",
      roleIds: ["role-mes-operator"],
      employeeId: "EE-0019",
    });
    expect(router.currentRoute.value.name).toBe("sys-account-list");
    wrapper.unmount();
  });

  it("不选择关联员工：提交不带 employeeId（保持旧行为）", async () => {
    const { wrapper } = await mountCreate();
    await wrapper.find('input[aria-label="账号"]').setValue("plainuser");
    await wrapper.find('input[aria-label="姓名"]').setValue("普通账户");
    await wrapper.find('input[aria-label="手机号"]').setValue("13900008888");
    await wrapper.find('input[aria-label="初始密码"]').setValue("123456");
    await wrapper.find(".doc-create__submit").trigger("click");
    await flushPromises();
    const args = vi.mocked(apis.CreateUser).mock.calls[0]![0] as unknown as Record<string, unknown>;
    expect(args).toMatchObject({ username: "plainuser", displayName: "普通账户", phone: "13900008888" });
    expect("employeeId" in args).toBe(false);
    wrapper.unmount();
  });
});
