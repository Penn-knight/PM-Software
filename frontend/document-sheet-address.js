const addressPattern = /^[A-Z]{1,3}[1-9]\d{0,6}$/;
export const rowLimit = 1048576;
export const columnLimit = 16384;

export function address(row, column) {
  let label = '';
  for (let n = column + 1; n; n = Math.floor((n - 1) / 26)) {
    label = String.fromCharCode(65 + (n - 1) % 26) + label;
  }
  return label + String(row + 1);
}

export function position(key) {
  if (!addressPattern.test(key)) return null;
  const letters = key.match(/^[A-Z]+/)[0];
  let column = 0;
  for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
  const row = Number(key.slice(letters.length)) - 1;
  return row < rowLimit && column <= columnLimit ? { row, column: column - 1 } : null;
}
