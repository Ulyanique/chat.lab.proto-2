/** Safe arithmetic evaluator (recursive descent) — no eval(). */
const FUNCS: Record<string, (x: number) => number> = {
  sqrt: Math.sqrt,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  log: Math.log10,
  ln: Math.log,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
};

export function calculate(input: string): number {
  const src = input.replace(/,/g, ".").replace(/×/g, "*").replace(/÷/g, "/");
  let pos = 0;
  const peek = () => {
    while (src[pos] === " ") pos++;
    return src[pos];
  };
  const fail = (m: string): never => {
    throw new Error(`Calculator: ${m}`);
  };

  function expr(): number {
    let v = term();
    for (;;) {
      const c = peek();
      if (c === "+") (pos++, (v += term()));
      else if (c === "-") (pos++, (v -= term()));
      else return v;
    }
  }
  function term(): number {
    let v = power();
    for (;;) {
      const c = peek();
      if (c === "*") (pos++, (v *= power()));
      else if (c === "/") {
        pos++;
        const d = power();
        if (d === 0) fail("division by zero");
        v /= d;
      } else if (c === "%") (pos++, (v %= power()));
      else return v;
    }
  }
  function power(): number {
    const base = unary();
    if (peek() === "^") {
      pos++;
      return Math.pow(base, power());
    }
    return base;
  }
  function unary(): number {
    if (peek() === "-") return pos++, -unary();
    if (peek() === "+") return pos++, unary();
    return atom();
  }
  function atom(): number {
    const c = peek();
    if (c === "(") {
      pos++;
      const v = expr();
      if (peek() !== ")") fail("missing )");
      pos++;
      return v;
    }
    const num = /^\d+(\.\d+)?/.exec(src.slice(pos));
    if (num) return (pos += num[0].length), parseFloat(num[0]);
    const id = /^[a-z]+/i.exec(src.slice(pos));
    if (id) {
      const name = id[0].toLowerCase();
      pos += name.length;
      if (name === "pi") return Math.PI;
      if (name === "e") return Math.E;
      const fn = FUNCS[name];
      if (!fn) fail(`unknown function ${name}`);
      if (peek() !== "(") fail("expected (");
      pos++;
      const v = expr();
      if (peek() !== ")") fail("missing )");
      pos++;
      return fn(v);
    }
    return fail(`unexpected '${c ?? "end"}'`);
  }

  const result = expr();
  if (pos < src.trimEnd().length) fail(`unexpected '${src[pos]}'`);
  if (!Number.isFinite(result)) fail("result is not finite");
  return Math.round(result * 1e10) / 1e10;
}
