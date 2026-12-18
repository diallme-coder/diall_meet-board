/* Step-by-step solver for linear equations and exact fraction arithmetic.
   Runs entirely in the browser. Never uses eval(). */
(function () {
  "use strict";

  // ---------- Exact fractions ----------
  function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { const t = b; b = a % b; a = t; } return a || 1; }
  function F(n, d) {
    if (d === undefined) d = 1;
    if (d === 0) throw new Error("Division by zero is undefined.");
    if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d)) throw new Error("Those numbers are too large to handle exactly.");
    if (d < 0) { n = -n; d = -d; }
    const g = gcd(n, d);
    return { n: n / g, d: d / g };
  }
  const add = function (x, y) { return F(x.n * y.d + y.n * x.d, x.d * y.d); };
  const sub = function (x, y) { return F(x.n * y.d - y.n * x.d, x.d * y.d); };
  const mul = function (x, y) { return F(x.n * y.n, x.d * y.d); };
  const div = function (x, y) { if (y.n === 0) throw new Error("Division by zero is undefined."); return F(x.n * y.d, x.d * y.n); };
  const isZero = function (x) { return x.n === 0; };
  const neg = function (x) { return F(-x.n, x.d); };
  function fromDecimal(str) {
    const parts = str.split(".");
    if (parts.length === 1) return F(parseInt(parts[0], 10), 1);
    const dec = parts[1].slice(0, 9);
    const den = Math.pow(10, dec.length);
    return F(parseInt(parts[0] || "0", 10) * den + parseInt(dec || "0", 10), den);
  }
  function fmt(x) { return x.d === 1 ? String(x.n) : x.n + "/" + x.d; }
  function fmtDec(x) { return x.d === 1 ? "" : " ≈ " + Number((x.n / x.d).toPrecision(8)); }

  // ---------- Linear values: a·v + b ----------
  const L = function (a, b) { return { a: a, b: b }; };
  function lAdd(p, q) { return L(add(p.a, q.a), add(p.b, q.b)); }
  function lSub(p, q) { return L(sub(p.a, q.a), sub(p.b, q.b)); }
  function lMul(p, q) {
    if (!isZero(p.a) && !isZero(q.a)) throw new Error("This has a squared variable. Only linear equations are supported for now.");
    return L(add(mul(p.a, q.b), mul(q.a, p.b)), mul(p.b, q.b));
  }
  function lDiv(p, q) {
    if (!isZero(q.a)) throw new Error("A variable in the denominator isn't supported yet.");
    return L(div(p.a, q.b), div(p.b, q.b));
  }
  function lPow(base, exp) {
    if (!isZero(exp.a) || exp.b.d !== 1) throw new Error("Exponents must be whole numbers.");
    const e = exp.b.n;
    if (Math.abs(e) > 12) throw new Error("That exponent is too large.");
    if (!isZero(base.a)) {
      if (e === 1) return base;
      if (e === 0) return L(F(0), F(1));
      throw new Error("This has a squared variable. Only linear equations are supported for now.");
    }
    let r = F(1);
    for (let i = 0; i < Math.abs(e); i++) r = mul(r, base.b);
    return L(F(0), e < 0 ? div(F(1), r) : r);
  }

  function fmtLinear(p, v) {
    const out = [];
    if (!isZero(p.a)) {
      const a = p.a;
      if (a.n === 1 && a.d === 1) out.push(v);
      else if (a.n === -1 && a.d === 1) out.push("-" + v);
      else out.push((a.d === 1 ? a.n : "(" + fmt(a) + ")") + v);
    }
    if (!isZero(p.b) || out.length === 0) {
      if (out.length === 0) out.push(fmt(p.b));
      else out.push((p.b.n < 0 ? "- " : "+ ") + fmt(F(Math.abs(p.b.n), p.b.d)));
    }
    return out.join(" ");
  }

  // ---------- Tokenizer / parser ----------
  function tokenize(s) {
    const toks = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/[0-9.]/.test(c)) {
        let j = i;
        while (j < s.length && /[0-9.]/.test(s[j])) j++;
        const num = s.slice(i, j);
        if ((num.match(/\./g) || []).length > 1 || num === ".") throw new Error("“" + num + "” isn't a valid number.");
        toks.push({ t: "num", v: num }); i = j; continue;
      }
      if (/[a-z]/i.test(c)) { toks.push({ t: "var", v: c.toLowerCase() }); i++; continue; }
      if ("+-*/^()".indexOf(c) >= 0) { toks.push({ t: c }); i++; continue; }
      throw new Error("The character “" + c + "” isn't supported.");
    }
    return toks;
  }

  function parse(src, vars) {
    const toks = tokenize(src);
    let pos = 0;
    const peek = function () { return toks[pos]; };
    const take = function (t) { if (peek() && peek().t === t) { pos++; return true; } return false; };

    function expr() {
      let v = term();
      for (;;) {
        if (take("+")) v = lAdd(v, term());
        else if (take("-")) v = lSub(v, term());
        else return v;
      }
    }
    function term() {
      let v = unary();
      for (;;) {
        if (take("*")) v = lMul(v, unary());
        else if (take("/")) v = lDiv(v, unary());
        else if (peek() && (peek().t === "var" || peek().t === "(" || peek().t === "num")) v = lMul(v, power()); // implicit: 2x, 3(x+1), x2
        else return v;
      }
    }
    function unary() {
      if (take("-")) { const v = unary(); return L(neg(v.a), neg(v.b)); }
      if (take("+")) return unary();
      return power();
    }
    function power() {
      const base = atom();
      if (take("^")) return lPow(base, unary());
      return base;
    }
    function atom() {
      const tk = peek();
      if (!tk) throw new Error("The expression ends too early.");
      if (tk.t === "num") { pos++; return L(F(0), fromDecimal(tk.v)); }
      if (tk.t === "var") { pos++; vars.add(tk.v); return L(F(1), F(0)); }
      if (take("(")) {
        const v = expr();
        if (!take(")")) throw new Error("A closing parenthesis “)” is missing.");
        return v;
      }
      throw new Error("Unexpected “" + tk.t + "”.");
    }

    if (!toks.length) throw new Error("Type an equation or expression first.");
    const v = expr();
    if (pos < toks.length) throw new Error("Couldn't read the part starting at “" + (toks[pos].v || toks[pos].t) + "”.");
    return v;
  }

  function normalize(s) {
    return String(s).replace(/[−–—]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/").replace(/\*\*/g, "^").trim();
  }

  function solve(input) {
    try {
      const s = normalize(input);
      if (s.length > 200) throw new Error("Please keep it under 200 characters.");
      const sides = s.split("=");
      if (sides.length > 2) throw new Error("Use only one equals sign.");
      const vars = new Set();
      const steps = [];

      if (sides.length === 1) {
        const p = parse(sides[0], vars);
        if (vars.size > 1) throw new Error("Use only one variable letter.");
        const v = vars.values().next().value;
        if (v && !isZero(p.a)) {
          return { ok: true, steps: [{ why: "Combine like terms and multiply out parentheses.", math: s + "  =  " + fmtLinear(p, v) }], answer: fmtLinear(p, v) };
        }
        steps.push({ why: "Work inside parentheses first, then exponents, then × and ÷, then + and − (order of operations).", math: s });
        if (p.b.d !== 1) steps.push({ why: "Write the result as a fraction in lowest terms.", math: fmt(p.b) });
        return { ok: true, steps: steps, answer: fmt(p.b) + fmtDec(p.b) };
      }

      if (!sides[0].trim() || !sides[1].trim()) throw new Error("Both sides of the equals sign need something on them.");
      const left = parse(sides[0], vars), right = parse(sides[1], vars);
      if (vars.size === 0) {
        const same = isZero(sub(left.b, right.b));
        return { ok: true, steps: [{ why: "Evaluate both sides.", math: fmt(left.b) + (same ? " = " : " ≠ ") + fmt(right.b) }], answer: same ? "True" : "False" };
      }
      if (vars.size > 1) throw new Error("Use only one variable letter.");
      const v = vars.values().next().value;

      const lt = fmtLinear(left, v), rt = fmtLinear(right, v);
      if (lt.replace(/\s/g, "") !== sides[0].replace(/\s/g, "") || rt.replace(/\s/g, "") !== sides[1].replace(/\s/g, "")) {
        steps.push({ why: "Simplify each side: multiply out parentheses and combine like terms.", math: lt + " = " + rt });
      }
      const a = sub(left.a, right.a);
      if (!isZero(right.a)) {
        const term = fmtLinear(L(right.a, F(0)), v);
        steps.push({ why: "Get every " + v + " term on the left: subtract " + term + " from both sides.", math: fmtLinear(L(a, left.b), v) + " = " + fmt(right.b) });
      }
      if (isZero(a)) {
        const same = isZero(sub(left.b, right.b));
        if (isZero(right.a)) steps.push({ why: "The " + v + " terms cancel out.", math: fmt(left.b) + (same ? " = " : " ≠ ") + fmt(right.b) });
        return { ok: true, steps: steps, answer: same ? "Every value of " + v + " works (infinitely many solutions)." : "No solution: the two sides can never be equal." };
      }
      const rhs = sub(right.b, left.b);
      if (!isZero(left.b)) {
        steps.push({ why: (left.b.n > 0 ? "Subtract " + fmt(left.b) : "Add " + fmt(neg(left.b))) + " on both sides to get the " + v + " term by itself.", math: fmtLinear(L(a, F(0)), v) + " = " + fmt(rhs) });
      }
      const val = div(rhs, a);
      if (!(a.n === 1 && a.d === 1)) steps.push({ why: "Divide both sides by " + fmt(a) + ".", math: v + " = " + fmt(val) });
      const lc = add(mul(left.a, val), left.b), rc = add(mul(right.a, val), right.b);
      steps.push({ why: "Check: put " + v + " = " + fmt(val) + " back into the original equation.", math: "left = " + fmt(lc) + ",  right = " + fmt(rc) + (isZero(sub(lc, rc)) ? "  ✓" : "") });
      return { ok: true, steps: steps, answer: v + " = " + fmt(val) + fmtDec(val) };
    } catch (err) {
      return { ok: false, error: err.message || "Couldn't solve that." };
    }
  }

  window.SSCSolver = { solve: solve };
})();
