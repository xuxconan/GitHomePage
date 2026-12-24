<script setup lang="ts">
// 角色新建/编辑页（D7，d7-hrm-pages.md §4.4 决议 19）：角色名称 / 层级 / 数据范围 + 权限树编辑器（混合树）。
// 节点只显示名称；子内容 = 父子树 ∪ 依赖树（依赖项带"依赖"标识，同一权限多处出现勾选同步）；
// 不可授予的节点（操作者没有 / 超管专属 / 管理类且层级 < 2）整枝不渲染，层级切换时动态剪枝。
// 联动（controller 只改表单态）：父子联动（勾权限点带勾上级菜单点）、依赖联动（勾 X 带出其依赖，
// 取消 X 级联取消依赖它的权限点）、取消菜单点级联其下级。
// 编辑模式（D21 同例）：路由带 ?id=<角色 id> 时回填，提交走 role.update；
// client 预检（controller.ValidateForm）→ 服务端校验为最终防线（8012~8022）。
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

import { showToast } from "../../../../../components/Toast/toast";
import RoleController, { MANAGEMENT_LEVEL, type PermissionNode } from "../controller";

const router = useRouter();
const route = useRoute();
const controller = RoleController.Inst;

const LEVEL_PLACEHOLDER = "请选择层级";

/** 编辑角色 id（query.id）：非空 = 编辑模式——响应式（A12）：同路由 query 变化组件复用不重跑 setup，watch 重装载 */
const editId = computed(() => (typeof route.query.id === "string" && route.query.id ? route.query.id : null));
const isEdit = computed(() => editId.value !== null);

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

/** 可见行（决议 19/21）：混合树先序扁平化——节点子内容 = 树子节点 ∪ 依赖权限（依赖项带 via="dependency"，
 *  界面加"依赖"标识）；不可授予的节点整枝剪掉（操作者没有 / 超管专属 / 管理类且层级 < 2），
 *  自身可授予但子内容剪枝后全不可见的父节点同样隐藏；层级切换时动态剪枝；折叠的分组节点跳过其子内容 */
const visibleNodes = computed(() => {
  const out: { node: PermissionNode; via: "tree" | "dependency"; depth: number }[] = [];
  const walk = (entries: { node: PermissionNode; via: "tree" | "dependency" }[], depth: number): void => {
    for (const entry of entries) {
      if (!controller.IsVisibleInEditor(entry.node)) continue; // 剪枝（含空壳父节点）；已勾选的保留在表单态，提交预检兜底
      out.push({ ...entry, depth });
      const children = controller.VisibleChildrenOf(entry.node);
      if (!isCollapsed(entry.node.def.code) && children.length > 0) walk(children, depth + 1);
    }
  };
  walk(controller.PermissionTree.map((node) => ({ node, via: "tree" as const })), 0);
  return out;
});

/** 本人是否持有正在修改的角色（保存后自己会被登出，D36）：提交前提示的依据 */
const selfHeld = computed(() => editId.value !== null && controller.HoldsRole(editId.value));

async function loadForm(): Promise<void> {
  controller.ResetForm();
  // 权限目录（树编辑器）与角色列表（编辑回填的数据源）一次并行拉取
  const tasks: Promise<void>[] = [controller.LoadPermissions()];
  const id = editId.value;
  if (id !== null) {
    // 编辑模式：先拉列表再按 id 回填（角色快照来自 query.list，服务端只返回可管理对象）
    tasks.push(controller.LoadRoles().then(() => {
      if (!controller.FillFrom(id)) {
        controller.CreateError = `未找到角色 ${id}（可能已被删除或不在你的管理范围内）`;
      }
    }));
  }
  await Promise.all(tasks);
}

async function submit(): Promise<void> {
  const name = controller.RoleName.trim();
  const result = await controller.Submit(editId.value);
  if ("error" in result) {
    controller.CreateError = result.error;
    return;
  }
  showToast(isEdit.value ? `角色 ${name} 已更新` : `角色 ${name} 创建成功`);
  await router.push({ name: "hrm-role-list" });
}

onMounted(loadForm);
watch(editId, (id, prev) => {
  if (id !== prev) void loadForm(); // A12：query 变化重装载（修复同路由跳转时旧单残留）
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

      <!-- 权限树编辑器（决议 19）：混合树（树子节点 ∪ 依赖权限，依赖项带"依赖"标识），只显示名称；
           不可授予的节点整枝不渲染；先序扁平渲染，按 depth 缩进 -->
      <div class="doc-create__lines">
        <p class="doc-create__label">权限</p>
        <div class="hrm-role__tree">
          <div
            v-for="row in visibleNodes"
            :key="`${row.via}-${row.node.def.code}-${row.depth}`"
            class="hrm-role__node"
            :style="{ '--depth': row.depth }"
          >
            <button
              v-if="controller.VisibleChildrenOf(row.node).length > 0"
              class="hrm-role__toggle"
              type="button"
              :aria-label="`${isCollapsed(row.node.def.code) ? '展开' : '折叠'}${row.node.def.name}`"
              @click="toggleCollapse(row.node.def.code)"
            >
              {{ isCollapsed(row.node.def.code) ? "▸" : "▾" }}
            </button>
            <span v-else class="hrm-role__toggle is-blank" aria-hidden="true"></span>
            <label class="hrm-role__check">
              <input
                type="checkbox"
                :checked="controller.IsChecked(row.node.def.code)"
                :aria-label="row.node.def.code"
                @change="controller.SetChecked(row.node.def.code, ($event.target as HTMLInputElement).checked)"
              />
              <span>{{ row.node.def.name }}</span>
              <span v-if="row.via === 'dependency'" class="hrm-role__tag">依赖</span>
            </label>
          </div>
        </div>
        <p class="doc-create__lines-hint">
          勾选权限点会自动带勾它的上级菜单点与依赖权限；取消菜单点会同时取消其下级。依赖权限显示在所依赖它的权限子树里（标"依赖"），勾选任一处即同步。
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
