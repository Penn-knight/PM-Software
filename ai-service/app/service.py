"""
AI Service - FastAPI application for test case generation and bug analysis.
Supports real OpenAI-compatible LLM providers (DeepSeek, OpenAI, Qwen, Moonshot, Zhipu, etc.)
using per-project API settings and expert role prompts, with local mock fallback when no API key is configured.
"""
import asyncio
import base64
import io
import json
import logging
import os
import re
import time
import xml.etree.ElementTree as ET
import zipfile
import zlib
from pathlib import Path
from typing import Any, Literal

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("ai-service")

app = FastAPI(title="AI Service", version="1.4.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Schemas ────────────────────────────────────────────────────────────────

VALID_PRIORITIES = {"P0", "P1", "P2", "P3"}
VALID_CASE_TYPES = {"functional", "api", "ui", "performance", "security", "compatibility", "other"}

GENERATION_TYPE_LABELS = {
    "case_generation": "用例生成",
    "case_optimization": "用例优化",
    "test_point_generation": "测试点用例生成",
    "defect_to_case": "缺陷转用例",
    "bug_report_analysis": "bug报告分析",
    "test_case_analysis": "测试用例分析",
    "performance_report_analysis": "性能测试报告分析",
    "test_plan_analysis": "测试计划分析",
    "special_report_analysis": "通用专项报告分析",
    "translation_proofreading": "文本翻译校对",
}

EXPERT_ROLE_LABELS = {
    "mobile_game": "手游资深专家",
    "game_platform": "平台资深专家",
    "h5_web": "H5/Web资深专家",
    "indie_game": "独立游戏资深专家",
}

PROVIDER_PRESETS: list[tuple[tuple[str, ...], str, str, str]] = [
    (("deepseek", "深度求索"), "deepseek", "https://api.deepseek.com/v1", "deepseek-chat"),
    (("openai", "gpt", "chatgpt"), "openai", "https://api.openai.com/v1", "gpt-4o-mini"),
    (("qwen", "通义", "dashscope", "阿里"), "qwen", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-plus"),
    (("moonshot", "kimi"), "moonshot", "https://api.moonshot.cn/v1", "moonshot-v1-32k"),
    (("zhipu", "glm", "智谱"), "zhipu", "https://open.bigmodel.cn/api/paas/v4", "glm-4-plus"),
    (("siliconflow", "硅基"), "siliconflow", "https://api.siliconflow.cn/v1", "deepseek-ai/DeepSeek-V3"),
    (("openrouter",), "openrouter", "https://openrouter.ai/api/v1", "deepseek/deepseek-chat"),
    (("doubao", "豆包", "ark", "火山"), "doubao", "https://ark.cn-beijing.volces.com/api/v3", "doubao-pro-32k"),
]

MAX_SOURCE_TEXT_CHARS = 60000


class AIConfig(BaseModel):
    ai_name: str = ""
    provider: str = ""
    model: str = ""
    base_url: str = ""
    api_key: str = ""


class GenerationPreferences(BaseModel):
    include_positive_cases: bool = True
    include_negative_cases: bool = True
    include_boundary_cases: bool = True
    include_permission_cases: bool = True
    include_compatibility_cases: bool = False
    max_cases: int = Field(default=10, ge=1, le=200)


class TestCaseGenerateRequest(BaseModel):
    feature_name: str = Field(default="", max_length=128)
    source_modules: list[str] = Field(default_factory=list)
    source_file_name: str = Field(default="", max_length=255)
    source_content: str = Field(default="")
    source_file_base64: str = Field(default="")
    expert_role: Literal["", "mobile_game", "game_platform", "h5_web", "indie_game"] = ""
    generation_type: str = Field(default="", max_length=64)
    project_name: str = Field(default="", max_length=128)
    module_name: str = Field(default="", max_length=128)
    version_name: str = Field(default="", max_length=128)
    requirement_title: str = Field(..., min_length=1, max_length=255)
    requirement_description: str = Field(..., min_length=1)
    acceptance_criteria: list[str] = Field(default_factory=list)
    preferences: GenerationPreferences = Field(default_factory=GenerationPreferences)
    ai_config: AIConfig | None = None

    @field_validator("requirement_title")
    @classmethod
    def title_not_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("requirement_title is required")
        return v.strip()

    @field_validator("requirement_description")
    @classmethod
    def description_not_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("requirement_description is required")
        return v.strip()


class TestCaseStep(BaseModel):
    step_order: int = Field(..., ge=1)
    action: str = Field(..., min_length=1)
    expected_result: str = Field(..., min_length=1)


class GeneratedTestCase(BaseModel):
    module_name: str = ""
    title: str
    priority: str
    case_type: str
    precondition: str = ""
    steps: list[TestCaseStep]
    risk_point: str = ""
    confidence: float = Field(default=0.85, ge=0.0, le=1.0)


class TestCaseGenerateResponse(BaseModel):
    source: str = "ai-service"
    test_points: list[str] = Field(default_factory=list)
    test_cases: list[GeneratedTestCase] = Field(default_factory=list)


class BugReproduceSuggestRequest(BaseModel):
    bug_title: str = Field(..., min_length=1, max_length=255)
    bug_description: str = ""
    project_name: str = ""
    module_name: str = ""
    existing_steps: str = ""
    expected_result: str = ""
    actual_result: str = ""

    @field_validator("bug_title")
    @classmethod
    def title_not_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("bug_title is required")
        return v.strip()


class BugReproduceSuggestResponse(BaseModel):
    source: str = "ai-service"
    reproduce_steps: str
    expected_result: str
    actual_result: str
    confidence_notes: list[str] = Field(default_factory=list)


# ── Document Extraction Helpers ────────────────────────────────────────────

def _clean_source_text(text: str) -> str:
    cleaned = (text or "").replace("\x00", "")
    cleaned = re.sub(r"\r\n?", "\n", cleaned)
    return re.sub(r"\n{3,}", "\n\n", cleaned).strip()


def _truncate_text(text: str, limit: int = MAX_SOURCE_TEXT_CHARS) -> str:
    cleaned = _clean_source_text(text)
    if len(cleaned) <= limit:
        return cleaned
    return f"{cleaned[:limit]}\n\n[注：文档内容较长，已截取前 {limit} 字符供模型解析]"


def _extract_docx_bytes(raw: bytes) -> str:
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}

    def para_text(p: ET.Element) -> str:
        chunks: list[str] = []
        for elem in p.iter():
            tag = elem.tag.rsplit("}", 1)[-1]
            if tag == "t" and elem.text:
                chunks.append(elem.text)
            elif tag == "tab":
                chunks.append("\t")
            elif tag in ("br", "cr"):
                chunks.append("\n")
        return "".join(chunks).strip()

    def block_lines(child: ET.Element):
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            text = para_text(child)
            if not text:
                return
            pstyle = child.find("w:pPr/w:pStyle", ns)
            val = (pstyle.attrib.get(f"{{{ns['w']}}}val") or "") if pstyle is not None else ""
            m = re.match(r"^(?:Heading|标题)\s*(\d)$", val, re.IGNORECASE)
            if m:
                yield f"{'#' * min(6, max(1, int(m.group(1))))} {text}"
            else:
                yield text
        elif tag == "tbl":
            rows: list[list[str]] = []
            for tr in child.findall("w:tr", ns):
                cells: list[str] = []
                for tc in tr.findall("w:tc", ns):
                    cell_parts = [para_text(p) for p in tc.findall("w:p", ns)]
                    cells.append(" ".join(part for part in cell_parts if part).replace("|", "\\|"))
                if any(cells):
                    rows.append(cells)
            if rows:
                cols = max(len(r) for r in rows)
                yield "| " + " | ".join(rows[0] + [""] * (cols - len(rows[0]))) + " |"
                yield "| " + " | ".join(["---"] * cols) + " |"
                for row in rows[1:]:
                    yield "| " + " | ".join(row + [""] * (cols - len(row))) + " |"

    lines: list[str] = []
    length = 0
    truncated = None
    body = None
    body_seen = False
    depth = 0
    body_tag = f"{{{ns['w']}}}body"
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        try:
            document = zf.open("word/document.xml")
        except KeyError as exc:
            raise ValueError("DOCX 文档缺少正文内容（word/document.xml）") from exc
        with document:
            # Consume the complete XML even after filling the prompt so malformed
            # tails and ZIP checksum errors still fail document extraction.
            for event, elem in ET.iterparse(document, events=("start", "end")):
                if event == "start":
                    depth += 1
                    if depth == 2 and elem.tag == body_tag and not body_seen:
                        body = elem
                        body_seen = True
                    continue
                if depth == 3 and body is not None:
                    if truncated is None:
                        for line in block_lines(elem):
                            clean = _clean_source_text(line)
                            length += len(clean) + bool(lines)
                            lines.append(clean)
                            if length > MAX_SOURCE_TEXT_CHARS:
                                truncated = _truncate_text("\n".join(lines))
                                lines.clear()
                                break
                    body.remove(elem)
                elif elem is body:
                    body = None
                if body is None or truncated is not None:
                    elem.clear()
                depth -= 1
    return truncated if truncated is not None else "\n".join(lines)


def _decode_pdf_literal(raw_bytes: bytes) -> str:
    out = bytearray()
    i = 0
    n = len(raw_bytes)
    escapes = {
        ord("n"): 10, ord("r"): 13, ord("t"): 9,
        ord("b"): 8, ord("f"): 12,
        ord("("): ord("("), ord(")"): ord(")"), ord("\\"): ord("\\"),
    }
    while i < n:
        ch = raw_bytes[i]
        if ch == ord("\\") and i + 1 < n:
            nxt = raw_bytes[i + 1]
            if nxt in escapes:
                out.append(escapes[nxt])
                i += 2
            elif nxt in (10, 13):
                i += 2
                if nxt == 13 and i < n and raw_bytes[i] == 10:
                    i += 1
            elif ord("0") <= nxt <= ord("7"):
                oct_digits = raw_bytes[i + 1:i + 4]
                m = re.match(rb"[0-7]{1,3}", oct_digits)
                if m:
                    out.append(int(m.group(0), 8) & 0xFF)
                    i += 1 + len(m.group(0))
                else:
                    i += 2
            else:
                out.append(nxt)
                i += 2
        else:
            out.append(ch)
            i += 1
    if out.startswith(b"\xfe\xff"):
        return out[2:].decode("utf-16-be", errors="ignore")
    try:
        return out.decode("utf-8")
    except UnicodeDecodeError:
        return out.decode("latin-1", errors="ignore")


def _parse_pdf_tounicode_cmap(data: bytes) -> dict[bytes, str]:
    mapping: dict[bytes, str] = {}
    text = data.decode("latin-1", errors="ignore")
    for block in re.findall(r"beginbfchar(.*?)endbfchar", text, re.DOTALL):
        for src_hex, dst_hex in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", block):
            try:
                src = bytes.fromhex(src_hex)
                dst = bytes.fromhex(dst_hex).decode("utf-16-be", errors="ignore")
                if dst:
                    mapping[src] = dst
            except ValueError:
                continue
    for block in re.findall(r"beginbfrange(.*?)endbfrange", text, re.DOTALL):
        for start_hex, end_hex, dst_part in re.findall(
            r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]+\]|<[0-9A-Fa-f]+>)", block
        ):
            try:
                start_int = int(start_hex, 16)
                end_int = int(end_hex, 16)
                width = max(1, len(start_hex) // 2)
                if end_int - start_int > 4096:
                    continue
                if dst_part.startswith("["):
                    targets = re.findall(r"<([0-9A-Fa-f]+)>", dst_part)
                    for idx, target_hex in enumerate(targets):
                        code = start_int + idx
                        if code > end_int:
                            break
                        mapping[code.to_bytes(width, "big")] = bytes.fromhex(target_hex).decode("utf-16-be", errors="ignore")
                else:
                    base_hex = dst_part.strip("<>")
                    base_int = int(base_hex, 16)
                    dst_width = max(2, len(base_hex) // 2)
                    for offset in range(end_int - start_int + 1):
                        src = (start_int + offset).to_bytes(width, "big")
                        dst = (base_int + offset).to_bytes(dst_width, "big").decode("utf-16-be", errors="ignore")
                        if dst:
                            mapping[src] = dst
            except (ValueError, OverflowError):
                continue
    return mapping


def _decode_pdf_hex(hex_str: bytes, cmap: dict[bytes, str]) -> str:
    cleaned = re.sub(rb"\s+", b"", hex_str)
    if len(cleaned) % 2 == 1:
        cleaned += b"0"
    try:
        raw = bytes.fromhex(cleaned.decode("ascii"))
    except ValueError:
        return ""
    if raw.startswith(b"\xfe\xff"):
        return raw[2:].decode("utf-16-be", errors="ignore")
    if cmap:
        out: list[str] = []
        i = 0
        while i < len(raw):
            if i + 2 <= len(raw) and raw[i:i + 2] in cmap:
                out.append(cmap[raw[i:i + 2]])
                i += 2
            elif raw[i:i + 1] in cmap:
                out.append(cmap[raw[i:i + 1]])
                i += 1
            else:
                ch = raw[i]
                if 32 <= ch < 127:
                    out.append(chr(ch))
                i += 1
        joined = "".join(out)
        if joined.strip():
            return joined
    if len(raw) >= 2 and len(raw) % 2 == 0 and raw[0] == 0:
        return raw.decode("utf-16-be", errors="ignore")
    return raw.decode("utf-8", errors="ignore") or raw.decode("latin-1", errors="ignore")


def _extract_pdf_bytes(raw: bytes) -> str:
    # Prefer optional pypdf / fitz if available in the runtime environment.
    for lib_name in ("pypdf", "PyPDF2"):
        try:
            mod = __import__(lib_name)
            reader = mod.PdfReader(io.BytesIO(raw))
            pages = []
            for idx, page in enumerate(reader.pages, 1):
                txt = (page.extract_text() or "").strip()
                if txt:
                    pages.append(f"--- 第 {idx} 页 ---\n{txt}")
            if pages:
                return _truncate_text("\n\n".join(pages))
        except Exception:
            pass

    # Pure-Python PDF stream & ToUnicode CMap extraction fallback.
    streams: list[bytes] = []
    cmap: dict[bytes, str] = {}
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", raw, re.DOTALL):
        chunk = m.group(1)
        data = chunk
        try:
            data = zlib.decompress(chunk)
        except Exception:
            pass
        if b"beginbfchar" in data or b"beginbfrange" in data:
            cmap.update(_parse_pdf_tounicode_cmap(data))
        elif b"BT" in data and (b"Tj" in data or b"TJ" in data):
            streams.append(data)

    extracted_blocks: list[str] = []
    token_re = re.compile(rb"\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>")
    for stream_data in streams:
        page_lines: list[str] = []
        for bt_block in re.findall(rb"BT(.*?)ET", stream_data, re.DOTALL):
            parts: list[str] = []
            for op_match in re.finditer(rb"(\[.*?\]|\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>)\s*(TJ|Tj|'|\" )", bt_block, re.DOTALL):
                operand = op_match.group(1)
                if operand.startswith(b"["):
                    for tok in token_re.findall(operand):
                        if tok.startswith(b"("):
                            parts.append(_decode_pdf_literal(tok[1:-1]))
                        elif tok.startswith(b"<"):
                            parts.append(_decode_pdf_hex(tok[1:-1], cmap))
                elif operand.startswith(b"("):
                    parts.append(_decode_pdf_literal(operand[1:-1]))
                elif operand.startswith(b"<"):
                    parts.append(_decode_pdf_hex(operand[1:-1], cmap))
            line = "".join(parts).strip()
            if line:
                page_lines.append(line)
        if page_lines:
            extracted_blocks.append("\n".join(page_lines))

    result = _truncate_text("\n\n".join(extracted_blocks))
    if not result:
        raise ValueError("PDF 文件未提取到可用文本（可能为纯图片扫描件或加密文件），建议另存为 DOCX/MD/TXT 后上传")
    return result


def _extract_legacy_doc_bytes(raw: bytes) -> str:
    # Some .doc files are actually RTF or HTML/XML saved with a .doc extension.
    head = raw[:512].lstrip()
    if head.startswith(b"{\\rtf"):
        text = re.sub(rb"\\[a-z]+\d* ?", b"", raw).decode("utf-8", errors="ignore")
        text = re.sub(r"[{}]", "", text)
        return _truncate_text(text)
    if head.startswith((b"<html", b"<!DOCTYPE", b"<?xml", b"<HTML")):
        html = raw.decode("utf-8", errors="ignore")
        text = re.sub(r"<[^>]+>", " ", html)
        return _truncate_text(re.sub(r"[ \t]+", " ", text))

    # Extract readable UTF-16LE runs from OLE2 WordDocument binary stream.
    segments: list[str] = []
    utf16_text = raw.decode("utf-16-le", errors="ignore")
    for run in re.findall(r"[\u4e00-\u9fff\u3000-\u303f\uff00-\uffefA-Za-z0-9，。！？、；：（）【】《》“”‘’\.\,\-\_\+\=\/\:\;\(\)\[\]\s]{6,}", utf16_text):
        cleaned = re.sub(r"\s+", " ", run).strip()
        # Keep runs containing CJK or meaningful multi-word ASCII prose (skip OLE metadata headers).
        if re.search(r"[\u4e00-\u9fff]", cleaned) or (len(cleaned) >= 16 and " " in cleaned):
            if not re.search(r"(Root Entry|WordDocument|CompObj|SummaryInformation|Microsoft Word)", cleaned):
                segments.append(cleaned)
    deduped = list(dict.fromkeys(segments))
    result = _truncate_text("\n".join(deduped))
    if not result:
        raise ValueError("无法从旧版 .doc 文件中提取有效文本，建议另存为 .docx 后重新上传")
    return result


def extract_uploaded_document(file_name: str, content_base64: str) -> str:
    if not content_base64:
        return ""
    try:
        raw = base64.b64decode(content_base64, validate=False)
    except Exception as exc:
        raise ValueError("上传文档编码无效，请重新选择文件") from exc
    if not raw:
        raise ValueError("上传文档内容为空")
    lower = (file_name or "").lower()
    if lower.endswith(".docx"):
        return _extract_docx_bytes(raw)
    if lower.endswith(".pdf"):
        return _extract_pdf_bytes(raw)
    if lower.endswith(".doc"):
        return _extract_legacy_doc_bytes(raw)
    for encoding in ("utf-8-sig", "gb18030", "latin-1"):
        try:
            return _truncate_text(raw.decode(encoding))
        except UnicodeDecodeError:
            continue
    raise ValueError("无法识别上传文档的文本编码")


# ── Prompt & Provider Resolution ───────────────────────────────────────────

ROLE_PROMPT_DIR = Path(__file__).resolve().parent / "prompts"


def read_role_prompt(request: TestCaseGenerateRequest) -> str:
    if not request.expert_role:
        return ""
    # The request schema restricts the role to the choices in the generation form.
    relative_path = Path(request.expert_role) / "prompt.md"
    try:
        prompt = (ROLE_PROMPT_DIR / relative_path).read_text(encoding="utf-8-sig")
    except (OSError, UnicodeError) as exc:
        raise ValueError(f"无法读取角色提示词，请检查 prompts/{relative_path.as_posix()} 是否存在且使用 UTF-8 编码") from exc
    if not prompt.strip():
        raise ValueError(f"角色提示词为空，请填写 prompts/{relative_path.as_posix()}")
    return prompt


def resolve_llm_settings(ai_config: AIConfig | None) -> dict[str, str] | None:
    cfg = ai_config or AIConfig()
    api_key = cfg.api_key.strip() or os.environ.get("AI_API_KEY", "").strip()
    if not api_key:
        return None
    raw_provider = (cfg.provider or cfg.ai_name or os.environ.get("AI_PROVIDER", "")).strip()
    lower_hint = raw_provider.lower()
    base_url = cfg.base_url.strip() or os.environ.get("AI_BASE_URL", "").strip()
    model = cfg.model.strip() or os.environ.get("AI_MODEL", "").strip()

    provider_label = "deepseek"
    default_base = "https://api.deepseek.com/v1"
    default_model = "deepseek-chat"
    for keywords, label, preset_url, preset_model in PROVIDER_PRESETS:
        if any(kw in lower_hint for kw in keywords):
            provider_label = label
            default_base = preset_url
            default_model = preset_model
            break

    final_base = (base_url or default_base).rstrip("/")
    if not final_base.endswith("/chat/completions"):
        final_base = f"{final_base}/chat/completions"

    return {
        "provider": provider_label,
        "ai_name": cfg.ai_name.strip() or provider_label,
        "base_url": final_base,
        "model": model or default_model,
        "api_key": api_key,
    }


def _normalize_priority(value: Any) -> str:
    text = str(value or "").strip().upper()
    if text in VALID_PRIORITIES:
        return text
    if any(k in text for k in ("0", "高", "阻断", "核心", "CRITICAL", "HIGH")):
        return "P0"
    if any(k in text for k in ("1", "重要")):
        return "P1"
    if any(k in text for k in ("3", "低", "LOW")):
        return "P3"
    return "P2"


def _normalize_case_type(value: Any) -> str:
    text = str(value or "").strip().lower()
    if text in VALID_CASE_TYPES:
        return text
    mapping = [
        (("api", "接口", "pro", "协议", "protocol"), "api"),
        (("perf", "性能", "压测", "负载", "fps", "内存"), "performance"),
        (("sec", "安全", "越权", "防作弊", "注入", "加密"), "security"),
        (("comp", "兼容", "适配", "机型", "系统版本", "分辨率", "net", "弱网", "断网", "int", "中断", "切后台"), "compatibility"),
        (("ui", "界面", "交互", "展示", "样式", "布局"), "ui"),
        (("func", "功能", "业务", "主流程", "异常", "边界"), "functional"),
    ]
    for keywords, normalized in mapping:
        if any(kw in text for kw in keywords):
            return normalized
    return "functional"


def _clean_json_syntax(text: str) -> str:
    """Fix harmless trailing commas before } or ] that LLMs occasionally emit."""
    return re.sub(r",(\s*[}\]])", r"\1", text)


def _recover_truncated_test_cases_json(text: str) -> dict[str, Any] | None:
    """Recover complete test_cases objects when LLM output is truncated at max_tokens or has a mid-stream syntax glitch."""
    key_match = re.search(r'"test_cases"\s*:\s*\[', text)
    if not key_match:
        return None
    pos = key_match.end()
    length = len(text)
    decoder = json.JSONDecoder()
    recovered_cases: list[dict[str, Any]] = []
    next_case_re = re.compile(r'\}\s*,\s*\{\s*"(?:module_name|title|priority|case_type|precondition|steps)"')

    while pos < length:
        while pos < length and text[pos] in " \t\r\n,":
            pos += 1
        if pos >= length or text[pos] == "]":
            break
        if text[pos] != "{":
            jump = next_case_re.search(text, pos)
            if not jump:
                break
            pos = text.find("{", jump.start() + 1)
            continue
        try:
            obj, end_pos = decoder.raw_decode(text, pos)
            if isinstance(obj, dict):
                recovered_cases.append(obj)
            pos = end_pos
        except json.JSONDecodeError:
            # Skip past a single malformed case object (e.g. unescaped inner quote) if more valid cases follow.
            jump = next_case_re.search(text, pos + 1)
            if not jump:
                break
            pos = text.find("{", jump.start() + 1)

    if not recovered_cases:
        return None

    recovered_points: list[str] = []
    points_match = re.search(r'"test_points"\s*:\s*\[', text[:key_match.start()])
    if points_match:
        try:
            pts, _ = decoder.raw_decode(text, points_match.end() - 1)
            if isinstance(pts, list):
                recovered_points = [str(p).strip() for p in pts if str(p).strip()]
        except json.JSONDecodeError:
            pass
    logger.warning("Recovered %d complete test cases from partial/malformed LLM JSON output", len(recovered_cases))
    return {"test_points": recovered_points, "test_cases": recovered_cases}


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    text = (raw_text or "").replace("\x00", "").strip()
    if not text:
        raise ValueError("AI 模型返回内容为空")
    fenced = re.search(r"```(?:json)?\s*(\{[\s\S]*\})\s*```", text, re.IGNORECASE)
    if fenced:
        text = fenced.group(1).strip()
    elif text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE).strip()
        text = re.sub(r"\s*```$", "", text).strip()
    cleaned = _clean_json_syntax(text)
    for candidate in (text, cleaned):
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    last_exc: Exception | None = None
    if start >= 0 and end > start:
        try:
            parsed = json.loads(cleaned[start:end + 1])
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError as exc:
            last_exc = exc
    recovered = _recover_truncated_test_cases_json(cleaned[start:] if start >= 0 else cleaned)
    if recovered is not None:
        return recovered
    if last_exc is not None:
        raise ValueError(f"AI 返回的 JSON 格式无法解析：{last_exc}") from last_exc
    raise ValueError("AI 未返回有效的 JSON 测试用例结构")


def _match_source_module(candidate: str, source_modules: list[str], fallback_index: int) -> str:
    if not source_modules:
        return candidate
    cleaned = candidate.strip()
    if cleaned in source_modules:
        return cleaned
    lowered = cleaned.lower()
    for mod in source_modules:
        if mod.strip().lower() == lowered:
            return mod
    for mod in source_modules:
        if lowered and (lowered in mod.lower() or mod.lower() in lowered):
            return mod
    return source_modules[fallback_index % len(source_modules)]


def build_llm_messages(request: TestCaseGenerateRequest, system_prompt: str, source_text: str) -> list[dict[str, str]]:
    role_label = EXPERT_ROLE_LABELS.get(request.expert_role, "资深测试专家")
    gen_label = GENERATION_TYPE_LABELS.get(request.generation_type, "用例生成")
    max_cases = request.preferences.max_cases

    output_contract = f"""
---
## 系统结构化输出格式要求（必须严格遵守）

请你严格遵循上述专家角色提示词中的分析方法、质量标准与可执行性要求（包括：事实与建议分离、不编造未提供契约、按风险评估 P0-P3 优先级、结合功能特点覆盖适用的功能/弱网/中断/协议/接口/安全/性能/兼容性场景、步骤编号清晰且每步有可观察的具体预期结果、禁止出现“正常/正确/无异常”等空洞预期），并将最终生成的测试用例直接输出为 **严格的 JSON 对象**（不要输出 JSON 以外的解释文字）：

{{
  "test_points": ["核心测试点/风险点摘要1", "核心测试点/风险点摘要2"],
  "has_more": false,
  "test_cases": [
    {{
      "module_name": "所属模块名（业务功能写具体模块名；配置表写“配置表”；专项分别写“弱网”“中断”“接口与协议”“安全”“性能”“兼容性”）",
      "title": "对象+条件/操作+主要检查目标（纯中文测试点描述，禁止带 TC-xxx 编号前缀）",
      "priority": "P0",
      "case_type": "functional",
      "precondition": "具体账号、角色、业务状态、测试数据与环境前置条件",
      "steps": [
        {{"step_order": 1, "action": "具体操作对象、输入与触发动作", "expected_result": "可观察的状态、数值、文案或持久化预期结果"}},
        {{"step_order": 2, "action": "下一步操作", "expected_result": "对应的具体预期结果"}}
      ],
      "risk_point": "关联需求/风险点及依据性质（如 A原文明示 / B确定推导 / D通用风险建议）",
      "confidence": 0.9
    }}
  ]
}}

硬性约束：
1. 本次为系统接口调用，不要在 JSON 外输出 Markdown 表格、脑图或解释说明；将角色提示词要求的需求核对要点、缺失契约与风险摘要凝练写入 `test_points`，将全部可执行/候选用例完整输出到 `test_cases` 数组中，使输出 token 充分用于生成高质量详细用例。
2. `title`（测试点）**严禁**添加 `TC-xxx-FUNC-0001`、`[FUNC]`、`[NET]` 等编号或英文标签前缀（系统表格自带序号列与模块列），直接写清晰的「对象+条件/操作+检查目标」。
3. **严格分区顺序，严禁穿插**：必须按以下顺序分块连续输出，**绝对不能在功能用例中间穿插配置表或任何专项用例，也不能在写完专项后又回头补功能用例**：
   - 第 1 块：**业务功能测试**（按策划案章节从头到尾依次写完所有业务功能模块与系统开关，同一模块全部用例写完后再进入下一个模块）；
   - 第 2 块：**配置表**（`module_name` 统一为 `配置表`，集中写完所有配置表字段与关联校验）；
   - 第 3 块：**专项测试**（严格按顺序逐类集中写完：`弱网` → `中断` → `接口与协议` → `安全` → `性能` → `兼容性` → `跨类别高风险链路`）。
4. `priority` 只能取 `P0`、`P1`、`P2`、`P3` 之一；`case_type` 只能取 `functional`、`api`、`ui`、`performance`、`security`、`compatibility`、`other` 之一（弱网/中断/兼容归类为 `compatibility`，协议/接口归类为 `api`，安全归类为 `security`，性能归类为 `performance`）。
5. 每条用例至少包含 2 个可执行步骤，步骤 `action` 与 `expected_result` 均不得为空；`precondition` 中写明具体账号/角色/道具/数值/环境条件及依据性质（A原文明示/B确定推导/C待确认假设/D通用风险建议）。
6. 完整覆盖原则：必须系统覆盖策划案中的**全部章节、子模块、配置表、公式、边界、异常**以及角色提示词要求的所有适用专项测试类别。若因单次回复长度限制无法一次输出全部用例，请优先保证每条用例完整、JSON 闭合，并在 JSON 中设置 `"has_more": true`（系统会自动发起下一轮续写，总上限 {max_cases} 条）；仅当全部章节与适用类别均已覆盖完毕时设置 `"has_more": false`。
7. 全部使用简体中文，保留必要技术字段原文；JSON 输出保持紧凑（避免多余缩进空格），字符串内容中如需引号请使用中文引号「」或“”，避免未转义的英文双引号 `"` 破坏 JSON 格式。
"""
    if system_prompt.strip():
        full_system = f"{system_prompt.strip()}\n\n{output_contract.strip()}"
    else:
        full_system = f"你是一名{role_label}，擅长需求分析与高质量测试用例设计。\n\n{output_contract.strip()}"

    user_sections = [
        f"任务类型：{gen_label}",
        f"专家角色：{role_label}",
    ]
    if request.project_name:
        user_sections.append(f"项目名称：{request.project_name}")
    if request.version_name:
        user_sections.append(f"版本：{request.version_name}")
    if request.feature_name:
        user_sections.append(f"目标功能：{request.feature_name}")
    if request.module_name:
        user_sections.append(f"目标模块：{request.module_name}")
    user_sections.append(f"需求标题：{request.requirement_title}")
    user_sections.append(f"需求描述：{request.requirement_description}")
    if request.acceptance_criteria:
        criteria_text = "\n".join(f"- {item}" for item in request.acceptance_criteria)
        user_sections.append(f"验收标准：\n{criteria_text}")
    if request.source_modules:
        mod_list = "、".join(request.source_modules)
        user_sections.append(
            f"指定模块清单（每条用例的 `module_name` 必须严格从以下模块名称中选取，不可自行改名）：\n{mod_list}"
        )
    if source_text:
        file_label = request.source_file_name or "上传资料"
        user_sections.append(f"已上传策划案/需求文档（{file_label}）内容如下：\n\n{source_text}")
    else:
        user_sections.append("未上传附加文档，请基于上述项目、功能名称与需求描述结合角色提示词进行系统化测试设计，未提供的细节明确标注“<待提供：...>”或依据性质。")
    user_sections.append(
        f"请严格依据上述系统提示词与已上传资料，全面拆解各个模块与适用测试类别，生成详细、可执行的测试用例 JSON（单批最多 {max_cases} 条，不要敷衍只给少量示例，同时确保 JSON 完整闭合）。"
    )

    return [
        {"role": "system", "content": full_system},
        {"role": "user", "content": "\n\n".join(user_sections)},
    ]


# ── LLM Clients ────────────────────────────────────────────────────────────

_TC_PREFIX_RE = re.compile(
    r"^(?:[\[\(【]\s*)?(?:TC|CASE)[-_][^\s\]\)】]+(?:\s*[\]\)】])?[\s:：\-]*",
    re.IGNORECASE,
)
_TAG_PREFIX_RE = re.compile(
    r"^(?:[\[\(【]\s*(?:FUNC|NET|INT|PRO|API|SEC|PERF|COMP|UI)\s*[\]\)】][\s:：\-]*)+",
    re.IGNORECASE,
)


def _clean_case_title(title: str) -> str:
    raw = (title or "").replace("\x00", "").strip()
    cleaned = raw
    for _ in range(3):
        next_val = _TC_PREFIX_RE.sub("", cleaned).strip()
        next_val = _TAG_PREFIX_RE.sub("", next_val).strip()
        if next_val == cleaned:
            break
        cleaned = next_val
    return cleaned or raw


def _case_dedupe_key(title: str) -> str:
    cleaned = _clean_case_title(title)
    cleaned = re.sub(r"[\s，。、；：！？（）()【】\[\]「」“”\"'·\-]+", "", cleaned).lower()
    return cleaned or (title or "").strip().lower()


def _classify_case_bucket(raw_title: str, module_name: str, case_type: str) -> tuple[int, str]:
    """Return (section_order, canonical_specialty_module) so functional, config, and specialty suites never interleave."""
    upper_title = (raw_title or "").upper()
    lower_title = (raw_title or "").lower()
    mod = (module_name or "").strip()
    lower_mod = mod.lower()

    def has_tag(tag: str) -> bool:
        return bool(re.search(rf"(?:[-_\[【(]){tag}(?:[-_\]】)\s])", upper_title))

    if any(k in mod for k in ("跨类别", "高风险链路", "端到端")) or any(k in lower_title for k in ("跨类别高风险", "端到端链路")):
        return 8, "跨类别高风险链路"
    if (
        has_tag("NET")
        or any(k in mod for k in ("弱网", "断网", "网络"))
        or (case_type == "compatibility" and any(k in lower_title for k in ("弱网", "断网", "丢包", "延迟", "重连", "网络切换", "wifi", "4g", "5g", "抖动")))
    ):
        return 2, "弱网"
    if (
        has_tag("INT")
        or any(k in mod for k in ("中断", "切后台", "前后台"))
        or any(k in lower_title for k in ("切后台", "来电", "锁屏", "杀进程", "闪退恢复", "中断恢复", "息屏", "前后台切换"))
    ):
        return 3, "中断"
    if case_type == "api" or has_tag("PRO") or has_tag("API") or any(k in mod for k in ("接口", "协议")) or "api" in lower_mod:
        return 4, "接口与协议"
    if case_type == "security" or has_tag("SEC") or any(k in mod for k in ("安全", "防作弊", "越权")):
        return 5, "安全"
    if case_type == "performance" or has_tag("PERF") or any(k in mod for k in ("性能", "压测")):
        return 6, "性能"
    if case_type == "compatibility" or has_tag("COMP") or any(k in mod for k in ("兼容", "适配", "机型", "分辨率")):
        return 7, "兼容性"
    if (
        "配置表" in mod
        or mod in ("配置", "配置校验", "数据配置")
        or bool(re.search(r"(?:配置表|字段完整性|数组长度|表配置校验|配置校验)", lower_title))
    ):
        return 1, "配置表"
    return 0, ""


def _organize_generated_cases(
    tagged_cases: list[tuple[int, str, GeneratedTestCase]],
    *,
    preserve_module_names: bool = False,
) -> list[GeneratedTestCase]:
    """Group all functional cases by module first, then 配置表, then each specialty category in strict order."""
    functional_module_order: dict[str, int] = {}
    for bucket, _canonical_mod, case in tagged_cases:
        if bucket == 0:
            key = case.module_name or "未分类"
            if key not in functional_module_order:
                functional_module_order[key] = len(functional_module_order)

    indexed = list(enumerate(tagged_cases))

    def sort_key(entry: tuple[int, tuple[int, str, GeneratedTestCase]]) -> tuple[int, int, int]:
        orig_idx, (bucket, _canonical_mod, case) = entry
        if bucket == 0:
            return (0, functional_module_order.get(case.module_name or "未分类", 0), orig_idx)
        return (bucket, 0, orig_idx)

    indexed.sort(key=sort_key)

    result: list[GeneratedTestCase] = []
    for _orig_idx, (bucket, canonical_mod, case) in indexed:
        if bucket > 0 and canonical_mod and not preserve_module_names:
            existing_mod = (case.module_name or "").strip()
            # Keep clean specialty module names (e.g. "配置表"/"弱网"/"安全"), replace stray functional names on specialty rows.
            specialty_keywords = {
                1: ("配置",),
                2: ("弱网", "断网", "网络"),
                3: ("中断", "切后台", "前后台"),
                4: ("接口", "协议", "API", "api"),
                5: ("安全", "防作弊", "越权"),
                6: ("性能", "压测"),
                7: ("兼容", "适配"),
                8: ("跨类别", "高风险", "端到端"),
            }.get(bucket, ())
            if not any(kw in existing_mod for kw in specialty_keywords):
                case = case.model_copy(update={"module_name": canonical_mod})
        result.append(case)
    return result


def _parse_generated_cases(
    raw_cases: list[Any],
    request: TestCaseGenerateRequest,
    *,
    start_index: int = 0,
) -> list[tuple[int, str, GeneratedTestCase]]:
    cases: list[tuple[int, str, GeneratedTestCase]] = []
    for offset, item in enumerate(raw_cases):
        if not isinstance(item, dict):
            continue
        raw_title = str(item.get("title") or "").replace("\x00", "").strip()
        if not raw_title:
            continue
        clean_title = _clean_case_title(raw_title)
        raw_steps = item.get("steps") if isinstance(item.get("steps"), list) else []
        steps: list[TestCaseStep] = []
        for step in raw_steps:
            if isinstance(step, dict):
                action = str(step.get("action") or step.get("step") or "").replace("\x00", "").strip()
                expected = str(step.get("expected_result") or step.get("expected") or "").replace("\x00", "").strip()
            else:
                action = str(step).replace("\x00", "").strip()
                expected = "按业务规则返回预期结果"
            if action and expected:
                steps.append(TestCaseStep(step_order=len(steps) + 1, action=action, expected_result=expected))
            elif action:
                steps.append(TestCaseStep(step_order=len(steps) + 1, action=action, expected_result="系统响应符合对应需求规则"))
        if not steps:
            steps.append(TestCaseStep(step_order=1, action=f"执行「{clean_title}」对应测试操作", expected_result="实际结果与需求规则一致"))

        raw_mod = str(item.get("module_name") or request.module_name or "").replace("\x00", "").strip()
        module_name = _match_source_module(raw_mod, request.source_modules, start_index + offset)
        normalized_type = _normalize_case_type(item.get("case_type"))
        bucket, canonical_mod = _classify_case_bucket(raw_title, module_name, normalized_type)
        try:
            conf = float(item.get("confidence", 0.9))
        except (TypeError, ValueError):
            conf = 0.9
        conf = max(0.0, min(1.0, conf))

        case = GeneratedTestCase(
            module_name=module_name[:255],
            title=clean_title[:255],
            priority=_normalize_priority(item.get("priority")),
            case_type=normalized_type,
            precondition=str(item.get("precondition") or "").replace("\x00", "").strip(),
            steps=steps,
            risk_point=str(item.get("risk_point") or "").replace("\x00", "").strip(),
            confidence=round(conf, 2),
        )
        cases.append((bucket, canonical_mod, case))
    return cases


def _build_continuation_messages(
    base_messages: list[dict[str, str]],
    existing_cases: list[GeneratedTestCase],
    *,
    max_cases: int,
    round_idx: int,
    max_rounds: int,
    last_truncated: bool,
) -> list[dict[str, str]]:
    remaining = max(1, max_cases - len(existing_cases))
    covered_modules = list(dict.fromkeys(c.module_name or "未分类" for c in existing_cases))
    type_counts: dict[str, int] = {}
    for c in existing_cases:
        type_counts[c.case_type] = type_counts.get(c.case_type, 0) + 1
    recap_lines = [
        f"{idx}. [{c.module_name or '未分类'}]({c.case_type}/{c.priority}) {c.title}"
        for idx, c in enumerate(existing_cases, 1)
    ]
    last_case = existing_cases[-1]

    recap_assistant = (
        f"已完成前 {round_idx - 1} 批，共生成 {len(existing_cases)} 条用例（摘要清单）：\n"
        + "\n".join(recap_lines)
    )
    truncation_note = (
        "上一批回复已触及单次输出长度上限而截断，后续内容尚未输出完。"
        if last_truncated
        else "请检查是否仍有未覆盖的策划案章节、配置表或专项测试类别。"
    )
    type_summary = "、".join(f"{k}:{v}" for k, v in sorted(type_counts.items()))
    user_followup = (
        f"【第 {round_idx}/{max_rounds} 批续写指令】{truncation_note}\n"
        f"- 已覆盖模块（共 {len(covered_modules)} 个）：{'、'.join(covered_modules)}\n"
        f"- 已生成最后一条用例：第 {len(existing_cases)} 条 [{last_case.module_name or '未分类'}] {last_case.title}\n"
        f"- 当前用例类型分布：{type_summary}\n"
        f"- 本批请继续补充输出（剩余额度 {remaining} 条），严格遵守分区顺序与格式要求：\n"
        "  1. 若策划案还有未覆盖完的**业务功能章节/子模块/系统开关**，先一次性全部写完业务功能；\n"
        "  2. 业务功能全部写完后，集中写 **配置表**（`module_name` 写 `配置表`）；\n"
        "  3. 最后按固定顺序集中写尚未覆盖完的适用专项测试：**弱网 → 中断 → 接口与协议 → 安全 → 性能 → 兼容性 → 跨类别高风险链路**，严禁在专项写完后又回头重复写功能用例；\n"
        "  4. `title`（测试点）严禁加 `TC-xxx` 编号前缀，严禁与上述清单中的测试点语义重复；\n"
        "  5. 若本批结束后全部章节、配置表和适用专项均已覆盖完成，返回 `\"has_more\": false`；否则返回 `\"has_more\": true`。"
    )
    # Keep base_messages[0..1] identical byte-for-byte to benefit from provider KV prefix caching.
    return [
        base_messages[0],
        base_messages[1],
        {"role": "assistant", "content": recap_assistant},
        {"role": "user", "content": user_followup},
    ]


class OpenAICompatibleLLMClient:
    """Calls DeepSeek or any OpenAI-compatible Chat Completions endpoint with automatic multi-round continuation."""

    def _request_completion(
        self,
        client: httpx.Client,
        settings: dict[str, str],
        headers: dict[str, str],
        messages: list[dict[str, str]],
    ) -> tuple[str, str]:
        payload: dict[str, Any] = {
            "model": settings["model"],
            "messages": messages,
            "temperature": 0.3,
            "max_tokens": 8192,
            "response_format": {"type": "json_object"},
        }
        try:
            resp = client.post(settings["base_url"], headers=headers, json=payload)
            if resp.status_code == 400 and "response_format" in resp.text.lower():
                payload.pop("response_format", None)
                resp = client.post(settings["base_url"], headers=headers, json=payload)
        except httpx.TimeoutException as exc:
            raise RuntimeError("AI 模型响应超时，请稍后重试或精简上传文档内容") from exc
        except httpx.HTTPError as exc:
            raise RuntimeError(f"无法连接 AI 服务（{settings['ai_name']}）：{exc}") from exc

        if resp.status_code == 401:
            raise RuntimeError(f"{settings['ai_name']} API Key 无效或已过期，请在 API 设置中核对")
        if resp.status_code == 402:
            raise RuntimeError(f"{settings['ai_name']} 账户余额不足，请充值后重试")
        if resp.status_code == 403:
            raise RuntimeError(f"{settings['ai_name']} API Key 权限不足或模型不可用")
        if resp.status_code == 429:
            raise RuntimeError(f"{settings['ai_name']} 请求频率超限，请稍后重试")
        if resp.status_code < 200 or resp.status_code >= 300:
            detail = ""
            try:
                err_json = resp.json()
                detail = str((err_json.get("error") or {}).get("message") or err_json.get("message") or "")
            except Exception:
                detail = resp.text[:300]
            raise RuntimeError(f"{settings['ai_name']} 接口调用失败（HTTP {resp.status_code}）：{detail or '请检查配置'}")

        try:
            data = resp.json()
            choice = data["choices"][0]
            content = choice["message"]["content"]
            finish_reason = str(choice.get("finish_reason") or "unknown")
            return content, finish_reason
        except Exception as exc:
            raise RuntimeError(f"{settings['ai_name']} 返回了无法识别的响应格式") from exc

    def generate_test_cases(
        self,
        request: TestCaseGenerateRequest,
        *,
        system_prompt: str,
        settings: dict[str, str],
        source_text: str,
    ) -> TestCaseGenerateResponse:
        base_messages = build_llm_messages(request, system_prompt, source_text)
        timeout_sec = float(os.environ.get("AI_TIMEOUT_SECONDS", "").strip() or "150")
        raw_rounds = os.environ.get("AI_MAX_ROUNDS", "").strip() or "6"
        try:
            max_rounds = max(1, min(8, int(raw_rounds)))
        except ValueError:
            max_rounds = 6
        max_cases = request.preferences.max_cases
        headers = {
            "Authorization": f"Bearer {settings['api_key']}",
            "Content-Type": "application/json",
        }

        all_tagged_cases: list[tuple[int, str, GeneratedTestCase]] = []
        all_cases: list[GeneratedTestCase] = []
        all_points: list[str] = []
        seen_title_keys: set[str] = set()
        seen_points: set[str] = set()
        last_truncated = False

        with httpx.Client(timeout=httpx.Timeout(timeout_sec, connect=15.0)) as client:
            for round_idx in range(1, max_rounds + 1):
                messages = (
                    base_messages
                    if round_idx == 1
                    else _build_continuation_messages(
                        base_messages,
                        all_cases,
                        max_cases=max_cases,
                        round_idx=round_idx,
                        max_rounds=max_rounds,
                        last_truncated=last_truncated,
                    )
                )
                try:
                    content, finish_reason = self._request_completion(client, settings, headers, messages)
                    logger.info(
                        "LLM round %d/%d response received: chars=%d finish_reason=%s",
                        round_idx,
                        max_rounds,
                        len(content or ""),
                        finish_reason,
                    )
                    parsed = _extract_json_object(content)
                except Exception as exc:
                    if round_idx == 1 or not all_cases:
                        raise
                    logger.warning(
                        "LLM continuation round %d/%d failed (%s); keeping %d cases from earlier rounds",
                        round_idx,
                        max_rounds,
                        exc,
                        len(all_cases),
                    )
                    break

                raw_points = parsed.get("test_points")
                if isinstance(raw_points, list):
                    for pt in raw_points:
                        cleaned_pt = str(pt).replace("\x00", "").strip()
                        if cleaned_pt and cleaned_pt not in seen_points:
                            seen_points.add(cleaned_pt)
                            all_points.append(cleaned_pt)

                raw_cases = parsed.get("test_cases")
                round_tagged = (
                    _parse_generated_cases(raw_cases, request, start_index=len(all_cases))
                    if isinstance(raw_cases, list)
                    else []
                )
                added = 0
                for bucket, canonical_mod, case in round_tagged:
                    if len(all_cases) >= max_cases:
                        break
                    dedupe_key = _case_dedupe_key(case.title)
                    if dedupe_key in seen_title_keys:
                        continue
                    seen_title_keys.add(dedupe_key)
                    all_tagged_cases.append((bucket, canonical_mod, case))
                    all_cases.append(case)
                    added += 1

                has_more_flag = parsed.get("has_more")
                last_truncated = finish_reason == "length"
                logger.info(
                    "LLM round %d/%d merged: +%d new cases (total=%d/%d, finish_reason=%s, has_more=%s)",
                    round_idx,
                    max_rounds,
                    added,
                    len(all_cases),
                    max_cases,
                    finish_reason,
                    has_more_flag,
                )

                if round_idx == 1 and not all_cases:
                    raise RuntimeError(f"{settings['ai_name']} 未返回有效的测试用例列表，请重试")
                if len(all_cases) >= max_cases or round_idx >= max_rounds or added == 0:
                    break
                # Stop early if a later continuation round is mostly repeating existing cases.
                if round_idx >= 3 and len(round_tagged) >= 10 and added <= 4 and (added / len(round_tagged)) < 0.2:
                    logger.info("Stopping continuation early due to high duplicate ratio (%d/%d new)", added, len(round_tagged))
                    break
                if last_truncated or has_more_flag is True:
                    continue
                # On round 1 for long design docs under mobile_game role, ensure specialty categories are checked.
                if (
                    round_idx == 1
                    and request.expert_role == "mobile_game"
                    and len(source_text) >= 1500
                    and has_more_flag is not False
                    and all(c.case_type == "functional" for c in all_cases)
                ):
                    continue
                break

        if not all_cases:
            raise RuntimeError(f"{settings['ai_name']} 返回的用例缺少有效标题或步骤")

        organized_cases = _organize_generated_cases(
            all_tagged_cases,
            preserve_module_names=bool(request.source_modules),
        )
        return TestCaseGenerateResponse(
            source=settings["provider"],
            test_points=all_points[:max_cases],
            test_cases=organized_cases,
        )


class MockLLMClient:
    """Mock client for local development without external API calls, with automatic live LLM routing."""

    def __init__(self) -> None:
        self._live = OpenAICompatibleLLMClient()

    def generate_test_cases(self, request: TestCaseGenerateRequest, *, system_prompt: str) -> TestCaseGenerateResponse:
        source_text = request.source_content.strip()
        if not source_text and request.source_file_base64:
            source_text = extract_uploaded_document(request.source_file_name, request.source_file_base64)

        settings = resolve_llm_settings(request.ai_config)
        if settings:
            logger.info(
                "Calling live LLM provider=%s model=%s role=%s prompt_chars=%d source_chars=%d file=%s",
                settings["provider"],
                settings["model"],
                request.expert_role or "default",
                len(system_prompt),
                len(source_text),
                request.source_file_name or "-",
            )
            return self._live.generate_test_cases(
                request,
                system_prompt=system_prompt,
                settings=settings,
                source_text=source_text,
            )

        title = request.requirement_title
        feature = request.feature_name.strip()
        version = request.version_name.strip()
        prefs = request.preferences
        max_cases = prefs.max_cases

        test_points: list[str] = []
        role_focus = ""
        if system_prompt:
            # The local mock uses the named test areas; it cannot interpret a full model prompt.
            areas = re.findall(r"^### \d+\.\d+ (.+?测试)（[A-Z]+）", system_prompt, re.MULTILINE)
            role_focus = "、".join(areas) or next(
                (line.strip()[:200] for line in system_prompt.splitlines() if line.strip() and not line.lstrip().startswith("#")), ""
            )
            if role_focus:
                test_points.append(f"{title}：评估{role_focus}的适用性")
        if prefs.include_positive_cases:
            test_points.append(f"{title} 的主流程可正常完成")
        if prefs.include_negative_cases:
            test_points.append(f"{title} 在异常输入时给出明确错误提示")
        if prefs.include_boundary_cases:
            test_points.append(f"{title} 在边界条件下行为符合预期")
        if prefs.include_permission_cases:
            test_points.append(f"{title} 的权限控制生效，无权限操作被拒绝")
        for criterion in request.acceptance_criteria[:5]:
            test_points.append(str(criterion))

        case_templates = [
            ("P0", "functional", f"{title} - 主流程验证"),
            ("P1", "functional", f"{title} - 核心功能校验"),
            ("P1", "api", f"{title} - 接口参数校验"),
            ("P2", "ui", f"{title} - 界面交互验证"),
            ("P2", "functional", f"{title} - 数据持久化验证"),
            ("P2", "security", f"{title} - 权限边界验证"),
            ("P3", "compatibility", f"{title} - 兼容性验证"),
            ("P3", "functional", f"{title} - 友好提示验证"),
            ("P1", "functional", f"{title} - 操作日志记录"),
            ("P2", "performance", f"{title} - 基础性能验证"),
        ]

        doc_hint = f"（参考文档：{request.source_file_name}）" if request.source_file_name else ""
        cases: list[GeneratedTestCase] = []
        for i, (priority, case_type, case_title) in enumerate(case_templates[:max_cases]):
            module = request.source_modules[i % len(request.source_modules)] if request.source_modules else request.module_name
            context = f"{feature} 功能" if feature else ""
            if module:
                context = f"{context}下的 {module} 模块" if feature else f"{module} 模块"
            context = context or "当前功能"
            action = f"执行 {title} 的关键操作{doc_hint}"
            if case_type == "api":
                action = f"构造 {title} 的 API 请求并检查响应{doc_hint}"

            version_context = f"，当前版本为 {version}" if version else ""
            cases.append(GeneratedTestCase(
                title=case_title,
                module_name=module,
                priority=priority,
                case_type=case_type,
                precondition=f"用户已登录系统{version_context}，拥有 {context}的相应权限",
                steps=[
                    TestCaseStep(
                        step_order=1,
                        action=f"进入 {context}，准备执行 {title}",
                        expected_result="页面/接口正常响应，展示必要信息",
                    ),
                    TestCaseStep(
                        step_order=2,
                        action=action,
                        expected_result="系统按照业务规则正确处理并返回结果",
                    ),
                ],
                risk_point=role_focus or "权限控制、数据一致性、异常处理、日志记录",
                confidence=round(0.88 - i * 0.03, 2),
            ))

        return TestCaseGenerateResponse(
            source="local-mock",
            test_points=test_points[:max_cases],
            test_cases=cases,
        )

    def suggest_bug_steps(self, request: BugReproduceSuggestRequest) -> BugReproduceSuggestResponse:
        title = request.bug_title
        project = request.project_name or "当前项目"
        module = request.module_name or "相关模块"

        steps = [
            f"1. 登录 {project}，进入 {module} 模块。",
            f"2. 准备与「{title}」相关的测试数据和前置条件。",
        ]
        if request.bug_description:
            steps.append(f"3. 参考缺陷描述：{request.bug_description[:200]}")
        steps.append(f"{len(steps) + 1}. 按照触发路径执行操作。")
        steps.append(f"{len(steps) + 1}. 观察页面反馈、接口响应和控制台日志。")
        if request.existing_steps:
            steps.append(f"{len(steps) + 1}. 核验原始复现信息：{request.existing_steps[:200]}")
        steps.append(f"{len(steps) + 1}. 记录截图、录屏、日志等证据。")

        expected = request.expected_result or "系统应按业务规则正常完成操作。"
        actual = request.actual_result or f"出现了与「{title}」相关的异常表现。"

        return BugReproduceSuggestResponse(
            source="local-mock",
            reproduce_steps="\n".join(steps),
            expected_result=expected,
            actual_result=actual,
            confidence_notes=[
                "本地 mock 根据 BUG 标题和描述生成。",
                "建议提交前补充浏览器版本、账号、环境信息和附件。",
            ],
        )


llm_client = MockLLMClient()


# ── API Endpoints ──────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    has_env_key = bool(os.environ.get("AI_API_KEY", "").strip())
    return {"status": "ok", "service": "ai-service", "version": app.version, "provider": "live" if has_env_key else "mock"}


@app.post("/internal/v1/test-cases/generate", response_model=TestCaseGenerateResponse)
async def generate_test_cases(request: TestCaseGenerateRequest):
    """Generate structured test case drafts from a requirement description and optional document."""
    logger.info("Generating test cases: %s (max=%d, role=%s)", request.requirement_title[:80], request.preferences.max_cases, request.expert_role or "none")
    try:
        start = time.monotonic()
        system_prompt = read_role_prompt(request)
        result = await asyncio.to_thread(llm_client.generate_test_cases, request, system_prompt=system_prompt)
        elapsed = time.monotonic() - start
        logger.info("Generated %d test cases from %s in %.2fs", len(result.test_cases), result.source, elapsed)

        for case in result.test_cases:
            if case.priority not in VALID_PRIORITIES:
                raise ValueError(f"Invalid priority '{case.priority}' in case '{case.title}'")
            if case.case_type not in VALID_CASE_TYPES:
                raise ValueError(f"Invalid case_type '{case.case_type}' in case '{case.title}'")
            if not case.steps:
                raise ValueError(f"No steps in case '{case.title}'")

        return result
    except Exception as exc:
        logger.error("Generation failed: %s", exc)
        raise HTTPException(status_code=500, detail=f"AI generation failed: {exc}")


@app.post("/internal/v1/bugs/suggest-reproduce-steps", response_model=BugReproduceSuggestResponse)
async def suggest_bug_reproduce_steps(request: BugReproduceSuggestRequest):
    """Suggest reproduce steps for a bug report."""
    logger.info("Suggesting reproduce steps: %s", request.bug_title[:80])
    try:
        start = time.monotonic()
        result = llm_client.suggest_bug_steps(request)
        elapsed = time.monotonic() - start
        logger.info("Bug suggestion completed in %.2fs", elapsed)
        return result
    except Exception as exc:
        logger.error("Bug suggestion failed: %s", exc)
        raise HTTPException(status_code=500, detail=f"Bug suggestion failed: {exc}")


# ── Entry Point ────────────────────────────────────────────────────────────

def server_address_from_env():
    host = os.environ.get("AI_SERVICE_HOST", "").strip() or "0.0.0.0"
    port = int(os.environ.get("AI_SERVICE_PORT", "").strip() or "8090")
    return host, port


def main():
    import uvicorn
    host, port = server_address_from_env()
    logger.info("Starting AI service on http://%s:%d", host, port)
    uvicorn.run("app.service:app", host=host, port=port, log_level="info")


if __name__ == "__main__":
    main()
