// 回调表达式引擎(d8 §4):词法 + 递归下降 parser + executor——
// `|` 并行(顶层各链同时启动)、`&` 顺序(链内上一步完成才下一步)、括号组(组内并行,全部完成该步才算完成)。
// 示例 foo1("s",2)|foo2()&(foo3()|foo4())|foo5():
//   parallel[ chain[foo1], chain[foo2, group(parallel[foo3,foo4])], chain[foo5] ]
//   → foo1/foo2/foo5 同时启动,foo2 完成后并行执行 foo3、foo4(与用户语义一致)。
// 解析/执行失败一律 console 输出并跳过,不中断大屏(§4.2 失败策略)。

export interface CallNode {
  kind: "call";
  name: string;
  args: unknown[];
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

export type ParseResult =
  | { ok: true; ast: ExprNode }
  | { ok: false; error: string };

/** 回调注册表访问器:方法名 → 实现;缺失返回 undefined(executor warn 跳过) */
export type CallbackLookup = (name: string) => ((...args: unknown[]) => unknown) | undefined;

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

  /** call := ident "(" [literal ("," literal)*] ")" */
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
    const args: unknown[] = [];
    const first = this.parseLiteral();
    if (!first.ok) return first;
    if (first.node !== undefined) {
      args.push(first.node);
      while (this.eat(",")) {
        const next = this.parseLiteral();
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

  /** literal := string | number | true | false | null | ε(空参数表) */
  private parseLiteral(): { ok: true; node: unknown } | { ok: false; error: string } {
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
    if (t.type === ")") return { ok: true, node: undefined }; // 空参数表
    return { ok: false, error: `非法参数 "${t.value}"(位置 ${t.pos};仅支持 string/number/true/false/null)` };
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

/** 执行:parallel 全链并发;chain 顺序 await;call 查注册表(缺失 warn 跳过、抛错 error 不中断兄弟) */
export async function executeAst(node: ExprNode, getCallback: CallbackLookup): Promise<void> {
  await Promise.all(node.chains.map((chain) => runChain(chain, getCallback)));
}

async function runChain(chain: ChainNode, getCallback: CallbackLookup): Promise<void> {
  for (const step of chain.steps) {
    if (step.kind === "parallel") {
      await executeAst(step, getCallback);
    } else {
      const fn = getCallback(step.name);
      if (!fn) {
        console.warn(`[DTWIN] 回调方法未注册,已跳过: ${step.name}`);
        continue;
      }
      try {
        await fn(...step.args);
      } catch (e) {
        console.error(`[DTWIN] 回调执行失败: ${step.name}`, e);
      }
    }
  }
}

/** 一体入口:解析失败/执行异常都不抛出(大屏零中断) */
export async function runExpression(src: string, getCallback: CallbackLookup): Promise<void> {
  const parsed = parseExpression(src);
  if (!parsed.ok) {
    console.error(`[DTWIN] 表达式解析失败: ${parsed.error}(源: ${src})`);
    return;
  }
  try {
    await executeAst(parsed.ast, getCallback);
  } catch (e) {
    console.error(`[DTWIN] 表达式执行失败: ${src}`, e);
  }
}
