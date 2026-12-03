export type Expression = string | Expression[];
export type List = Expression[];

export function readExpression(source: string): List {
  const stack: List[] = [];
  let root: List | undefined;
  let tokens = 0;
  let index = source.charCodeAt(0) === 0xfeff ? 1 : 0;

  while (index < source.length) {
    const char = source[index++];
    if (/\s/.test(char)) continue;
    if (++tokens > 1_500_000) throw new Error('基板データの要素数が処理上限を超えています。');
    const parent = stack.at(-1);

    if (char === '(') {
      if (stack.length >= 96 || (!parent && root)) throw new Error('基板の構文が不正です。');
      const list: List = [];
      if (parent) parent.push(list);
      else root = list;
      stack.push(list);
    } else if (char === ')') {
      if (!stack.pop()) throw new Error('基板の括弧が対応していません。');
    } else {
      if (!parent) throw new Error('基板の構文が不正です。');
      const start = index - 1;
      if (char !== '"') {
        while (index < source.length && !/[\s()"]/.test(source[index])) index++;
        parent.push(source.slice(start, index));
        continue;
      }

      let value = '';
      let literalStart = index;
      let closed = false;
      while (index < source.length) {
        const next = source[index++];
        if (next === '"') {
          value += source.slice(literalStart, index - 1);
          closed = true;
          break;
        }
        if (next === '\\' && index < source.length) {
          const escape = source[index++];
          const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' };
          value += source.slice(literalStart, index - 2) + (escapes[escape] ?? ('\\' + escape));
          literalStart = index;
        }
      }
      if (!closed) throw new Error('基板内の引用符が閉じていません。');
      parent.push(value);
    }
  }

  if (!root || stack.length !== 0) throw new Error('基板の括弧が対応していません。');
  return root;
}

export function atom(node: List | undefined, index: number): string | undefined {
  const value = node?.[index];
  return typeof value === 'string' ? value : undefined;
}

export function lists(node: List): List[] {
  return node.filter(Array.isArray);
}

export function field(node: List, name: string): List | undefined {
  return node.find((item): item is List => Array.isArray(item) && item[0] === name);
}

export function valueOf(node: List, name: string): string | undefined {
  return atom(field(node, name), 1);
}
