// 回调表达式引擎 v2(d8 §4):文法解析(|并行 &顺序 括号组 字面量 保留字参数 错误容忍)与
// 执行语义(顺序链/并发/**错误传播:链内失败中止后续、兄弟链照常、任一链失败整体 ok=false**——click 进层守卫依据)。
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import { parseExpression, executeAst, runExpression } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/callback-expr";
import type { CallNode, ParallelNode, ExprVars } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/callback-expr";

/** 受控延迟:手动 resolve 的 promise(顺序/并发断言用) */
function deferred<T = void>() {
  let resolve!: () => void;
  const promise = new Promise<T>((r) => { resolve = r as () => void; });
  return { promise, resolve };
}

describe("parseExpression(文法)", () => {
  it("用户示例:foo1|foo2&(foo3|foo4)|foo5 → 三条并行链,foo2 链内含括号组", () => {
    const r = parseExpression('foo1("string1", 2)|foo2()&(foo3()|foo4())|foo5()');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ast = r.ast;
    expect(ast.chains).toHaveLength(3);
    const chain0 = ast.chains[0]!.steps[0] as CallNode;
    expect(chain0).toEqual({ kind: "call", name: "foo1", args: ["string1", 2] }); // 字面量直接值
    const chain1 = ast.chains[1]!;
    expect((chain1.steps[0] as CallNode).name).toBe("foo2");
    const group = chain1.steps[1] as ParallelNode;
    expect(group.kind).toBe("parallel");
    expect(group.chains.map((c) => (c.steps[0] as CallNode).name)).toEqual(["foo3", "foo4"]);
    expect((ast.chains[2]!.steps[0] as CallNode).name).toBe("foo5");
  });

  it("保留字参数:ident 解析为 VarRef(运行时经 vars 求值)", () => {
    const r = parseExpression('highlight(NODE, "rgb(0,100,100)")|loadEquipments("IdEquipmentList", "IdWorkShopIndoor", PREFAB_MAP)');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const hi = r.ast.chains[0]!.steps[0] as CallNode;
    expect(hi.args[0]).toEqual({ kind: "var", name: "NODE" });
    expect(hi.args[1]).toBe("rgb(0,100,100)");
    const load = r.ast.chains[1]!.steps[0] as CallNode;
    expect(load.args[2]).toEqual({ kind: "var", name: "PREFAB_MAP" });
  });

  it("& 链内顺序:单链多步", () => {
    const r = parseExpression("a()&b()&c()");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ast.chains).toHaveLength(1);
    expect(r.ast.chains[0]!.steps.map((s) => (s as CallNode).name)).toEqual(["a", "b", "c"]);
  });

  it("字面量:string 转义 / 负数小数 / true / false / null", () => {
    const r = parseExpression('f("a\\"b\\n", -3.5, true, false, null)');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect((r.ast.chains[0]!.steps[0] as CallNode).args).toEqual(['a"b\n', -3.5, true, false, null]);
  });

  it("语法错误不抛出:未闭合括号 / 非法字符 / 空表达式 / 未闭合字符串", () => {
    expect(parseExpression("f((").ok).toBe(false);
    expect(parseExpression('f("a').ok).toBe(false);
    expect(parseExpression("f() #").ok).toBe(false);
    expect(parseExpression("   ").ok).toBe(false);
    expect(parseExpression("f(,)").ok).toBe(false);
    expect(parseExpression("()").ok).toBe(false);
  });
});

