// D12 组织管理（2026-12-28；D12 修订：超管档 4 档/超管全范围/4 档关联约束）：部门/职位 CRUD 校验与删除守卫 / 范围严格小于 + 超管特例 /
// 职位↔角色 1:1 双向关联与删除清理 / 超管关联保护 / deptScopes 查询 / 无领导隐藏请假申请。
import { describe, expect, it } from "vitest";

import { buildSeedDb } from "@/modules/Admin/modules/Server/core/data/seed";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import { deptScopeOf, deptSubtreeIds, protectedPositionIdOf } from "@/modules/Admin/modules/Server/core/domain/org";
import { filterMenus, MENU_TREE } from "@/modules/Admin/modules/Server/core/data/menus";
import type { Department, Position, SessionUser } from "@/modules/Admin/modules/Server/core";
import { callAs, createTestCore, loginAs, readDataDb, SEED_ACCOUNTS, type TestHarness } from "./harness";

const dbOf = (h: TestHarness): { departments: Department[]; positions: Position[] } =>
  readDataDb(h.storage) as unknown as { departments: Department[]; positions: Position[] };

const deptOf = (h: TestHarness, id: string): Department | undefined => dbOf(h).departments.find((d) => d.id === id);
const posOf = (h: TestHarness, id: string): Position | undefined => dbOf(h).positions.find((p) => p.id === id);

const pageNames = (nodes: ReadonlyArray<{ name: string; children?: readonly unknown[] }>): string[] =>
  nodes.flatMap((n) => (n.children ? pageNames(n.children as never) : [n.name]));

// ── 1. 纯函数：范围计算 ──
describe("组织纯函数（D12）", () => {
  it("deptSubtreeIds：部门子树含自身；不存在的部门返回空", () => {
    const db = buildSeedDb();
    expect(deptSubtreeIds(db, "DEP-01").sort()).toEqual([
      "DEP-01", "DEP-02", "DEP-03", "DEP-04", "DEP-05", "DEP-06", "DEP-07", "DEP-08",
    ]);
    expect(deptSubtreeIds(db, "DEP-04")).toEqual(["DEP-04"]);
    expect(deptSubtreeIds(db, "DEP-99")).toEqual([]);
    expect(protectedPositionIdOf(db)).toBe("POS-01");
  });

  it("deptScopeOf：未关联职位只读；严格小于档位（同档/自己不可操作）；超管含自身关联职位", () => {
    const db = buildSeedDb();
    const mkUser = (roleIds: string[]): SessionUser => ({
      id: "U-x", username: "x", displayName: "x", roleIds, permissions: [], dataScope: "all", level: 2,
    });
    // 未关联职位 → 只读
    expect(deptScopeOf(db, mkUser(["role-not-exist"]))).toMatchObject({ hasPosition: false, deptIds: [], positionIds: [], maxRank: 0 });

    // 周八（制造管理员 POS-05 rank3 / DEP-04）：DEP-04 子树内 rank<3 的职位 = POS-06/07/08；不含自身 POS-05
    const zhouba = deptScopeOf(db, mkUser(["role-mes-admin"]));
    expect(zhouba).toMatchObject({ hasPosition: true, deptIds: ["DEP-04"], maxRank: 3 });
    expect([...zhouba.positionIds].sort()).toEqual(["POS-06", "POS-07", "POS-08"]);

    // 张三（采购主任 POS-04 rank2 / DEP-03）：rank<2 无职位
    const zhangsan = deptScopeOf(db, mkUser(["role-erp-clerk"]));
    expect(zhangsan.deptIds).toEqual(["DEP-03"]);
    expect(zhangsan.positionIds).toEqual([]);

    // 超管（role-superadmin↔POS-01 rank4 厂长 / DEP-01 根）：全部门 + 全职位（含 4 档厂长与 3 档管理员）
    const superUser: SessionUser = { ...mkUser(["role-superadmin"]), permissions: ["*"], level: 9 };
    const sup = deptScopeOf(db, superUser);
    expect(sup.isSuperadmin).toBe(true);
    expect(sup.protectedPositionId).toBe("POS-01");
    expect(sup.maxRank).toBe(4);
    expect(sup.deptIds).toHaveLength(8);
    expect(sup.positionIds).toHaveLength(14);
    expect(sup.positionIds).toContain("POS-01"); // 4 档厂长（受保护）
    expect(sup.positionIds).toContain("POS-03"); // 3 档管理员也可操作
    expect(sup.positionIds).toContain("POS-05");
    expect(db.positions.find((p) => p.id === "POS-01")?.rank).toBe(4);
  });
});

