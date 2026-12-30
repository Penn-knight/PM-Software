import base64
import io
import json
import os
import unittest
import xml.etree.ElementTree as ET
import zipfile
import zlib
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from app.case_table import HEADER, read_case_table
from app.service import (
    AIConfig,
    TestCaseGenerateRequest,
    app,
    extract_uploaded_document,
    llm_client,
    read_role_prompt,
    resolve_llm_settings,
    server_address_from_env,
)


class TestAIService(unittest.TestCase):
    def test_selected_role_passes_its_full_prompt_to_generation_client(self):
        directory = Path(__file__).resolve().parents[1] / "app" / "prompts"
        with patch.object(llm_client, "generate_test_cases", wraps=llm_client.generate_test_cases) as generate:
            for role in ("mobile_game", "game_platform", "h5_web", "indie_game", ""):
                with self.subTest(role=role):
                    expected = (directory / role / "prompt.md").read_text(encoding="utf-8-sig") if role else ""
                    response = self.client.post("/internal/v1/test-cases/generate", json={
                        "expert_role": role, "requirement_title": "画质设置", "requirement_description": "支持切换画质",
                    })
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(generate.call_args.kwargs["system_prompt"], expected)

    def test_prompt_edits_take_effect_on_the_next_request(self):
        payload = {"expert_role": "game_platform", "requirement_title": "平台登录", "requirement_description": "验证登录"}
        with TemporaryDirectory() as temp, patch("app.service.ROLE_PROMPT_DIR", Path(temp)):
            prompt = Path(temp) / "game_platform" / "prompt.md"
            prompt.parent.mkdir()
            for text, expected_status in [(None, 500), ("  ", 500), ("账号互通", 200), ("跨端登录", 200)]:
                with self.subTest(text=text):
                    if text is not None:
                        prompt.write_text(text, encoding="utf-8-sig")
                    response = self.client.post("/internal/v1/test-cases/generate", json=payload)
                    self.assertEqual(response.status_code, expected_status)
                    if expected_status == 200:
                        self.assertEqual(response.json()["test_cases"][0]["risk_point"], text)
                    else:
                        self.assertIn("game_platform/prompt.md", response.json()["detail"])

    def setUp(self):
        self.client = TestClient(app)

    def test_feature_and_case_module_are_distinct(self):
        request = {"feature_name": "画质", "requirement_title": "画质切换", "requirement_description": "检查画质切换"}
        for module in ["Android画质", "IOS画质", ""]:
            with self.subTest(module=module):
                response = self.client.post("/internal/v1/test-cases/generate", json={**request, "module_name": module})
                self.assertEqual(response.status_code, 200)
                for case in response.json()["test_cases"]:
                    self.assertEqual(case["module_name"], module)
                    self.assertIn("画质 功能", case["precondition"])

    def test_server_address_uses_environment_overrides(self):
        with patch.dict(os.environ, {"AI_SERVICE_HOST": "0.0.0.0", "AI_SERVICE_PORT": "18090"}, clear=True):
            self.assertEqual(server_address_from_env(), ("0.0.0.0", 18090))

    def test_spreadsheet_modules_reach_cases_and_steps(self):
        response = self.client.post("/internal/v1/test-cases/generate", json={
            "feature_name": "画质", "source_modules": ["Android画质", "IOS画质"],
            "requirement_title": "画质切换", "requirement_description": "检查画质设置",
            "preferences": {"max_cases": 3},
        })
        self.assertEqual(response.status_code, 200)
        cases = response.json()["test_cases"]
        self.assertEqual([case["module_name"] for case in cases], ["Android画质", "IOS画质", "Android画质"])
        for case in cases:
            self.assertIn(case["module_name"], case["precondition"])
            self.assertIn(case["module_name"], case["steps"][0]["action"])

    def test_server_address_defaults(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(server_address_from_env(), ("0.0.0.0", 8090))

    def test_health_endpoint(self):
        resp = self.client.get("/health")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["provider"], "mock")

    def test_generate_test_cases_returns_structured_drafts(self):
        payload = {
            "project_name": "内部项目管理系统",
            "module_name": "任务管理",
            "version_name": "v0.2",
            "requirement_title": "任务分配",
            "requirement_description": "项目负责人可以将任务分配给项目成员",
            "acceptance_criteria": ["只能分配给项目成员", "被分配人收到通知"],
            "preferences": {"max_cases": 5},
        }
        resp = self.client.post("/internal/v1/test-cases/generate", json=payload)
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("test_points", data)
        self.assertIn("test_cases", data)
        self.assertLessEqual(len(data["test_cases"]), 5)
        for case in data["test_cases"]:
            self.assertIn("title", case)
            self.assertIn("steps", case)
            self.assertIn("v0.2", case["precondition"])

    def test_generate_rejects_empty_title(self):
        resp = self.client.post("/internal/v1/test-cases/generate", json={
            "requirement_title": "", "requirement_description": "desc"
        })
        self.assertEqual(resp.status_code, 422)

    def test_generate_rejects_empty_description(self):
        resp = self.client.post("/internal/v1/test-cases/generate", json={
            "requirement_title": "test", "requirement_description": ""
        })
        self.assertEqual(resp.status_code, 422)

    def test_suggest_bug_reproduce_steps(self):
        payload = {
            "bug_title": "任务指派给非项目成员时未拦截",
            "expected_result": "系统提示只能指派给项目成员",
            "actual_result": "系统保存成功",
        }
        resp = self.client.post("/internal/v1/bugs/suggest-reproduce-steps", json=payload)
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("reproduce_steps", data)

    def test_suggest_bug_rejects_empty_title(self):
        resp = self.client.post("/internal/v1/bugs/suggest-reproduce-steps", json={"bug_title": ""})
        self.assertEqual(resp.status_code, 422)

    def test_resolve_llm_settings_infers_deepseek_and_providers(self):
        self.assertIsNone(resolve_llm_settings(None))
        ds = resolve_llm_settings(AIConfig(ai_name="DeepSeek", api_key="sk-test-1"))
        self.assertEqual(ds["provider"], "deepseek")
        self.assertEqual(ds["model"], "deepseek-chat")
        self.assertEqual(ds["base_url"], "https://api.deepseek.com/v1/chat/completions")

        qwen = resolve_llm_settings(AIConfig(ai_name="通义千问", api_key="sk-qwen"))
        self.assertEqual(qwen["provider"], "qwen")
        self.assertEqual(qwen["model"], "qwen-plus")

        custom = resolve_llm_settings(AIConfig(ai_name="DeepSeek", api_key="sk-2", base_url="https://proxy.example/v1", model="deepseek-reasoner"))
        self.assertEqual(custom["base_url"], "https://proxy.example/v1/chat/completions")
        self.assertEqual(custom["model"], "deepseek-reasoner")

    def test_live_deepseek_generation_sends_mobile_game_prompt_and_doc_content(self):
        captured = {}

        class FakeResponse:
            status_code = 200
            text = ""

            def json(self):
                return {
                    "choices": [
                        {
                            "message": {
                                "content": "```json\n" + json.dumps({
                                    "test_points": ["十连抽保底触发校验", "弱网断线重试防重复扣费"],
                                    "test_cases": [
                                        {
                                            "module_name": "抽卡系统",
                                            "title": "TC-抽卡-FUNC-0001 十连抽第10次触发SR保底",
                                            "priority": "P0",
                                            "case_type": "功能",
                                            "precondition": "测试账号已登录，持有1600钻石且当前保底计数为0",
                                            "steps": [
                                                {"step_order": 1, "action": "进入卡池界面点击十连抽并确认消耗1600钻石", "expected_result": "扣除1600钻石并播放抽卡动画"},
                                                {"step_order": 2, "action": "查看抽卡结算结果与背包入库记录", "expected_result": "至少获得1张SR品质角色，钻石余额减少1600且流水一致"},
                                            ],
                                            "risk_point": "A原文明示：保底规则与扣费一致性",
                                            "confidence": 0.94,
                                        }
                                    ],
                                }, ensure_ascii=False) + "\n```"
                            }
                        }
                    ]
                }

        def fake_post(self_client, url, headers=None, json=None):
            captured["url"] = url
            captured["headers"] = headers
            captured["json"] = json
            return FakeResponse()

        req = TestCaseGenerateRequest(
            feature_name="抽卡系统",
            expert_role="mobile_game",
            generation_type="case_generation",
            project_name="传奇-M",
            source_file_name="抽卡策划案.docx",
            source_content="# 抽卡系统\n每10抽必出SR，单抽160钻石。",
            requirement_title="抽卡系统的测试用例",
            requirement_description="基于策划案生成手游测试用例",
            ai_config=AIConfig(ai_name="DeepSeek", api_key="sk-live-test-key"),
        )
        prompt_text = read_role_prompt(req)
        with patch("httpx.Client.post", new=fake_post):
            result = llm_client.generate_test_cases(req, system_prompt=prompt_text)

        self.assertEqual(result.source, "deepseek")
        self.assertEqual(captured["url"], "https://api.deepseek.com/v1/chat/completions")
        self.assertEqual(captured["headers"]["Authorization"], "Bearer sk-live-test-key")
        self.assertEqual(prompt_text, captured["json"]["messages"][0]["content"])
        self.assertNotIn("response_format", captured["json"])
        self.assertIn("抽卡策划案.docx", captured["json"]["messages"][1]["content"])
        self.assertIn("每10抽必出SR", captured["json"]["messages"][1]["content"])
        self.assertEqual(len(result.test_cases), 1)
        self.assertEqual(result.test_cases[0].priority, "P0")
        self.assertEqual(result.test_cases[0].case_type, "functional")
        self.assertEqual(result.test_cases[0].module_name, "抽卡系统")

    def test_markdown_batches_preserve_cells_and_keep_richer_duplicate_before_numbering(self):
        header = HEADER + "\n|" + "---|" * 8 + "\n"
        batches = [
            (header + "| 7 | 商城 | [功能]领取首充奖励 | P1 | 已充值 | 点击 | 收到 | 旧备注 |\n"
             "| 9 | 画质 | 切换阴影 | P2 | 默认设置 | 切换 | 生效 | |\n"
             "剩余未覆盖模块：断线处理，请继续生成。", "stop"),
            (header + r"| 1 | 商城-重试 | [弱网]领取首充奖励校验 | P0 | 已重连 | 1. 打开邮件<br>2. 领取 | 1. 显示附件<br>2. 余额增加10 | [依赖GM] A\|B<br>[策划案](https://doc.test/p#3) |"
             + "\n| 2 | 战斗 | 断线重登回到出生点 | P1 | 在线 | 断线重登 | 回到出生点 | 见第4章 |", "stop"),
        ]
        request = TestCaseGenerateRequest(
            requirement_title="回归", requirement_description="覆盖商城和战斗", expert_role="mobile_game",
            source_file_name="商城策划案.docx", source_url="https://doc.test/p",
            preferences={"max_cases": 3}, ai_config=AIConfig(ai_name="DeepSeek", api_key="test"),
        )
        prompt = read_role_prompt(request)
        with patch.object(llm_client._live, "_request_completion", side_effect=batches) as complete:
            response = llm_client.generate_test_cases(request, system_prompt=prompt)
        messages = complete.call_args_list[1].args[-1]
        self.assertEqual(messages[0]["content"], prompt)
        for source in (request.source_file_name, request.source_url):
            self.assertIn(source, messages[1]["content"])
        for title in ("[功能]领取首充奖励", "切换阴影"):
            self.assertIn(title, messages[2]["content"])
        self.assertIn("跳过", messages[3]["content"])
        richer, blank, third = response.test_cases
        self.assertEqual([richer.serial, blank.serial, third.serial], [1, 2, 3])
        self.assertEqual((richer.title, richer.module_name, richer.priority, richer.case_type, richer.precondition),
                         ("[弱网]领取首充奖励校验", "商城-重试", "P0", "compatibility", "已重连"))
        self.assertEqual(richer.steps[1].expected_result, "2. 余额增加10")
        self.assertEqual(richer.remark, "[依赖GM] A|B\n[策划案](https://doc.test/p#3)")
        self.assertEqual(blank.remark, "")
        self.assertEqual(third.remark, "见第4章")

    def test_similarity_threshold_is_inclusive_and_keeps_distinct_cases(self):
        from app.service import GeneratedTestCase, _deduplicate_cases
        def case(title, action):
            return GeneratedTestCase(title=title, case_type="functional", priority="P1",
                                     steps=[{"step_order": 1, "action": action, "expected_result": "完成"}])
        before = case("甲乙丙丁戊", "打开")
        at_threshold = case("甲乙丙丁己", "打开并复核")
        below_threshold = case("甲乙丙庚辛", "提交")
        self.assertEqual(_deduplicate_cases([before, below_threshold, at_threshold]), [at_threshold, below_threshold])

    def test_deduplication_preserves_direction_and_first_winner_order(self):
        from app.service import GeneratedTestCase, _deduplicate_cases

        def case(title, action="打开"):
            return GeneratedTestCase(title=title, case_type="functional", priority="P1",
                                     steps=[{"step_order": 1, "action": action, "expected_result": "完成"}])

        # SequenceMatcher("aaaba", "abaab") scores 0.8 and the reverse scores 0.6.
        first, second = case("abaab"), case("aaaba")
        self.assertEqual(_deduplicate_cases([first, second]), [first])
        self.assertEqual(_deduplicate_cases([second, first]), [second, first])

        # The earliest title matches both winners. Only the richer one can
        # claim its position, and a discarded title cannot suppress another.
        shared = case("甲乙丙丁己")
        other = case("甲乙丙庚己", "打开界面")
        richer = case("甲乙丙丁戊", "打开并复核详情")
        self.assertEqual(_deduplicate_cases([shared, other, richer]), [richer, other])

    def test_markdown_invalid_columns_fail_and_truncated_last_row_is_not_imported(self):
        header = HEADER + "\n|" + ":---|" * 8 + "\n"
        complete_row = "| 2 | 商城 | 购买 | P0 | 登录 | 下单 | 扣款 | |"
        with self.assertRaisesRegex(ValueError, "八列"):
            read_case_table(header + complete_row.replace("扣款 | |", "扣款 |"), False)
        with self.assertRaisesRegex(ValueError, "表头"):
            read_case_table(header.replace("备注", "类型") + complete_row, False)
        rows, _ = read_case_table(header + complete_row + "\n| 3 | 商城 | 半条 |", True)
        self.assertEqual([row["title"] for row in rows], ["购买"])

    def test_extract_uploaded_document_parses_docx_and_pdf(self):
        # Build a minimal valid DOCX in memory with a heading and a table.
        doc_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
            '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>商城系统</w:t></w:r></w:p>'
            '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>道具</w:t></w:r></w:p></w:tc>'
            '<w:tc><w:p><w:r><w:t>价格</w:t></w:r></w:p></w:tc></w:tr>'
            '<w:tr><w:tc><w:p><w:r><w:t>月卡</w:t></w:r></w:p></w:tc>'
            '<w:tc><w:p><w:r><w:t>30元</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
            '</w:body></w:document>'
        )
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("word/document.xml", doc_xml)
        docx_text = extract_uploaded_document("商城策划案.docx", base64.b64encode(buf.getvalue()).decode("ascii"))
        self.assertIn("# 商城系统", docx_text)
        self.assertIn("| 道具 | 价格 |", docx_text)
        self.assertIn("| 月卡 | 30元 |", docx_text)

        # Build a minimal FlateDecode PDF with a BT..ET text stream.
        compressed = zlib.compress(b"BT (Login Flow Spec 100%) Tj ET")
        pdf_bytes = b"%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n" + compressed + b"\nendstream\nendobj\n%%EOF"
        pdf_text = extract_uploaded_document("spec.pdf", base64.b64encode(pdf_bytes).decode("ascii"))
        self.assertIn("Login Flow Spec 100%", pdf_text)

    def test_docx_text_limit_and_validation_of_remaining_xml(self):
        from app.service import MAX_SOURCE_TEXT_CHARS, _truncate_text

        def extract(body, ending="</w:body></w:document>"):
            doc_xml = (
                '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
                + body + ending
            )
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as archive:
                archive.writestr("word/document.xml", doc_xml)
            return extract_uploaded_document("sample.docx", base64.b64encode(buf.getvalue()).decode("ascii"))

        prefix = "甲" * (MAX_SOURCE_TEXT_CHARS - 3)
        paragraph = f"<w:p><w:t>{prefix}</w:t><w:br/><w:br/><w:br/><w:t>乙</w:t></w:p>"
        expected = prefix + "\n\n乙"
        self.assertEqual(extract(paragraph + "<w:p/>"), expected)
        self.assertEqual(extract(paragraph + "<w:p><w:t>丙</w:t></w:p>"), _truncate_text(expected + "\n丙"))
        with self.assertRaises(ET.ParseError):
            extract(paragraph + "<w:p><w:t>丙</w:t></w:p>", "</w:body><malformed></w:document>")

    def test_docx_archive_errors_after_streaming(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as archive:
            archive.writestr("docProps/core.xml", "<core/>")
        with self.assertRaisesRegex(ValueError, r"word/document\.xml"):
            extract_uploaded_document("sample.docx", base64.b64encode(buf.getvalue()).decode("ascii"))

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as archive:
            archive.writestr("word/document.xml", (
                '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
                "<w:p><w:t>" + "a" * 70000 + "</w:t></w:p><w:p><w:t>last-paragraph</w:t></w:p>"
                "</w:body></w:document>"
            ))
        damaged = buf.getvalue().replace(b"last-paragraph", b"lost-paragraph")
        with self.assertRaises(zipfile.BadZipFile):
            extract_uploaded_document("sample.docx", base64.b64encode(damaged).decode("ascii"))

    def test_extract_json_recovers_complete_cases_when_truncated(self):
        from app.service import _extract_json_object

        truncated = """```json
{
  "test_points": ["魔器激活条件校验", "魔器升星消耗边界"],
  "test_cases": [
    {
      "module_name": "魔器激活",
      "title": "TC-魔器-FUNC-0001 满足条件激活首件魔器",
      "priority": "P0",
      "case_type": "functional",
      "precondition": "角色达到30级且拥有魔器碎片100个",
      "steps": [
        {"step_order": 1, "action": "打开魔器界面点击激活", "expected_result": "扣除100碎片并激活魔器，战力按配置公式提升"}
      ]
    },
    {
      "module_name": "魔器升星",
      "title": "TC-魔器-FUNC-0002 材料不足时升星拦截",
      "priority": "P1",
      "case_type": "functional",
      "precondition": "魔器已激活，背包升星石为0",
      "steps": [
        {"step_order": 1, "action": "点击升星按钮", "expected_result": "提示材料不足，魔器星级与货币余额均无变化"}
      ]
    },
    {
      "module_name": "魔器弱网",
      "title": "TC-魔器-NET-0003 升星弱网断线重试防重复扣
"""
        parsed = _extract_json_object(truncated)
        self.assertEqual(parsed["test_points"], ["魔器激活条件校验", "魔器升星消耗边界"])
        self.assertEqual(len(parsed["test_cases"]), 2)
        self.assertEqual(parsed["test_cases"][0]["module_name"], "魔器激活")
        self.assertEqual(parsed["test_cases"][1]["module_name"], "魔器升星")

    def test_extract_json_recovers_cases_around_midstream_quote_error_and_trailing_commas(self):
        from app.service import _extract_json_object

        malformed = """{
  "test_points": ["校验点1",],
  "test_cases": [
    {"module_name": "魔器激活", "title": "TC-0001 正常激活", "priority": "P0", "case_type": "functional", "steps": [{"step_order": 1, "action": "点击激活", "expected_result": "激活成功"}]},
    {"module_name": "魔器升星", "title": "TC-0002 点击"升星"按钮异常", "priority": "P1", "case_type": "functional", "steps": [{"step_order": 1, "action": "点击", "expected_result": "提示"}]},
    {"module_name": "魔器洗炼", "title": "TC-0003 洗炼属性锁定", "priority": "P1", "case_type": "functional", "steps": [{"step_order": 1, "action": "锁定属性并洗炼", "expected_result": "已锁定属性不变，其余属性刷新"}]}
  ]
}"""
        parsed = _extract_json_object(malformed)
        self.assertEqual(len(parsed["test_cases"]), 2)
        self.assertEqual(parsed["test_cases"][0]["title"], "TC-0001 正常激活")
        self.assertEqual(parsed["test_cases"][1]["title"], "TC-0003 洗炼属性锁定")

    def test_live_deepseek_continues_automatically_when_truncated_by_length(self):
        import httpx
        import json as json_lib

        calls = []

        def fake_post(self_client, url, headers=None, json=None):
            calls.append(json)
            if len(calls) == 1:
                body = (
                    '{"test_points":["消耗顺序校验"],"has_more":true,"test_cases":['
                    '{"module_name":"魔印进阶","title":"TC-魔印进阶-FUNC-0001 进阶成功品阶+1","priority":"P0","case_type":"functional","steps":[{"step_order":1,"action":"点击进阶","expected_result":"品阶+1"}]},'
                    '{"module_name":"消耗顺序","title":"TC-消耗顺序-FUNC-0002 优先扣不可交易材料","priority":"P0","case_type":"functional","steps":[{"step_order":1,"action":"点击强化","expected_result":"先扣不可交易"}]},'
                    '{"module_name":"魔印分解","title":"TC-魔印分解-FUNC-0003 截断未完'
                )
                return httpx.Response(
                    200,
                    json={"choices": [{"finish_reason": "length", "message": {"content": body}}]},
                )
            body2 = {
                "test_points": ["消耗顺序校验", "弱网重试幂等性"],
                "has_more": False,
                "test_cases": [
                    # Duplicate of round 1 (different TC prefix) must be deduplicated
                    {"module_name": "消耗顺序", "title": "TC-消耗顺序-FUNC-0009 优先扣不可交易材料", "priority": "P0", "case_type": "functional", "steps": [{"step_order": 1, "action": "点击强化", "expected_result": "先扣不可交易"}]},
                    {"module_name": "魔印分解", "title": "TC-魔印分解-FUNC-0003 已装备魔印禁止分解", "priority": "P1", "case_type": "functional", "steps": [{"step_order": 1, "action": "尝试分解已装备魔印", "expected_result": "拦截提示需先卸下"}]},
                    {"module_name": "弱网与重连", "title": "TC-魔印强化-NET-0004 强化请求弱网超时重发防双扣", "priority": "P0", "case_type": "compatibility", "steps": [{"step_order": 1, "action": "弱网下点击强化并重连", "expected_result": "服务端幂等仅扣一次材料"}]},
                ],
            }
            return httpx.Response(
                200,
                json={"choices": [{"finish_reason": "stop", "message": {"content": json_lib.dumps(body2, ensure_ascii=False)}}]},
            )

        req = TestCaseGenerateRequest(
            feature_name="魔器系统",
            expert_role="mobile_game",
            generation_type="case_generation",
            project_name="传奇-M",
            source_file_name="魔器系统.docx",
            source_content="# 魔器系统\n## 魔印进阶\n## 消耗顺序\n## 魔印分解\n",
            requirement_title="魔器系统的测试用例",
            requirement_description="根据策划案完整生成用例",
            preferences={"max_cases": 50},
            ai_config=AIConfig(ai_name="DeepSeek", api_key="sk-live-test-key"),
        )
        prompt_text = read_role_prompt(req)
        with patch("httpx.Client.post", new=fake_post):
            result = llm_client.generate_test_cases(req, system_prompt=prompt_text)

        self.assertEqual(len(calls), 2)
        # Round 2 preserves identical system + user prompt prefix for KV caching
        self.assertEqual(calls[0]["messages"][0], calls[1]["messages"][0])
        self.assertEqual(calls[0]["messages"][1], calls[1]["messages"][1])
        self.assertIn("优先扣不可交易材料", calls[1]["messages"][2]["content"])
        self.assertEqual(len(result.test_cases), 4)
        self.assertEqual([c.module_name for c in result.test_cases], ["魔印进阶", "消耗顺序", "魔印分解", "弱网与重连"])
        for c in result.test_cases:
            self.assertFalse(c.title.startswith("TC-"), f"title still has TC prefix: {c.title}")

    def test_clean_titles_and_strict_section_grouping_without_interleaving(self):
        import httpx
        import json as json_lib

        interleaved_payload = {
            "test_points": ["分区排序验证"],
            "has_more": False,
            "test_cases": [
                {"module_name": "魔印强化", "title": "TC-强化-FUNC-0001 强化成功等级+1", "priority": "P0", "case_type": "functional", "steps": [{"step_order": 1, "action": "点击强化", "expected_result": "等级+1"}]},
                {"module_name": "弱网", "title": "TC-强化-NET-0141 强化请求上行丢包5%一致性", "priority": "P0", "case_type": "compatibility", "steps": [{"step_order": 1, "action": "弱网强化", "expected_result": "材料不双扣"}]},
                {"module_name": "配置表", "title": "【TC-配置-FUNC-0094】MagicEquip_Base字段完整性校验", "priority": "P1", "case_type": "functional", "steps": [{"step_order": 1, "action": "检查配置表", "expected_result": "字段合法"}]},
                {"module_name": "安全", "title": "TC-分解-SEC-0158 越权分解他人魔印拦截", "priority": "P0", "case_type": "security", "steps": [{"step_order": 1, "action": "伪造他人ID分解", "expected_result": "服务端拒绝"}]},
                {"module_name": "魔印进阶", "title": "[FUNC] 进阶成功品阶+1等级重置+0", "priority": "P0", "case_type": "functional", "steps": [{"step_order": 1, "action": "点击进阶", "expected_result": "品阶+1"}]},
                {"module_name": "容灾开关", "title": "TC-容灾-FUNC-0138 系统开关关闭页签锁定", "priority": "P0", "case_type": "functional", "steps": [{"step_order": 1, "action": "关闭开关进入", "expected_result": "提示暂未开放"}]},
                {"module_name": "魔印强化", "title": "TC-强化-FUNC-0142 强化材料不足拦截提示", "priority": "P1", "case_type": "functional", "steps": [{"step_order": 1, "action": "材料不足点击强化", "expected_result": "提示材料不足"}]},
                {"module_name": "接口", "title": "TC-魔印-API-0150 强化协议非法参数校验", "priority": "P1", "case_type": "api", "steps": [{"step_order": 1, "action": "发送负数数量", "expected_result": "返回错误码"}]},
                {"module_name": "中断", "title": "TC-强化-INT-0147 强化过程切后台30秒恢复", "priority": "P1", "case_type": "compatibility", "steps": [{"step_order": 1, "action": "切后台返回", "expected_result": "状态同步正确"}]},
                {"module_name": "性能", "title": "TC-系统-PERF-0160 背包1000件魔印排序帧率", "priority": "P2", "case_type": "performance", "steps": [{"step_order": 1, "action": "打开背包滑动", "expected_result": "无明显卡顿"}]},
                {"module_name": "兼容性", "title": "TC-系统-COMP-0165 刘海屏魔器界面安全区适配", "priority": "P2", "case_type": "compatibility", "steps": [{"step_order": 1, "action": "刘海屏打开界面", "expected_result": "按钮不被遮挡"}]},
            ],
        }

        def fake_post(self_client, url, headers=None, json=None):
            return httpx.Response(
                200,
                json={"choices": [{"finish_reason": "stop", "message": {"content": json_lib.dumps(interleaved_payload, ensure_ascii=False)}}]},
            )

        req = TestCaseGenerateRequest(
            feature_name="魔器系统",
            expert_role="mobile_game",
            generation_type="case_generation",
            project_name="传奇-M",
            requirement_title="魔器系统的测试用例",
            requirement_description="验证分组排序与测试点去前缀",
            preferences={"max_cases": 50},
            ai_config=AIConfig(ai_name="DeepSeek", api_key="sk-live-test-key"),
        )
        with patch("httpx.Client.post", new=fake_post):
            result = llm_client.generate_test_cases(req, system_prompt=read_role_prompt(req))

        self.assertEqual(
            [c.module_name for c in result.test_cases],
            [
                "魔印强化",
                "魔印强化",
                "魔印进阶",
                "容灾开关",
                "配置表",
                "弱网",
                "中断",
                "接口",
                "安全",
                "性能",
                "兼容性",
            ],
        )
        self.assertEqual(result.test_cases[0].title, "强化成功等级+1")
        self.assertEqual(result.test_cases[1].title, "强化材料不足拦截提示")
        self.assertEqual(result.test_cases[4].title, "MagicEquip_Base字段完整性校验")
        self.assertEqual(result.test_cases[5].title, "强化请求上行丢包5%一致性")
        for c in result.test_cases:
            self.assertNotRegex(c.title, r"^(?:【|\[)?(?:TC-|FUNC|NET|INT|PRO|API|SEC|PERF|COMP)")


if __name__ == "__main__":
    unittest.main()
