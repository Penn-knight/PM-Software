import {renderFormula} from './document-word-formula.js?v=1';

const mathNS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
export function officeMathSource(node) {
  const children = [...node.children].filter(item => item.namespaceURI === mathNS && !item.localName.endsWith('Pr'));
  const field = name => children.filter(item => item.localName === name).map(officeMathSource).join('');
  const body = () => children.map(officeMathSource).join('');
  switch (node.localName) {
    case 't': return node.textContent.replace(/[\\{}%#&_^$]/g, ch => ch === '\\' ? '\\backslash ' : '\\' + ch);
    case 'f': return '\\frac{' + field('num') + '}{' + field('den') + '}';
    case 'rad': return '\\sqrt' + (field('deg') ? '[' + field('deg') + ']' : '') + '{' + field('e') + '}';
    case 'sSub': return '{' + field('e') + '}_{' + field('sub') + '}';
    case 'sSup': return '{' + field('e') + '}^{' + field('sup') + '}';
    case 'sSubSup': return '{' + field('e') + '}_{' + field('sub') + '}^{' + field('sup') + '}';
    case 'limLow': return '\\underset{' + field('lim') + '}{' + field('e') + '}';
    case 'limUpp': return '\\overset{' + field('lim') + '}{' + field('e') + '}';
    case 'mr': return children.map(officeMathSource).join(' & ');
    case 'm': return '\\begin{matrix}' + children.map(officeMathSource).join(' \\\\ ') + '\\end{matrix}';
    case 'nary': {
      const symbol = node.getElementsByTagNameNS(mathNS, 'chr')[0]?.getAttributeNS(mathNS, 'val') || '∫';
      return symbol + (field('sub') ? '_{' + field('sub') + '}' : '') + (field('sup') ? '^{' + field('sup') + '}' : '') + field('e');
    }
    case 'd': {
      const fence = (name, defaultValue) => node.getElementsByTagNameNS(mathNS, name)[0]?.getAttributeNS(mathNS,'val') ?? defaultValue;
      const delimiter = value => value ? value.replace(/[{}]/g,'\\$&') : '.';
      return '\\left' + delimiter(fence('begChr','(')) + body() + '\\right' + delimiter(fence('endChr',')'));
    }
    default: return body();
  }
}

// Word uses Office Math; the editor uses MathML. Keep the original TeX in a
// hidden character run so an exported file can be edited again after import.
export async function formulaRuns(D, source) {
  const root = document.createElement('span');
  // An imported, unsupported expression must still survive an export.
  try { await renderFormula(source, root); } catch { /* keep the TeX below */ }
  function convert(node) {
    const children = Array.from(node.children);
    const flatten = () => children.flatMap(convert);
    const [base, lower, upper] = children;
    switch (node.localName) {
      case 'math': case 'mrow': case 'mstyle': case 'mpadded': return flatten();
      case 'mi': case 'mo': case 'mn': case 'mtext': case 'ms': return [new D.MathRun(node.textContent)];
      case 'mspace': return [new D.MathRun(' ')];
      case 'mfrac': return [new D.MathFraction({numerator:convert(base), denominator:convert(lower)})];
      case 'msqrt': return [new D.MathRadical({children:flatten()})];
      case 'mroot': return [new D.MathRadical({children:convert(base), degree:convert(lower)})];
      case 'msub': return [new D.MathSubScript({children:convert(base), subScript:convert(lower)})];
      case 'msup': return [new D.MathSuperScript({children:convert(base), superScript:convert(lower)})];
      case 'msubsup': return [new D.MathSubSuperScript({children:convert(base), subScript:convert(lower), superScript:convert(upper)})];
      case 'munder': return [new D.MathLimitLower({children:convert(base), limit:convert(lower)})];
      case 'mover': return [new D.MathLimitUpper({children:convert(base), limit:convert(lower)})];
      case 'munderover': return [new D.MathLimitUpper({
        children:[new D.MathLimitLower({children:convert(base), limit:convert(lower)})], limit:convert(upper),
      })];
      case 'mtable': return [new D.BuilderElement({name:'m:m',children:children.map(row => new D.BuilderElement({
        name:'m:mr', children:Array.from(row.children, cell => new D.BuilderElement({name:'m:e',children:convert(cell)})),
      }))})];
      case 'mtd': return flatten();
      default: return children.length ? flatten() : [new D.MathRun(node.textContent)];
    }
  }
  return [
    new D.Math({children:root.querySelector('math') ? convert(root.querySelector('math')) : [new D.MathRun(source)]}),
    new D.TextRun({style:'PMFormulaSource', vanish:true, text:source}),
  ];
}
