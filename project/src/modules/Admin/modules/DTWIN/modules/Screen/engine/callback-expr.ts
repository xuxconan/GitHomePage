// 回调表达式引擎 v2(d8 二阶段,规则 3 修订版):词法 + 递归下降 parser + executor——
// `|` 并行(顶层各链同时启动)、`&` 顺序(链内上一步完成才下一步)、括号组(组内并行,全部完成该步才算完成)。
// v2 变更(用户裁决):
// 1. 参数支持保留字 NODE / MOUSE_POS / PREFAB_MAP(也可扩展其他变量名)——运行时经 vars 注入求值;
// 2. **错误传播**:方法抛错/缺失变量 → **该链立即中止(后续步骤不执行)**,并行兄弟链继续;
//    executeAst/runExpression 返回 { ok }(任一链失败即整体失败)——click 进层守卫依赖它(规则 3:click
//    回调报错就不要进入下一层;数据经系统接口获取可能无权限,失败即停防越权展示)。
// 3. 方法未注册仍为 warn 跳过(开发期疏漏与运行期权限失败区分对待),不视为失败。
// 解析错误一律 console.error 并返回 { ok: false },不抛出(大屏零中断)。

export interface VarRef {
  kind: "var";
  name: string;
}

export interface CallNode {
  kind: "call";
  name: string;
  /** 字面量(string/number/boolean/null)直接值;保留字参数为 VarRef 对象 */
  args: Array<unknown | VarRef>;
}

export interface ChainNode {
  kind: "chain";
  steps: Array<CallNode | ParallelNode>;
}

export interface ParallelNode {
  kind: "parallel";
  chains: ChainNode[];
}

export type ExprNode = ParallelNode;

export interface ExprResult {
  /** 任一链失败(方法抛错/变量缺失)即 false——click 进层守卫据此决定是否进入下一层 */
  ok: boolean;
}

export type ParseResult =
  | { ok: true; ast: ExprNode }
  | { ok: false; error: string };

/** 回调注册表访问器:方法名 → 实现;缺失返回 undefined(executor warn 跳过,不算失败) */
export type CallbackLookup = (name: string) => ((...args: unknown[]) => unknown) | undefined;

/** 保留字求值表:NODE(当前触发实例)/ MOUSE_POS(鼠标位置)/ PREFAB_MAP(顶层映射)等 */
export type ExprVars = Record<string, unknown>;

// ── 词法 ──

type TokenType = "ident" | "number" | "string" | "|" | "&" | "(" | ")" | "," | "true" | "false" | "null";
interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

function tokenize(src: string): { ok: true; tokens: Token[] } | { ok: false; error: string } {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "|" || ch === "&" || ch === "(" || ch === ")" || ch === ",") {
      tokens.push({ type: ch, value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let out = "";
      let closed = false;
      while (j < src.length) {
        const c = src[j]!;
        if (c === "\\" && j + 1 < src.length) {
          const next = src[j + 1]!;
          out += next === "n" ? "\n" : next === "t" ? "\t" : next;
          j += 2;
          continue;
        }
        if (c === '"') {
          closed = true;
          j++;
          break;
        }
        out += c;
        j++;
      }
      if (!closed) return { ok: false, error: `未闭合的字符串(位置 ${i})` };
      tokens.push({ type: "string", value: out, pos: i });
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "-" && /[0-9]/.test(src[i + 1] ?? ""))) {
      let j = i + 1;
      while (j < src.length && /[0-9.]/.test(src[j]!)) j++;
      const value = src.slice(i, j);
      if (!/^-?\d+(\.\d+)?$/.test(value)) return { ok: false, error: `非法数字 "${value}"(位置 ${i})` };
      tokens.push({ type: "number", value, pos: i });
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_$]/.test(src[j]!)) j++;
      const value = src.slice(i, j);
      const keyword = value === "true" || value === "false" || value === "null" ? (value as TokenType) : null;
      tokens.push({ type: keyword ?? "ident", value, pos: i });
      i = j;
      continue;
    }
    return { ok: false, error: `非法字符 "${ch}"(位置 ${i})` };
  }
  return { ok: true, tokens };
}

