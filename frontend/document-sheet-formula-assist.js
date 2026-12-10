export const sheetFunctionCatalog = [
  ['数学','SUM','求和','A1:A10'],
  ['数学','SUMIF','按单条件求和','A1:A10, ">0", B1:B10'],
  ['数学','SUMIFS','按多条件求和','C1:C10, A1:A10, "A", B1:B10, ">0"'],
  ['数学','SUMPRODUCT','数组乘积之和','A1:A10, B1:B10'],
  ['数学','ROUND','四舍五入','A1, 2'],
  ['数学','ROUNDUP','向上舍入','A1, 2'],
  ['数学','ROUNDDOWN','向下舍入','A1, 2'],
  ['数学','ABS','绝对值','A1'],
  ['数学','INT','向下取整','A1'],
  ['数学','MOD','求余数','A1, 2'],
  ['数学','CEILING','向上舍入到倍数','A1, 5'],
  ['数学','FLOOR','向下舍入到倍数','A1, 5'],
  ['数学','POWER','幂运算','A1, 2'],
  ['数学','SQRT','平方根','A1'],
  ['数学','PRODUCT','连乘积','A1:A10'],
  ['数学','RAND','0 到 1 随机数',''],
  ['数学','RANDBETWEEN','区间随机整数','1, 100'],
  ['数学','PI','圆周率 π',''],
  ['数学','SIGN','数值正负符号','A1'],
  ['数学','SUBTOTAL','分类汇总（忽略隐藏行）','9, A2:A20'],
  ['统计','AVERAGE','算术平均值','A1:A10'],
  ['统计','AVERAGEIF','按条件求平均','A1:A10, ">0", B1:B10'],
  ['统计','COUNT','统计数字个数','A1:A10'],
  ['统计','COUNTA','统计非空单元格','A1:A10'],
  ['统计','COUNTBLANK','统计空白单元格','A1:A10'],
  ['统计','COUNTIF','按单条件计数','A1:A10, ">0"'],
  ['统计','COUNTIFS','按多条件计数','A1:A10, "完成", B1:B10, ">0"'],
  ['统计','MAX','最大值','A1:A10'],
  ['统计','MIN','最小值','A1:A10'],
  ['统计','MEDIAN','中位数','A1:A10'],
  ['统计','MODE','众数','A1:A10'],
  ['统计','STDEV','样本标准差','A1:A10'],
  ['统计','VAR','样本方差','A1:A10'],
  ['统计','RANK','数值排名','A1, A1:A10, 0'],
  ['统计','LARGE','第 K 个最大值','A1:A10, 2'],
  ['统计','SMALL','第 K 个最小值','A1:A10, 2'],
  ['逻辑','IF','条件判断','A1>0, "通过", "未通过"'],
  ['逻辑','IFS','多条件顺序判断','A1>=90, "优秀", A1>=60, "合格", TRUE, "待提升"'],
  ['逻辑','IFERROR','错误回退值','A1/B1, 0'],
  ['逻辑','IFNA','仅处理 #N/A 错误','VLOOKUP(A1, D1:E10, 2, FALSE), "-"'],
  ['逻辑','AND','同时满足所有条件','A1>0, B1>0'],
  ['逻辑','OR','满足任一条件','A1>0, B1>0'],
  ['逻辑','NOT','逻辑取反','A1="关闭"'],
  ['逻辑','SWITCH','按值分支匹配','A1, "P0", "紧急", "P1", "高", "普通"'],
  ['查找与引用','VLOOKUP','按首列垂直查找','A1, D1:F10, 2, FALSE'],
  ['查找与引用','HLOOKUP','按首行水平查找','A1, D1:M3, 2, FALSE'],
  ['查找与引用','INDEX','按行列位置取值','A1:C10, 2, 1'],
  ['查找与引用','MATCH','查找值所在序号','A1, D1:D10, 0'],
  ['查找与引用','CHOOSE','按序号选取参数','A1, "一", "二", "三"'],
  ['查找与引用','OFFSET','按偏移量返回引用','A1, 1, 2'],
  ['查找与引用','ROW','返回行号','A1'],
  ['查找与引用','COLUMN','返回列号','A1'],
  ['查找与引用','ROWS','区域行数','A1:A10'],
  ['查找与引用','COLUMNS','区域列数','A1:E1'],
  ['文本','LEN','字符长度','A1'],
  ['文本','LEFT','从左侧截取','A1, 2'],
  ['文本','RIGHT','从右侧截取','A1, 2'],
  ['文本','MID','从指定位置截取','A1, 2, 3'],
  ['文本','FIND','查找子串位置（区分大小写）','"关键词", A1'],
  ['文本','SEARCH','查找子串位置（不区分大小写）','"key", A1'],
  ['文本','SUBSTITUTE','替换指定文本','A1, "旧", "新"'],
  ['文本','REPLACE','按位置替换字符','A1, 1, 3, "新"'],
  ['文本','CONCATENATE','连接多个文本','A1, B1'],
  ['文本','TEXT','按格式转为文本','A1, "yyyy-mm-dd"'],
  ['文本','VALUE','文本转为数字','A1'],
  ['文本','TRIM','去除首尾及多余空格','A1'],
  ['文本','UPPER','转为大写字母','A1'],
  ['文本','LOWER','转为小写字母','A1'],
  ['文本','PROPER','单词首字母大写','A1'],
  ['文本','REPT','重复文本指定次数','"★", A1'],
  ['日期与时间','TODAY','今天的日期',''],
  ['日期与时间','NOW','当前日期和时间',''],
  ['日期与时间','DATE','构造日期','2026, 11, 28'],
  ['日期与时间','TIME','构造时间','9, 30, 0'],
  ['日期与时间','YEAR','提取年份','A1'],
  ['日期与时间','MONTH','提取月份','A1'],
  ['日期与时间','DAY','提取日','A1'],
  ['日期与时间','WEEKDAY','星期几（1-7）','A1, 2'],
  ['日期与时间','DAYS','两日期相差天数','B1, A1'],
  ['日期与时间','EDATE','偏移指定月数后的日期','A1, 3'],
  ['日期与时间','EOMONTH','某月最后一天','A1, 0'],
  ['日期与时间','NETWORKDAYS','两日期间工作日天数','A1, B1'],
  ['财务','PMT','等额每期还款额','0.05/12, 36, -100000'],
  ['财务','FV','投资未来值','0.05/12, 12, -1000'],
  ['财务','PV','投资现值','0.05/12, 12, -1000'],
  ['财务','NPV','净现值','0.08, B2:B6'],
  ['财务','IRR','内部收益率','B1:B6'],
  ['信息','ISBLANK','判断是否为空','A1'],
  ['信息','ISNUMBER','判断是否为数字','A1'],
  ['信息','ISTEXT','判断是否为文本','A1'],
  ['信息','ISERROR','判断是否出错','A1'],
  ['信息','ISNA','判断是否为 #N/A','A1'],
  ['信息','TYPE','返回数据类型编码','A1'],
  ['工程','DEC2BIN','十进制转二进制','A1'],
  ['工程','BIN2DEC','二进制转十进制','A1'],
  ['工程','DEC2HEX','十进制转十六进制','A1'],
  ['工程','HEX2DEC','十六进制转十进制','A1'],
  ['工程','CONVERT','单位换算','A1, "m", "cm"'],
  ['数据库','DSUM','数据库条件求和','A1:D10, "金额", F1:F2'],
  ['数据库','DCOUNT','数据库条件计数','A1:D10, "金额", F1:F2'],
  ['数据库','DAVERAGE','数据库条件平均','A1:D10, "金额", F1:F2'],
  ['实用函数','HYPERLINK','创建超链接','"https://example.com", "打开链接"'],
  ['实用函数','UNIQUE','区域去重','A1:A20'],
  ['实用函数','FILTER','按条件筛选区域','A2:C20, B2:B20="进行中"'],
];

