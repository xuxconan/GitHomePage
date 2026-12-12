<script setup lang="ts">
// 角色新建/编辑页（D7，d7-hrm-pages.md §4.4）：角色名称 / 层级 / 数据范围 + 权限树编辑器。
// 权限树由服务端目录按 parent 组装（系统 → 业务域 → 权限点），每个节点带复选框，分组节点可折叠。
// 联动（controller 只改表单态）：父子联动（勾权限点带勾上级菜单点）、依赖联动（勾 X 带出其依赖，
// 取消 X 级联取消依赖它的权限点）、取消菜单点级联其下级；授权上限 / 超管专属 / 授予守卫的节点置灰。
// 编辑模式（D21 同例）：路由带 ?id=<角色 id> 时回填，提交走 role.update；
// client 预检（controller.ValidateForm）→ 服务端校验为最终防线（8012~8022）。
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";

import { showToast } from "../../../../../components/Toast/toast";
import RoleController, { MANAGEMENT_LEVEL, type PermissionNode } from "../controller";

const router = useRouter();
const route = useRoute();
const controller = RoleController.Inst;

const LEVEL_PLACEHOLDER = "请选择层级";

/** 编辑角色 id（query.id）：非空 = 编辑模式 */
const editId = typeof route.query.id === "string" && route.query.id ? route.query.id : null;
const isEdit = editId !== null;

// 分组节点的折叠态（视图态，不入 Model）：已折叠节点的编码
const collapsed = ref<string[]>([]);

function isCollapsed(code: string): boolean {
  return collapsed.value.includes(code);
}

function toggleCollapse(code: string): void {
  collapsed.value = isCollapsed(code)
    ? collapsed.value.filter((c) => c !== code)
    : [...collapsed.value, code];
}

/** 可见行：权限树先序扁平化，折叠的分组节点跳过其下级；depth = 缩进层级（0 系统 / 1 业务域 / 2 权限点） */
const visibleNodes = computed(() => {
  const out: { node: PermissionNode; depth: number }[] = [];
  const walk = (nodes: readonly PermissionNode[], depth: number): void => {
    for (const node of nodes) {
      out.push({ node, depth });
      if (node.children.length > 0 && !isCollapsed(node.def.code)) walk(node.children, depth + 1);
    }
  };
  walk(controller.PermissionTree, 0);
  return out;
});

/** 复选框是否禁用：不可授予的节点置灰不可勾；已勾选的保留可操作性，让用户能取消
 *  （如层级下调到 2 以下后，原先勾上的管理类权限点） */
function isDisabled(code: string): boolean {
  return controller.LockReasonOf(code) !== "" && !controller.IsChecked(code);
}

/** 本人是否持有正在修改的角色（保存后自己会被登出，D36）：提交前提示的依据 */
const selfHeld = computed(() => editId !== null && controller.HoldsRole(editId));

async function submit(): Promise<void> {
  const name = controller.RoleName.trim();
  const result = await controller.Submit(editId);
  if ("error" in result) {
    controller.CreateError = result.error;
    return;
  }
  showToast(isEdit ? `角色 ${name} 已更新` : `角色 ${name} 创建成功`);
  await router.push({ name: "hrm-role-list" });
}

onMounted(async () => {
  controller.ResetForm();
  // 权限目录（树编辑器）与角色列表（编辑回填的数据源）一次并行拉取
  const tasks: Promise<void>[] = [controller.LoadPermissions()];
  if (isEdit) {
    // 编辑模式：先拉列表再按 id 回填（角色快照来自 query.list，服务端只返回可管理对象）
    tasks.push(controller.LoadRoles().then(() => {
      if (!controller.FillFrom(editId!)) {
        controller.CreateError = `未找到角色 ${editId}（可能已被删除或不在你的管理范围内）`;
      }
    }));
  }
  await Promise.all(tasks);
});
</script>