describe("executeAst(执行语义)", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });

  it("顶层 | 并行:三条链同时启动", async () => {
    const started: string[] = [];
    const gates = { a: deferred(), b: deferred(), c: deferred() };
    const registry: Record<string, (...args: unknown[]) => unknown> = {
      a: () => { started.push("a"); return gates.a.promise; },
      b: () => { started.push("b"); return gates.b.promise; },
      c: () => { started.push("c"); return gates.c.promise; },
    };
    const ast = parseExpression("a()|b()|c()");
    expect(ast.ok).toBe(true);
    if (!ast.ok) return;
    const done = executeAst(ast.ast, (n) => registry[n]);
    await Promise.resolve();
    expect(started).toEqual(["a", "b", "c"]); // 同时启动,互不等待
    gates.b.resolve();
    gates.a.resolve();
    gates.c.resolve();
    const r = await done;
    expect(r.ok).toBe(true);
  });

  it("& 顺序:上一步完成才启动下一步;括号组作为一步;规则 3 示例语义", async () => {
    const events: string[] = [];
    const d = { b: deferred(), c: deferred(), d2: deferred() };
    const registry: Record<string, (...args: unknown[]) => unknown> = {
      foo1: () => { events.push("foo1"); },
      foo2: () => { events.push("foo2"); return d.b.promise; },
      foo3: () => { events.push("foo3"); return d.c.promise; },
      foo4: () => { events.push("foo4"); return d.d2.promise; },
      foo5: () => { events.push("foo5"); },
    };
    // foo1/foo2/foo5 同时启动;foo2 完成后并行 foo3、foo4
    const ast = parseExpression("foo1()|foo2()&(foo3()|foo4())|foo5()");
    expect(ast.ok).toBe(true);
    if (!ast.ok) return;
    const done = executeAst(ast.ast, (n) => registry[n]);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(["foo1", "foo2", "foo5"]);
    d.b.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(["foo1", "foo2", "foo5", "foo3", "foo4"]);
    d.c.resolve();
    d.d2.resolve();
    const r = await done;
    expect(r.ok).toBe(true);
  });

  it("注册表缺失:warn 跳过该 call(不算失败),链继续", async () => {
    const ran: string[] = [];
    const ast = parseExpression("missing()&real()");
    expect(ast.ok).toBe(true);
    if (!ast.ok) return;
    const r = await executeAst(ast.ast, (n) => (n === "real" ? () => { ran.push("real"); } : undefined));
    expect(ran).toEqual(["real"]);
    expect(r.ok).toBe(true); // 未注册=warn 跳过,不是失败
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("missing"));
  });

  it("错误传播(规则 3):链内方法抛错 → 后续步骤不执行、兄弟链照常、整体 ok=false", async () => {
    const ran: string[] = [];
    const ast = parseExpression("boom()&never()|ok()");
    expect(ast.ok).toBe(true);
    if (!ast.ok) return;
    const r = await executeAst(ast.ast, (n) => {
      if (n === "boom") return () => { ran.push("boom"); throw new Error("权限失败"); };
      if (n === "never") return () => { ran.push("never"); };
      return () => { ran.push("ok"); };
    });
    expect(ran).toEqual(["boom", "ok"]); // boom 抛错 → never 不执行;兄弟链 ok 照常
    expect(r.ok).toBe(false); // 任一链失败即整体失败
    expect(errSpy).toHaveBeenCalled();
  });

  it("保留字参数:vars 注入求值;未注入的保留字 → 该链中止 + ok=false", async () => {
    const got: unknown[][] = [];
    const ast = parseExpression("show(NODE)|show(MISSING)");
    expect(ast.ok).toBe(true);
    if (!ast.ok) return;
    const vars: ExprVars = { NODE: { name: "Equipment1" } };
    const r = await executeAst(ast.ast, (n) => (...args: unknown[]) => { got.push([n, ...args]); }, vars);
    expect(got).toEqual([["show", { name: "Equipment1" }]]); // NODE 求值成功;MISSING 链中止
    expect(r.ok).toBe(false);
    expect(errSpy).toHaveBeenCalled();
  });
});

describe("runExpression(一体入口,click 进层守卫)", () => {
  it("解析失败:console.error 返回 ok=false,不抛出", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runExpression("f((", () => undefined);
    expect(r.ok).toBe(false);
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("click 守卫语义:成功 → ok=true(允许进层);失败 → ok=false(不进层)", async () => {
    const ok = await runExpression('showEquipmentInfo(MOUSE_POS, NODE)', () => (...args: unknown[]) => args, {
      MOUSE_POS: { x: 1, y: 2 },
      NODE: { name: "Equipment1" },
    });
    expect(ok.ok).toBe(true);
    const bad = await runExpression("boom()", (n) => (n === "boom" ? () => { throw new Error("无权限"); } : undefined));
    expect(bad.ok).toBe(false); // 报错停止:引擎据此不进入下一层
    expect(bad.ok).toBe(false);
  });
});