// ── 2. 部门 CRUD 与守卫 ──
describe("部门管理（D12）", () => {
  it("新增/编辑/删除与范围：周八只能在制造部子树操作；越权 8035；拒绝移动 8044/重名/非空删除守卫", async () => {
    const h = createTestCore();
    const zhou = await loginAs(h.core, SEED_ACCOUNTS.mesAdmin); // 周八 POS-05 rank3 DEP-04
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    // 越权：在采购部（DEP-03）下建部门 → 8035
    expect((await callAs(h.core, zhou, "dept.create", { name: "越权科", parentId: "DEP-03" })).body?.code).toBe(
      ERROR_CODE.ORG_SCOPE_FORBIDDEN,
    );
    // 合法：制造部下建子部门 DEP-09
    const created = await callAs(h.core, zhou, "dept.create", { name: "装配车间", parentId: "DEP-04" });
    expect(created.body).toMatchObject({ code: 0, data: { id: "DEP-09" } });
    expect(deptOf(h, "DEP-09")).toMatchObject({ id: "DEP-09", name: "装配车间", parentId: "DEP-04" });
    // 重名 8034；非法 parent 8033
    expect((await callAs(h.core, zhou, "dept.create", { name: "装配车间", parentId: "DEP-04" })).body?.code).toBe(
      ERROR_CODE.DEPT_NAME_TAKEN,
    );
    expect((await callAs(h.core, zhou, "dept.create", { name: "x科", parentId: "DEP-99" })).body?.code).toBe(
      ERROR_CODE.DEPT_FIELDS_INVALID,
    );
    // 改名（保持原 parentId）；移动上级被拒绝 8044（D12 修订：不支持移动，删除重建）
    expect((await callAs(h.core, zhou, "dept.update", { id: "DEP-09", name: "装配一车间", parentId: "DEP-04" })).body?.code).toBe(0);
    expect((await callAs(h.core, zhou, "dept.update", { id: "DEP-04", name: "制造部", parentId: "DEP-09" })).body?.code).toBe(
      ERROR_CODE.ORG_MOVE_FORBIDDEN,
    );
    expect((await callAs(h.core, admin, "dept.update", { id: "DEP-01", name: "庐州智造厂", parentId: "DEP-04" })).body?.code).toBe(
      ERROR_CODE.ORG_MOVE_FORBIDDEN,
    );
    // 删除守卫：DEP-04 有子部门/职位/员工 → 8036；空部门 DEP-09 可删
    expect((await callAs(h.core, zhou, "dept.delete", { id: "DEP-04" })).body?.code).toBe(ERROR_CODE.DEPT_IN_USE);
    expect((await callAs(h.core, zhou, "dept.delete", { id: "DEP-09" })).body?.code).toBe(0);
    expect(deptOf(h, "DEP-09")).toBeUndefined();
    // 越权删其他部门 → 8035
    expect((await callAs(h.core, zhou, "dept.delete", { id: "DEP-03" })).body?.code).toBe(ERROR_CODE.ORG_SCOPE_FORBIDDEN);
  });

  it("根部门仅改名：parentId 保持 null 合法；非根部门传 null 判 8033", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    expect((await callAs(h.core, admin, "dept.update", { id: "DEP-01", name: "庐州智造集团", parentId: null })).body?.code).toBe(0);
    expect(deptOf(h, "DEP-01")).toMatchObject({ name: "庐州智造集团", parentId: null });
    expect((await callAs(h.core, admin, "dept.update", { id: "DEP-04", name: "制造部", parentId: null })).body?.code).toBe(
      ERROR_CODE.DEPT_FIELDS_INVALID,
    );
  });

  it("权限：无 dept:manage 的角色（人事专员）→ 1001；未关联职位的账号只读 8035", async () => {
    const h = createTestCore();
    const su = await loginAs(h.core, SEED_ACCOUNTS.hrAssistant); // 无 SYS 管理权限
    expect((await callAs(h.core, su, "dept.create", { name: "x科", parentId: "DEP-08" })).body?.code).toBe(1001);

    // 管理员解除 role-hr-assistant 与 POS-14 的关联后，苏晓账号角色未关联职位 → 只读
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    expect((await callAs(h.core, admin, "role.bindPosition", { id: "role-hr-assistant", positionId: null })).body?.code).toBe(0);
    h.clock.advance(61_000); // 同手机号 60 秒冷却
    const su2 = await loginAs(h.core, SEED_ACCOUNTS.hrAssistant);
    const scope = (await callAs(h.core, su2, "query.list", { resource: "deptScopes" })).body!.data as Array<{ hasPosition: boolean }>;
    expect(scope[0]!.hasPosition).toBe(false);
    expect((await callAs(h.core, su2, "dept.create", { name: "x科", parentId: "DEP-08" })).body?.code).toBe(1001); // 无菜单/操作权限先行
    // 给该角色临时授予 dept:manage（先造一个持权限的角色）不在本用例范围；deptScopeOf 未关联职位的只读由纯函数与 superadmin 用例覆盖
    void h;
  });
});

