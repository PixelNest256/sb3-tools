/* SCL/1 tokenizer and cursor (port of scratch_hl/lexer.py). */
(function (root) {
  'use strict';
  const SCL = root.SCL = root.SCL || {};
  const { SclError, parseJson } = SCL;

  const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*/;
  const NUM_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/;
  const PUNCT = new Set('{}()[]<>=,:;+-*/%~#!&|^?.@'.split(''));

  function tokenize(src) {
    const out = [];
    let i = 0, line = 1;
    const n = src.length;
    while (i < n) {
      const ch = src[i];
      if (ch === '\n') { line++; i++; continue; }
      if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
      if (src.startsWith('//', i)) {
        const j = src.indexOf('\n', i);
        i = j < 0 ? n : j;
        continue;
      }
      if (ch === '"') {
        let j = i + 1, closed = false;
        while (j < n) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === '"') { j++; closed = true; break; }
          if (src[j] === '\n') throw new SclError('unterminated string at line ' + line);
          j++;
        }
        if (!closed) throw new SclError('unterminated string at line ' + line);
        const text = src.slice(i, j);
        try { JSON.parse(text); } catch (e) { throw new SclError('bad string literal at line ' + line + ': ' + e.message); }
        out.push({ kind: 'str', text, line });
        i = j;
        continue;
      }
      if (ch === '@') {
        const m = IDENT_RE.exec(src.slice(i + 1));
        if (!m) throw new SclError("stray '@' at line " + line);
        out.push({ kind: 'at', text: m[0], line });
        i += 1 + m[0].length;
        continue;
      }
      const digit = ch >= '0' && ch <= '9';
      if (digit || (ch === '-' && i + 1 < n && src[i + 1] >= '0' && src[i + 1] <= '9')) {
        const m = NUM_RE.exec(src.slice(i));
        if (m) {
          out.push({ kind: 'num', text: m[0], line });
          i += m[0].length;
          continue;
        }
      }
      const mid = IDENT_RE.exec(src.slice(i));
      if (mid) {
        const word = mid[0];
        out.push({ kind: ['true', 'false', 'null'].includes(word) ? 'kw' : 'id', text: word, line });
        i += word.length;
        continue;
      }
      if (PUNCT.has(ch)) {
        out.push({ kind: 'punct', text: ch, line });
        i++;
        continue;
      }
      throw new SclError('unexpected character ' + JSON.stringify(ch) + ' at line ' + line);
    }
    return out;
  }
  SCL.tokenize = tokenize;

  class Cursor {
    constructor(tokens, pos = 0) { this.tokens = tokens; this.pos = pos; }
    peek(offset = 0) {
      const idx = this.pos + offset;
      return idx < this.tokens.length ? this.tokens[idx] : null;
    }
    next() {
      const t = this.peek();
      if (t === null) throw new SclError('unexpected end of input');
      this.pos++;
      return t;
    }
    atEnd() { return this.pos >= this.tokens.length; }
    atPunct(ch) { const t = this.peek(); return t !== null && t.kind === 'punct' && t.text === ch; }
    atAt(name) { const t = this.peek(); return t !== null && t.kind === 'at' && t.text === name; }
    atWord(word) { const t = this.peek(); return t !== null && (t.kind === 'id' || t.kind === 'kw') && t.text === word; }
    eatPunct(ch) { if (this.atPunct(ch)) { this.pos++; return true; } return false; }
    expectPunct(ch) {
      const t = this.peek();
      if (t === null || t.kind !== 'punct' || t.text !== ch) {
        const got = t === null ? 'end of input' : JSON.stringify(t.text);
        throw new SclError(`expected ${JSON.stringify(ch)}, got ${got} at line ${t ? t.line : 0}`);
      }
      this.pos++;
      return t;
    }
    expectAt(name) {
      const t = this.peek();
      if (t === null || t.kind !== 'at' || t.text !== name) {
        const got = t === null ? 'end of input' : JSON.stringify(t.text);
        throw new SclError(`expected @${name}, got ${got} at line ${t ? t.line : 0}`);
      }
      this.pos++;
      return t;
    }
    expectStr() {
      const t = this.next();
      if (t.kind !== 'str') throw new SclError(`expected string, got ${JSON.stringify(t.text)} at line ${t.line}`);
      return JSON.parse(t.text);
    }
    expectStrOrId() {
      const t = this.next();
      if (t.kind === 'str') return JSON.parse(t.text);
      if (t.kind === 'id') return t.text;
      throw new SclError(`expected string or identifier, got ${JSON.stringify(t.text)} at line ${t.line}`);
    }
    expectNum() {
      const t = this.next();
      if (t.kind !== 'num') throw new SclError(`expected number, got ${JSON.stringify(t.text)} at line ${t.line}`);
      return Number(t.text);
    }
    balanced(openCh, closeCh) {
      this.expectPunct(openCh);
      let depth = 1;
      const inner = [];
      while (depth > 0) {
        const t = this.next();
        if (t.kind === 'punct' && t.text === openCh) depth++;
        else if (t.kind === 'punct' && t.text === closeCh) {
          depth--;
          if (depth === 0) return inner;
        }
        inner.push(t);
      }
      throw new SclError('unbalanced delimiters');
    }
    parseJsonValue() {
      const t = this.peek();
      if (t === null) throw new SclError('expected JSON value, got end of input');
      if (t.kind === 'str' || t.kind === 'num') return parseJson(this.next().text);
      if (t.kind === 'kw') {
        this.next();
        return { true: true, false: false, null: null }[t.text];
      }
      if (t.kind === 'punct' && t.text === '[') {
        this.next();
        const items = [];
        while (!this.atPunct(']')) {
          items.push(this.parseJsonValue());
          if (!this.eatPunct(',')) break;
        }
        this.expectPunct(']');
        return items;
      }
      if (t.kind === 'punct' && t.text === '{') {
        this.next();
        const obj = {};
        while (!this.atPunct('}')) {
          const key = this.expectStr();
          this.expectPunct(':');
          obj[key] = this.parseJsonValue();
          if (!this.eatPunct(',')) break;
        }
        this.expectPunct('}');
        return obj;
      }
      throw new SclError(`expected JSON value, got ${JSON.stringify(t.text)} at line ${t.line}`);
    }
  }
  SCL.Cursor = Cursor;
  SCL.parseJsonLiteral = tokens => {
    const c = new Cursor(tokens);
    const val = c.parseJsonValue();
    if (!c.atEnd()) throw new SclError('extra tokens in JSON literal');
    return val;
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = SCL;
})(typeof globalThis !== 'undefined' ? globalThis : this);