// ── 语法(递归下降)──

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token | null {
    return this.tokens[this.pos] ?? null;
  }

  private eat(type: TokenType): Token | null {
    const t = this.peek();
    if (t && t.type === type) {
      this.pos++;
      return t;
    }
    return null;
  }

  /** expr := chain ("|" chain)* —— 终止于当前位置(尾部剩余检查只在顶层入口做,括号组内不适用) */
  parseExpr(): { ok: true; node: ParallelNode } | { ok: false; error: string } {
    const first = this.parseChain();
    if (!first.ok) return first;
    const chains = [first.node];
    while (this.eat("|")) {
      const chain = this.parseChain();
      if (!chain.ok) return chain;
      chains.push(chain.node);
    }
    return { ok: true, node: { kind: "parallel", chains } };
  }

  /** 顶层收尾:还有剩余 token 即语法错误 */
  expectEnd(): string | null {
    const t = this.peek();
    return t ? `意外符号 "${t.value}"(位置 ${t.pos})` : null;
  }

  /** chain := unit ("&" unit)* */
  private parseChain(): { ok: true; node: ChainNode } | { ok: false; error: string } {
    const first = this.parseUnit();
    if (!first.ok) return first;
    const steps = [first.node];
    while (this.eat("&")) {
      const unit = this.parseUnit();
      if (!unit.ok) return unit;
      steps.push(unit.node);
    }
    return { ok: true, node: { kind: "chain", steps } };
  }

  /** unit := call | "(" expr ")" */
  private parseUnit(): { ok: true; node: CallNode | ParallelNode } | { ok: false; error: string } {
    if (this.eat("(")) {
      const inner = this.parseExpr();
      if (!inner.ok) return inner;
      if (!this.eat(")")) {
        const t = this.peek();
        return { ok: false, error: `括号未闭合(位置 ${t?.pos ?? -1})` };
      }
      return { ok: true, node: inner.node };
    }
    return this.parseCall();
  }

  /** call := ident "(" [arg ("," arg)*] ")" —— arg = literal | 保留字 ident(解析为 VarRef) */
  private parseCall(): { ok: true; node: CallNode } | { ok: false; error: string } {
    const ident = this.eat("ident");
    if (!ident) {
      const t = this.peek();
      return { ok: false, error: `期望方法名(位置 ${t?.pos ?? -1}${t ? `,得到 "${t.value}"` : ",表达式为空"})` };
    }
    if (!this.eat("(")) {
      const t = this.peek();
      return { ok: false, error: `方法 ${ident.value} 后期望 "("(位置 ${t?.pos ?? -1})` };
    }
    const args: Array<unknown | VarRef> = [];
    const first = this.parseArg();
    if (!first.ok) return first;
    if (first.node !== undefined) {
      args.push(first.node);
      while (this.eat(",")) {
        const next = this.parseArg();
        if (!next.ok) return next;
        if (next.node === undefined) return { ok: false, error: `逗号后缺少参数(方法 ${ident.value})` };
        args.push(next.node);
      }
    }
    if (!this.eat(")")) {
      const t = this.peek();
      return { ok: false, error: `方法 ${ident.value} 括号未闭合(位置 ${t?.pos ?? -1})` };
    }
    return { ok: true, node: { kind: "call", name: ident.value, args } };
  }

  /** arg := literal | ident(保留字变量,如 NODE/MOUSE_POS/PREFAB_MAP) | ε(空参数表) */
  private parseArg(): { ok: true; node: unknown | VarRef } | { ok: false; error: string } {
    const t = this.peek();
    if (!t) return { ok: false, error: "表达式意外结束" };
    if (t.type === "string" || t.type === "number") {
      this.pos++;
      return { ok: true, node: t.type === "number" ? Number(t.value) : t.value };
    }
    if (t.type === "true" || t.type === "false") {
      this.pos++;
      return { ok: true, node: t.type === "true" };
    }
    if (t.type === "null") {
      this.pos++;
      return { ok: true, node: null };
    }
    if (t.type === "ident") {
      // 保留字/变量参数:运行时经 vars 求值
      this.pos++;
      return { ok: true, node: { kind: "var", name: t.value } satisfies VarRef };
    }
    if (t.type === ")") return { ok: true, node: undefined }; // 空参数表
    return { ok: false, error: `非法参数 "${t.value}"(位置 ${t.pos};支持字面量与保留字 NODE/MOUSE_POS/PREFAB_MAP)` };
  }
}