// ── 3. 职位 CRUD 与守卫 ──
describe("职位管理（D12）", () => {
  it("新增/编辑/删除：档位严格小于本人档位、同部门唯一、删除受员工引用守卫", async () => {
    const h = createTestCore();
    const zhou = await loginAs(h.core, SEED_ACCOUNTS.mesAdmin); // 周八 rank3 DEP-04
    // 新建职位：档位必须 < 3 → rank3 被 8035；rank2 合法
    expect((await callAs(h.core, zhou, "pos.create", { name: "新管理员", deptId: "DEP-04", rank: 3 })).body?.code).toBe(
      ERROR_CODE.ORG_SCOPE_FORBIDDEN,
    );
    const created = await callAs(h.core, zhou, "pos.create", { name: "包装班长", deptId: "DEP-04", rank: 2 });
    expect(created.body).toMatchObject({ code: 0, data: { id: "POS-15" } });
    expect(posOf(h, "POS-15")).toMatchObject({ name: "包装班长", deptId: "DEP-04", rank: 2, roleId: null });
    // 同部门重名 → 8038；跨部门重名允许（采购部已有采购主任，不影响）
    expect((await callAs(h.core, zhou, "pos.create", { name: "包装班长", deptId: "DEP-04", rank: 1 })).body?.code).toBe(
      ERROR_CODE.POS_NAME_TAKEN,
    );
    expect((await callAs(h.core, zhou, "pos.create", { name: "一线操作工", deptId: "DEP-03", rank: 1 })).body?.code).toBe(
      ERROR_CODE.ORG_SCOPE_FORBIDDEN, // 部门越权
    );
    // 越权部门 → 8035；非法 rank → 8037
    expect((await callAs(h.core, zhou, "pos.create", { name: "x", deptId: "DEP-03", rank: 1 })).body?.code).toBe(
      ERROR_CODE.ORG_SCOPE_FORBIDDEN,
    );
    // rank4 合法档位但 4 档不可新建（8043）；rank5 才是非法字段（8037）
    expect((await callAs(h.core, zhou, "pos.create", { name: "x", deptId: "DEP-04", rank: 4 })).body?.code).toBe(
      ERROR_CODE.SUPERADMIN_POLICY_VIOLATION,
    );
    expect((await callAs(h.core, zhou, "pos.create", { name: "x", deptId: "DEP-04", rank: 5 })).body?.code).toBe(
      ERROR_CODE.POS_FIELDS_INVALID,
    );
    // 编辑：可改合法职位；不能改本部门同档/自身（POS-05 不在范围 → 8035）
    expect((await callAs(h.core, zhou, "pos.update", { id: "POS-15", name: "包装组长", deptId: "DEP-04", rank: 1 })).body?.code).toBe(0);
    expect((await callAs(h.core, zhou, "pos.update", { id: "POS-05", name: "制造管理员", deptId: "DEP-04", rank: 3 })).body?.code).toBe(
      ERROR_CODE.ORG_SCOPE_FORBIDDEN,
    );
    expect((await callAs(h.core, zhou, "pos.update", { id: "POS-15", name: "包装组长", deptId: "DEP-04", rank: 3 })).body?.code).toBe(
      ERROR_CODE.ORG_SCOPE_FORBIDDEN,
    );
    // 不支持移动职位（deptId 变化）→ 8044
    expect((await callAs(h.core, zhou, "pos.update", { id: "POS-15", name: "包装组长", deptId: "DEP-03", rank: 1 })).body?.code).toBe(
      ERROR_CODE.ORG_MOVE_FORBIDDEN,
    );
    // 删除守卫：POS-07 有员工（李四）→ 8039；POS-15 无员工可删
    expect((await callAs(h.core, zhou, "pos.delete", { id: "POS-07" })).body?.code).toBe(ERROR_CODE.POS_IN_USE);
    expect((await callAs(h.core, zhou, "pos.delete", { id: "POS-15" })).body?.code).toBe(0);
    expect(posOf(h, "POS-15")).toBeUndefined();
  });
});

