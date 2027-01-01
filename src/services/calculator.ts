/** Works out a sum such as "120×3+50". Returns null when it is not a complete sum. */
export function evaluate(text: string): number | null {
  const tokens = text.replace(/[,\s]/g, '').match(/\d+\.?\d*|\.\d+|[+−×÷%]|./g) ?? [];
  let at = 0;
  const number = (): number => {
    if (tokens[at] === '−') { at += 1; return -number(); }
    const value = /\d/.test(tokens[at] ?? '') ? Number(tokens[at]) : NaN;
    at += 1;
    let result = value;
    while (tokens[at] === '%') { result /= 100; at += 1; }
    return result;
  };
  const product = (): number => {
    let result = number();
    while (tokens[at] === '×' || tokens[at] === '÷') result = tokens[at++] === '×' ? result * number() : result / number();
    return result;
  };
  let total = product();
  while (tokens[at] === '+' || tokens[at] === '−') total = tokens[at++] === '+' ? total + product() : total - product();
  return at >= tokens.length && Number.isFinite(total) ? Number(total.toFixed(10)) : null;
}

/** The display after one key. `fresh` means the next digit starts a new number. */
export function pressKey(display: string, key: string, fresh: boolean): { display: string; fresh: boolean } {
  if (key === 'C') return { display: '0', fresh: true };
  if (key === '⌫') return { display: fresh ? '0' : display.slice(0, -1) || '0', fresh: false };
  if (key === '=') {
    const result = evaluate(display);
    return { display: result === null ? display : String(result).replace('-', '−'), fresh: result !== null };
  }
  if ('+−×÷%'.includes(key)) {
    return { display: (key === '%' ? display : display.replace(/[+−×÷]$/, '')) + key, fresh: false };
  }
  const before = fresh || display === '0' ? (key === '.' ? '0' : '') : display;
  if (key === '.' && /\.\d*$/.test(before)) return { display, fresh: false };
  const next = before + key;
  return { display: /^0+$/.test(next) ? '0' : next, fresh: false };
}