/** 解析(纯函数):失败返回错误消息,不抛出 */
export function parseExpression(src: string): ParseResult {
  const lex = tokenize(src);
  if (!lex.ok) return lex;
  if (lex.tokens.length === 0) return { ok: false, error: "表达式为空" };
  const parser = new Parser(lex.tokens);
  const result = parser.parseExpr();
  if (!result.ok) return result;
  const rest = parser.expectEnd(); // 顶层尾部垃圾检查(括号组内的递归不检查,由这里统一兜底)
  if (rest) return { ok: false, error: rest };
  return { ok: true, ast: result.node };
}

function isVarRef(v: unknown): v is VarRef {
  return typeof v === "object" && v !== null && (v as VarRef).kind === "var";
}

function resolveArgs(call: CallNode, vars: ExprVars): unknown[] {
  return call.args.map((arg) => {
    if (!isVarRef(arg)) return arg;
    if (!(arg.name in vars) || vars[arg.name] === undefined) {
      throw new Error(`保留字 ${arg.name} 未注入(vars 缺失)`);
    }
    return vars[arg.name];
  });
}

async function runChain(chain: ChainNode, lookup: CallbackLookup, vars: ExprVars): Promise<void> {
  for (const step of chain.steps) {
    if (step.kind === "parallel") {
      await executeAst(step, lookup, vars); // 组失败 → 异常上抛 → 本链中止(规则 3)
      continue;
    }
    const fn = lookup(step.name);
    if (!fn) {
      console.warn(`[DTWIN] 回调方法未注册,已跳过: ${step.name}`);
      continue;
    }
    // 方法抛错 → 异常上抛 → 本链中止(后续步骤不执行);兄弟链由 allSettled 继续运行
    await fn(...resolveArgs(step, vars));
  }
}

/** 执行:parallel 全链并发;chain 顺序 await;**任一链失败 → ok=false**(链内后续步骤不执行,兄弟链照常跑完)。
 *  方法未注册 = warn 跳过(不算失败);方法抛错/变量缺失 = 失败(统一 console.error 记录原因)。 */
export async function executeAst(node: ExprNode, lookup: CallbackLookup, vars: ExprVars = {}): Promise<ExprResult> {
  const results = await Promise.allSettled(node.chains.map((chain) => runChain(chain, lookup, vars)));
  for (const r of results) {
    if (r.status === "rejected") console.error("[DTWIN] 回调链执行失败,已中止该链:", r.reason);
  }
  return { ok: results.every((r) => r.status === "fulfilled") };
}

/** 一体入口:解析失败 console.error 返回 { ok:false };执行失败不抛出,由 ok 承载(click 守卫据此决定是否进层) */
export async function runExpression(src: string, lookup: CallbackLookup, vars: ExprVars = {}): Promise<ExprResult> {
  const parsed = parseExpression(src);
  if (!parsed.ok) {
    console.error(`[DTWIN] 表达式解析失败: ${parsed.error}(源: ${src})`);
    return { ok: false };
  }
  try {
    return await executeAst(parsed.ast, lookup, vars);
  } catch (e) {
    console.error(`[DTWIN] 表达式执行失败: ${src}`, e);
    return { ok: false };
  }
}