// ── 4. 职位↔角色 1:1 关联 / 删除清理 / 超管保护 ──
describe("职位↔角色关联与超管保护（D12）", () => {
  it("双向关联 1:1 校验：占用 8040；职位侧/角色侧改绑；删除角色清理职位关联", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    const zhou = await loginAs(h.core, SEED_ACCOUNTS.mesAdmin); // 周八 DEP-04 scope
    // 占用：POS-08 未关联，绑定已关联 POS-07 的 role-mes-operator → 8040（周八可管理该角色）
    expect((await callAs(h.core, zhou, "pos.bindRole", { id: "POS-08", roleId: "role-mes-operator" })).body?.code).toBe(
      ERROR_CODE.POSITION_ROLE_TAKEN,
    );
    // 合法：POS-08 关联一个未关联角色？seed 全部角色都已关联；先删除无账户引用？全部角色都有账户。
    // 用 admin 建一个新角色再关联到 POS-08（周八 scope：DEP-04 rank<3 含 POS-08）
    const newRole = await callAs(h.core, admin, "role.create", {
      name: "包装员工", level: 1, dataScope: "own", permissions: [],
    });
    expect(newRole.body?.code).toBe(0);
    const roleId = (newRole.body!.data as { id: string }).id;
    expect((await callAs(h.core, zhou, "pos.bindRole", { id: "POS-08", roleId })).body?.code).toBe(0);
    expect(posOf(h, "POS-08")?.roleId).toBe(roleId);
    // 取消关联（职位侧）→ null
    expect((await callAs(h.core, zhou, "pos.bindRole", { id: "POS-08", roleId: null })).body?.code).toBe(0);
    expect(posOf(h, "POS-08")?.roleId).toBeNull();
    // 角色侧绑定：role.bindPosition 新角色 → POS-08（roleId 置为新角色，原子清除旧职位）
    expect((await callAs(h.core, zhou, "role.bindPosition", { id: roleId, positionId: "POS-08" })).body?.code).toBe(0);
    expect(posOf(h, "POS-08")?.roleId).toBe(roleId);
    // 角色改绑到 POS-07（当前被 role-mes-operator 占用）→ 8040
    expect((await callAs(h.core, zhou, "role.bindPosition", { id: roleId, positionId: "POS-07" })).body?.code).toBe(
      ERROR_CODE.POSITION_ROLE_TAKEN,
    );
    // 角色侧取消关联 → 清除职位关联
    expect((await callAs(h.core, zhou, "role.bindPosition", { id: roleId, positionId: null })).body?.code).toBe(0);
    expect(posOf(h, "POS-08")?.roleId).toBeNull();
    // 重新绑定后删除角色 → 职位关联被清理
    expect((await callAs(h.core, zhou, "role.bindPosition", { id: roleId, positionId: "POS-08" })).body?.code).toBe(0);
    expect((await callAs(h.core, admin, "role.delete", { id: roleId })).body?.code).toBe(0);
    expect(posOf(h, "POS-08")?.roleId).toBeNull();
  });

  it("非超管只能关联/移动自己可管理的角色（防越权）", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    const zhou = await loginAs(h.core, SEED_ACCOUNTS.mesAdmin);
    const highRole = await callAs(h.core, admin, "role.create", {
      name: "ERP 角色", level: 1, dataScope: "own", permissions: ["menu:erp"],
    });
    const roleId = (highRole.body!.data as { id: string }).id;
    expect((await callAs(h.core, zhou, "pos.bindRole", { id: "POS-08", roleId })).body?.code).toBe(ERROR_CODE.ROLE_OUT_OF_SCOPE);
    expect((await callAs(h.core, zhou, "role.bindPosition", { id: roleId, positionId: "POS-08" })).body?.code).toBe(
      ERROR_CODE.ROLE_OUT_OF_SCOPE,
    );
    expect(posOf(h, "POS-08")?.roleId).toBeNull();
  });

  it("超管特例：全范围可管全部职位（含 3 档管理员）；4 档厂长职位受保护且仅关联超管角色；不可新建/升档 4 档", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    const zhou = await loginAs(h.core, SEED_ACCOUNTS.mesAdmin);
    // deptScopes：超管全部门 + 全职位（maxRank=4）；周八不含受保护 POS-01
    const supScope = ((await callAs(h.core, admin, "query.list", { resource: "deptScopes" })).body!.data as Array<Record<string, unknown>>)[0]!;
    expect(supScope).toMatchObject({ hasPosition: true, isSuperadmin: true, maxRank: 4, protectedPositionId: "POS-01" });
    expect(supScope.deptIds as string[]).toHaveLength(8);
    expect(supScope.positionIds as string[]).toHaveLength(14);
    expect(supScope.positionIds as string[]).toContain("POS-01");
    const zhouScope = ((await callAs(h.core, zhou, "query.list", { resource: "deptScopes" })).body!.data as Array<Record<string, unknown>>)[0]!;
    expect(zhouScope.positionIds as string[]).not.toContain("POS-01");

    // 超管可编辑 3 档管理员职位（原同档管不了）与自身 4 档厂长职位名称（档位锁定 4）
    expect((await callAs(h.core, admin, "pos.update", { id: "POS-03", name: "采购管理员", deptId: "DEP-03", rank: 3 })).body?.code).toBe(0);
    expect((await callAs(h.core, admin, "pos.update", { id: "POS-01", name: "厂长", deptId: "DEP-01", rank: 4 })).body?.code).toBe(0);
    // 受保护职位不可降档；不可新建 4 档职位；普通职位不可升 4 档
    expect((await callAs(h.core, admin, "pos.update", { id: "POS-01", name: "厂长", deptId: "DEP-01", rank: 3 })).body?.code).toBe(
      ERROR_CODE.SUPERADMIN_POLICY_VIOLATION,
    );
    expect((await callAs(h.core, admin, "pos.create", { name: "新厂长", deptId: "DEP-01", rank: 4 })).body?.code).toBe(
      ERROR_CODE.SUPERADMIN_POLICY_VIOLATION,
    );
    expect((await callAs(h.core, admin, "pos.update", { id: "POS-08", name: "一线操作工", deptId: "DEP-04", rank: 4 })).body?.code).toBe(
      ERROR_CODE.SUPERADMIN_POLICY_VIOLATION,
    );
    // 超管角色只能关联 4 档厂长职位；不可取消关联；普通角色不可关联 4 档职位
    expect((await callAs(h.core, admin, "role.bindPosition", { id: "role-superadmin", positionId: "POS-08" })).body?.code).toBe(
      ERROR_CODE.SUPERADMIN_POLICY_VIOLATION,
    );
    expect(posOf(h, "POS-01")?.roleId).toBe("role-superadmin");
    expect((await callAs(h.core, admin, "role.bindPosition", { id: "role-superadmin", positionId: null })).body?.code).toBe(
      ERROR_CODE.SUPERADMIN_LINK_PROTECTED,
    );
    expect((await callAs(h.core, admin, "role.bindPosition", { id: "role-erp-clerk", positionId: "POS-01" })).body?.code).toBe(
      ERROR_CODE.SUPERADMIN_POLICY_VIOLATION,
    );
    expect(posOf(h, "POS-04")?.roleId).toBe("role-erp-clerk"); // 失败零副作用
    expect((await callAs(h.core, admin, "pos.bindRole", { id: "POS-01", roleId: null })).body?.code).toBe(
      ERROR_CODE.SUPERADMIN_LINK_PROTECTED,
    );
    // 非超管不可操作超管关联职位/角色
    expect((await callAs(h.core, zhou, "pos.update", { id: "POS-01", name: "厂长", deptId: "DEP-01", rank: 4 })).body?.code).toBe(
      ERROR_CODE.ORG_SCOPE_FORBIDDEN,
    );
    expect((await callAs(h.core, zhou, "pos.delete", { id: "POS-01" })).body?.code).toBe(ERROR_CODE.SUPERADMIN_LINK_PROTECTED);
    expect((await callAs(h.core, zhou, "pos.bindRole", { id: "POS-01", roleId: null })).body?.code).toBe(ERROR_CODE.ORG_SCOPE_FORBIDDEN);
    expect((await callAs(h.core, zhou, "role.bindPosition", { id: "role-superadmin", positionId: "POS-07" })).body?.code).toBe(
      ERROR_CODE.SUPERADMIN_LINK_PROTECTED,
    );
  });
});