<template>
  <main class="doc-create">
    <header class="doc-create__head">
      <h2 class="doc-create__title">{{ isEdit ? "编辑角色" : "新建角色" }}</h2>
      <button class="doc-create__back" type="button" @click="router.back()">返回列表</button>
    </header>

    <p v-if="controller.CreateError" class="doc-create__error">{{ controller.CreateError }}</p>

    <section class="doc-create__card">
      <label class="doc-create__field">
        <span class="doc-create__label">角色名称</span>
        <input
          v-model="controller.RoleName"
          class="doc-create__input"
          type="text"
          placeholder="角色名称（必填）"
          aria-label="角色名称"
        />
      </label>

      <!-- 层级：1 ~ 操作者层级 − 1（新角色的层级须严格低于自己，D32） -->
      <label class="doc-create__field">
        <span class="doc-create__label">层级</span>
        <select
          :value="controller.RoleLevel || ''"
          class="doc-create__input"
          aria-label="层级"
          @change="controller.PickLevel(Number(($event.target as HTMLSelectElement).value))"
        >
          <option value="" disabled>{{ LEVEL_PLACEHOLDER }}</option>
          <option v-for="n in controller.LevelOptions()" :key="n" :value="n">
            {{ controller.LevelTextOf(n) }}
          </option>
        </select>
      </label>
      <p class="doc-create__hint">
        层级须低于你自己的层级（{{ controller.OperatorLevel() }} 级）；{{ MANAGEMENT_LEVEL }} 级及以上为管理层，才能被授予账户与角色管理权限
      </p>

      <label class="doc-create__field">
        <span class="doc-create__label">数据范围</span>
        <select v-model="controller.DataScope" class="doc-create__input" aria-label="数据范围">
          <option value="all">全部</option>
          <option value="own">仅本人</option>
          <option value="department" disabled>部门（规划中）</option>
        </select>
      </label>

      <!-- 权限树编辑器：先序扁平渲染，按 depth 缩进；置灰节点悬停给出不可授予的原因 -->
      <div class="doc-create__lines">
        <p class="doc-create__label">权限</p>
        <div class="hrm-role__tree">
          <div
            v-for="row in visibleNodes"
            :key="row.node.def.code"
            class="hrm-role__node"
            :class="{
              'is-locked': controller.LockReasonOf(row.node.def.code) !== '',
              'is-disabled': isDisabled(row.node.def.code),
            }"
            :style="{ '--depth': row.depth }"
          >
            <button
              v-if="row.node.children.length > 0"
              class="hrm-role__toggle"
              type="button"
              :aria-label="`${isCollapsed(row.node.def.code) ? '展开' : '折叠'}${row.node.def.name}`"
              @click="toggleCollapse(row.node.def.code)"
            >
              {{ isCollapsed(row.node.def.code) ? "▸" : "▾" }}
            </button>
            <span v-else class="hrm-role__toggle is-blank" aria-hidden="true"></span>
            <label
              class="hrm-role__check"
              :title="controller.LockReasonOf(row.node.def.code)"
            >
              <input
                type="checkbox"
                :checked="controller.IsChecked(row.node.def.code)"
                :disabled="isDisabled(row.node.def.code)"
                :aria-label="row.node.def.code"
                @change="controller.SetChecked(row.node.def.code, ($event.target as HTMLInputElement).checked)"
              />
              <span>{{ row.node.def.name }}（{{ row.node.def.code }}）</span>
              <span v-if="row.node.def.management" class="hrm-role__tag">管理类</span>
              <span v-if="row.node.def.superadminOnly" class="hrm-role__tag">超管专属</span>
            </label>
          </div>
        </div>
        <p class="doc-create__lines-hint">
          勾选权限点会自动带勾它的上级菜单点与依赖权限；取消菜单点会同时取消其下级。置灰的权限点不可授予。
        </p>
      </div>

      <!-- 本人持有被修改的角色：权限、层级或数据范围变化会吊销自己的会话（D36），提交前提示 -->
      <p v-if="selfHeld" class="hrm-role__notice">
        你本人持有该角色：保存后若权限、层级或数据范围有变化，你将被登出，需重新登录。
      </p>

      <footer class="doc-create__footer">
        <button class="doc-create__submit" type="button" :disabled="controller.Submitting" @click="submit">
          {{ controller.Submitting ? "提交中…" : isEdit ? "提交修改" : "创建角色" }}
        </button>
      </footer>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