export function formulaTokenAt(value, caret) {
  if (typeof value !== 'string' || !value.startsWith('=')) return null;
  const before = value.slice(0, caret);
  const match = /(?:^|[=(,+\-*/:<>&;\s])([A-Za-z][A-Za-z0-9_]*)$/.exec(before);
  if (!match) return null;
  return {
    token: match[1],
    start: caret - match[1].length,
    end: caret
  };
}

export function canAcceptCellReference(value, caret) {
  if (typeof value !== 'string' || !value.startsWith('=')) return false;
  const before = value.slice(0, caret);
  return /[=(,+\-*/:<>&;\s]$/.test(before);
}

export function mountFormulaAssist({ editor }) {
  const panel = document.createElement('div');
  panel.className = 'sheet-formula-suggest';
  panel.setAttribute('role', 'listbox');
  panel.setAttribute('aria-label', '公式联想');
  panel.hidden = true;
  editor.append(panel);

  let activeInput = null, items = [], selectedIndex = 0, currentToken = null;

  function hide() {
    panel.hidden = true;
    panel.replaceChildren();
    items = [];
    selectedIndex = 0;
    currentToken = null;
    activeInput = null;
  }

  function highlight(index) {
    if (!items.length) return;
    selectedIndex = (index + items.length) % items.length;
    [...panel.children].forEach((node, i) => {
      node.setAttribute('aria-selected', String(i === selectedIndex));
      if (i === selectedIndex) node.scrollIntoView({ block: 'nearest' });
    });
  }

  function applyChoice(entry) {
    if (!activeInput || !currentToken) return;
    const input = activeInput;
    const insertion = entry[1] + '(';
    const before = input.value.slice(0, currentToken.start);
    const after = input.value.slice(currentToken.end);
    input.value = before + insertion + after;
    const nextPos = before.length + insertion.length;
    input.focus({ preventScroll: true });
    input.setSelectionRange(nextPos, nextPos);
    hide();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function update(input) {
    if (!input || !input.isConnected || input.readOnly) { hide(); return; }
    const caret = input.selectionStart ?? input.value.length;
    const found = formulaTokenAt(input.value, caret);
    if (!found) { hide(); return; }
    const q = found.token.toUpperCase();
    const matches = sheetFunctionCatalog
      .filter(([, name]) => name.startsWith(q))
      .concat(sheetFunctionCatalog.filter(([, name]) => !name.startsWith(q) && name.includes(q)))
      .slice(0, 8);
    if (!matches.length) { hide(); return; }
    activeInput = input;
    currentToken = found;
    items = matches;
    selectedIndex = 0;
    panel.replaceChildren();
    matches.forEach((entry, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(idx === 0));
      btn.onmousedown = e => e.preventDefault();
      btn.onclick = () => applyChoice(entry);
      const name = document.createElement('strong');
      name.textContent = entry[1];
      const sig = document.createElement('code');
      sig.textContent = '(' + entry[3] + ')';
      const desc = document.createElement('span');
      desc.textContent = entry[2];
      btn.append(name, sig, desc);
      panel.append(btn);
    });
    panel.hidden = false;
    const rect = input.getBoundingClientRect();
    const hostRect = editor.getBoundingClientRect();
    const left = Math.max(6, Math.min(rect.left - hostRect.left, editor.clientWidth - panel.offsetWidth - 6));
    const belowTop = rect.bottom - hostRect.top + 3;
    const top = belowTop + panel.offsetHeight <= editor.clientHeight - 6
      ? belowTop
      : Math.max(6, rect.top - hostRect.top - panel.offsetHeight - 3);
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
  }

  function handleKeydown(e) {
    if (panel.hidden || !items.length) return false;
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); highlight(selectedIndex + 1); return true; }
    if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); highlight(selectedIndex - 1); return true; }
    if (e.key === 'Tab' || e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      applyChoice(items[selectedIndex]);
      return true;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); return true; }
    return false;
  }

  return {
    update,
    hide,
    isOpen: () => !panel.hidden,
    handleKeydown,
    destroy() { panel.remove(); }
  };
}