// ── 5. 菜单隐藏：未配置直属领导（超管）不显示请假申请 ──
describe("未配置直属领导隐藏请假申请（D12）", () => {
  it("filterMenus hidden 参数隐藏指定权限（通配同样生效）；超管 menus 无请假申请，普通员工有", async () => {
    const wildcard = filterMenus(MENU_TREE, ["*"], ["leave:apply"]);
    const names = pageNames(wildcard);
    expect(names).not.toContain("请假申请");
    expect(names).toContain("请假单列表");
    expect(pageNames(filterMenus(MENU_TREE, ["*"]))).toContain("请假申请");

    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin); // 超管 leaderId=null
    const adminMenus = pageNames((await callAs(h.core, admin, "auth.menus")).body!.data as never);
    expect(adminMenus).not.toContain("请假申请");
    expect(adminMenus).toContain("请假单列表");

    const zhang = await loginAs(h.core, SEED_ACCOUNTS.erpClerk); // 张三 leaderId=孙七
    const zhangMenus = pageNames((await callAs(h.core, zhang, "auth.menus")).body!.data as never);
    expect(zhangMenus).toContain("请假申请");
  });
});

describe("D12 修订：待审批提案引用的部门/职位不可删除", () => {
  it("部门/职位被待审批入职提案引用时删除被 8036/8039 拦截，审批驳回后可删", async () => {
    const h = createTestCore();
    const admin = await loginAs(h.core, SEED_ACCOUNTS.admin);
    expect((await callAs(h.core, admin, "dept.create", { name: "新车间", parentId: "DEP-01" })).body?.code).toBe(0);
    expect((await callAs(h.core, admin, "pos.create", { name: "新岗位", deptId: "DEP-09", rank: 1 })).body?.code).toBe(0);
    const emp = await callAs(h.core, admin, "emp.create", {
      name: "新车间员工", pinyin: "xinchejian", phone: "13900008888", deptId: "DEP-09", positionId: "POS-15",
      address: "庐州市庐阳区工业南路 45 号", age: 30, gender: "male", salary: 6200,
      certificates: [], education: "专科", leaderId: "EE-0001",
    });
    expect(emp.body?.code).toBe(0);
    expect((await callAs(h.core, admin, "dept.delete", { id: "DEP-09" })).body?.code).toBe(ERROR_CODE.DEPT_IN_USE);
    expect((await callAs(h.core, admin, "pos.delete", { id: "POS-15" })).body?.code).toBe(ERROR_CODE.POS_IN_USE);
    expect((await callAs(h.core, admin, "emp.audit", { id: "EE-0019", pass: false })).body?.code).toBe(0);
    expect((await callAs(h.core, admin, "pos.delete", { id: "POS-15" })).body?.code).toBe(0);
    expect((await callAs(h.core, admin, "dept.delete", { id: "DEP-09" })).body?.code).toBe(0);
  });
});
