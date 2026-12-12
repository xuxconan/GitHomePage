// 回调表达式引擎(d8 §4):文法解析(|并行 & 顺序 括号组 字面量 错误容忍)与执行语义(顺序链/并发/缺失跳过)。
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import { parseExpression, executeAst, runExpression } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/callback-expr";
import type { CallNode, ParallelNode } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/callback-expr";

/** 受控延迟:手动 resolve 的 promise(顺序/并发断言用) */
function deferred<T = void>() {
  let resolve!: () => void;
  const promise = new Promise<T>((r) => { resolve = r as () => void; });
  return { promise, resolve };
}

describe("parseExpression(d8 §4.1 文法)", () => {
  it("用户示例:foo1|foo2&(foo3|foo4)|foo5 → 三条并行链,foo2 链内含括号组", () => {
    const r = parseExpression('foo1("string1", 2)|foo2()&(foo3()|foo4())|foo5()');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const ast = r.ast;
    expect(ast.chains).toHaveLength(3);
    const chain0 = ast.chains[0]!.steps[0] as CallNode;
    expect(chain0).toEqual({ kind: "call", name: "foo1", args: ["string1", 2] });
    const chain1 = ast.chains[1]!;
    expect((chain1.steps[0] as CallNode).name).toBe("foo2");
    const group = chain1.steps[1] as ParallelNode;
    expect(group.kind).toBe("parallel");
    expect(group.chains.map((c) => (c.steps[0] as CallNode).name)).toEqual(["foo3", "foo4"]);
    expect((ast.chains[2]!.steps[0] as CallNode).name).toBe("foo5");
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
    expect(parseExpression("()").ok).toBe(false); // 括号组内为空 → 期望方法名失败
  });
});

describe("executeAst(d8 §4.2 执行语义)", () => {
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
    await Promise.resolve(); // 让三个链都启动
    expect(started).toEqual(["a", "b", "c"]); // 同时启动,互不等待
    gates.b.resolve();
    gates.a.resolve();
    gates.c.resolve();
    await done;
  });

  it("& 顺序:上一步完成才启动下一步;括号组作为一步(组内并行,全部完成才继续)", async () => {
    const events: string[] = [];
    const d = { b: deferred(), c: deferred(), d2: deferred() };
    const registry: Record<string, (...args: unknown[]) => unknown> = {
      foo1: () => { events.push("foo1"); },
      foo2: () => { events.push("foo2"); return d.b.promise; },
      foo3: () => { events.push("foo3"); return d.c.promise; },
      foo4: () => { events.push("foo4"); return d.d2.promise; },
      foo5: () => { events.push("foo5"); },
    };
    // 语义:foo1/foo2/foo5 同时启动;foo2 完成后并行 foo3、foo4
    const ast = parseExpression("foo1()|foo2()&(foo3()|foo4())|foo5()");
    expect(ast.ok).toBe(true);
    if (!ast.ok) return;
    const done = executeAst(ast.ast, (n) => registry[n]);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(["foo1", "foo2", "foo5"]); // 三链同时启动
    d.b.resolve(); // foo2 完成 → 解锁括号组
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(["foo1", "foo2", "foo5", "foo3", "foo4"]); // 组内并行启动
    d.c.resolve();
    d.d2.resolve();
    await done;
  });

  it("注册表缺失:warn 跳过该 call,不中断链", async () => {
    const ran: string[] = [];
    const ast = parseExpression("missing()&real()");
    expect(ast.ok).toBe(true);
    if (!ast.ok) return;
    await executeAst(ast.ast, (n) => (n === "real" ? () => { ran.push("real"); } : undefined));
    expect(ran).toEqual(["real"]);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("missing"));
  });

  it("回调抛错:error 不中断兄弟分支", async () => {
    const ran: string[] = [];
    const ast = parseExpression("boom()|ok()");
    expect(ast.ok).toBe(true);
    if (!ast.ok) return;
    await executeAst(ast.ast, (n) => {
      if (n === "boom") return () => { throw new Error("x"); };
      return () => { ran.push("ok"); };
    });
    expect(ran).toEqual(["ok"]);
    expect(errSpy).toHaveBeenCalled();
  });
});

describe("runExpression(一体入口,大屏零中断)", () => {
  it("解析失败:console.error 不抛出", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runExpression("f((", () => undefined)).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("正常路径:参数透传", async () => {
    const got: unknown[][] = [];
    await runExpression('consoleLog("hello", 42)', (n) => (n === "consoleLog" ? (...args: unknown[]) => { got.push(args); } : undefined));
    expect(got).toEqual([["hello", 42]]);
  });
});
