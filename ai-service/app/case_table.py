"""Read the case table shared by the generation form and the role prompts."""
import re


COLUMNS = ("序号", "模块", "测试点", "等级", "前置条件", "操作步骤", "预期结果", "备注")
HEADER = "| " + " | ".join(COLUMNS) + " |"


def _cells(line: str) -> list[str]:
    tokens = re.findall(r"\\.|.", line.strip().removeprefix("|"))
    if tokens and tokens[-1] == "|":
        tokens.pop()
    values = [""]
    for token in tokens:
        if token == "|":
            values.append("")
        else:
            values[-1] += "|" if token == r"\|" else token
    return [re.sub(r"<br\s*/?>", "\n", value.strip(), flags=re.I) for value in values]


def read_case_table(content: str, truncated: bool) -> tuple[list[dict], bool]:
    lines = content.strip().splitlines()
    rows = []
    found = False
    in_table = False
    footer = []
    for index, line in enumerate(lines):
        if "|" in line:
            cells = _cells(line)
            if tuple(cells) == COLUMNS:
                separator = _cells(lines[index + 1]) if index + 1 < len(lines) else []
                if len(separator) != len(COLUMNS) or not all(re.fullmatch(r":?-{3,}:?", cell) for cell in separator):
                    raise ValueError("用例表头下方缺少八列 Markdown 分隔行")
                in_table = found = True
                continue
            if in_table and all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells):
                continue
            if in_table:
                if truncated and index == len(lines) - 1 and (len(cells) != len(COLUMNS) or not line.rstrip().endswith("|")):
                    break
                if len(cells) != len(COLUMNS):
                    raise ValueError(f"用例表第 {index + 1} 行有 {len(cells)} 列，需要八列")
                number, module, title, priority, precondition, action, expected, remark = cells
                if not all((number, module, title, priority, action, expected)):
                    raise ValueError(f"用例表第 {index + 1} 行缺少序号、模块、测试点、等级、操作步骤或预期结果")
                actions = re.split(r"\n(?=\s*\d+[.．、](?!\d))", action)
                results = re.split(r"\n(?=\s*\d+[.．、](?!\d))", expected)
                if len(actions) != len(results):
                    actions, results = [action], [expected]
                rows.append({
                    "module_name": module, "title": title, "priority": priority,
                    "precondition": precondition, "remark": remark,
                    "steps": [{"action": a, "expected_result": e} for a, e in zip(actions, results)],
                })
                continue
        in_table = False
        if found:
            footer.append(line)
    if not found:
        raise ValueError(f"未找到标准八列用例表，要求表头为 {HEADER}")
    footer_text = "\n".join(footer)
    finished = re.search(r"无需继续生成|无剩余未覆盖|(?:未覆盖|待生成)(?:的)?(?:子)?模块(?:清单)?[：:]\s*无(?:[。\s]|$)", footer_text)
    more = not finished and bool(re.search(r"继续生成|待续|剩余未覆盖|待生成模块", footer_text))
    return rows, more
