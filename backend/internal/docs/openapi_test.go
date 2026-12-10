package docs_test

import (
	"reflect"
	"testing"

	"project-management-system/backend/internal/docs"
)

func TestChangeMyPasswordOpenAPIContract(t *testing.T) {
	spec := docs.OpenAPISpec()
	path := spec["paths"].(map[string]any)["/api/v1/auth/me/password"].(map[string]any)
	op := path["patch"].(map[string]any)
	security := spec["security"]
	if override, ok := op["security"]; ok {
		security = override
	}
	if !reflect.DeepEqual(security, []map[string]any{{"bearerAuth": []string{}}}) {
		t.Fatalf("password change authentication = %#v", security)
	}

	jsonSchema := func(container map[string]any) map[string]any {
		content := container["content"].(map[string]any)["application/json"].(map[string]any)
		return content["schema"].(map[string]any)
	}
	body := op["requestBody"].(map[string]any)
	if body["required"] != true || jsonSchema(body)["$ref"] != "#/components/schemas/ChangeMyPasswordRequest" {
		t.Fatalf("request body = %#v", body)
	}
	schema := spec["components"].(map[string]any)["schemas"].(map[string]any)["ChangeMyPasswordRequest"].(map[string]any)
	fields := []string{"old_password", "new_password"}
	if !reflect.DeepEqual(schema["required"], fields) {
		t.Fatalf("required fields = %#v", schema["required"])
	}
	for _, field := range fields {
		property := schema["properties"].(map[string]any)[field].(map[string]any)
		if property["type"] != "string" || property["format"] != "password" || property["writeOnly"] != true {
			t.Errorf("%s = %#v", field, property)
		}
	}

	responses := op["responses"].(map[string]any)
	success := jsonSchema(responses["200"].(map[string]any))
	updated := success["properties"].(map[string]any)["updated"].(map[string]any)
	if !reflect.DeepEqual(success["required"], []string{"updated"}) || updated["type"] != "boolean" || !reflect.DeepEqual(updated["enum"], []bool{true}) {
		t.Fatalf("success response = %#v", success)
	}
	badRequest := jsonSchema(responses["400"].(map[string]any))
	codes := badRequest["properties"].(map[string]any)["code"].(map[string]any)["enum"]
	if !reflect.DeepEqual(badRequest["required"], []string{"code", "error"}) ||
		!reflect.DeepEqual(codes, []string{"incorrect_old_password", "password_unchanged", "new_password_required", "invalid_password_request"}) {
		t.Fatalf("unexpected password validation error schema: %#v", badRequest)
	}
	for _, status := range []string{"401", "500", "503"} {
		if got := jsonSchema(responses[status].(map[string]any))["$ref"]; got != "#/components/schemas/Error" {
			t.Errorf("%s response schema = %v", status, got)
		}
	}
}

func TestCreateTaskCommentOpenAPIContract(t *testing.T) {
	spec := docs.OpenAPISpec()
	paths := spec["paths"].(map[string]any)
	path, ok := paths["/api/v1/tasks/{taskId}/comments"].(map[string]any)
	if !ok {
		t.Fatal("missing create task comment path")
	}
	op, ok := path["post"].(map[string]any)
	if !ok {
		t.Fatal("missing create task comment POST operation")
	}
	if op["operationId"] != "createTaskComment" {
		t.Fatalf("operationId = %v", op["operationId"])
	}
	parameters := op["parameters"].([]map[string]any)
	if len(parameters) != 1 || parameters[0]["name"] != "taskId" || parameters[0]["in"] != "path" || parameters[0]["required"] != true || parameters[0]["schema"].(map[string]any)["type"] != "integer" {
		t.Fatalf("taskId parameter = %#v", parameters)
	}

	content := op["requestBody"].(map[string]any)["content"].(map[string]any)
	jsonSchema := content["application/json"].(map[string]any)["schema"].(map[string]any)
	if jsonSchema["type"] != "object" || !reflect.DeepEqual(jsonSchema["required"], []string{"content"}) {
		t.Fatalf("JSON schema = %#v", jsonSchema)
	}
	if jsonSchema["properties"].(map[string]any)["content"].(map[string]any)["minLength"] != 1 {
		t.Fatalf("JSON content schema = %#v", jsonSchema["properties"])
	}

	multipartSchema := content["multipart/form-data"].(map[string]any)["schema"].(map[string]any)
	if multipartSchema["type"] != "object" {
		t.Fatalf("multipart schema = %#v", multipartSchema)
	}
	if _, required := multipartSchema["required"]; required {
		t.Fatalf("multipart must not globally require content: %#v", multipartSchema)
	}
	multipartProperties := multipartSchema["properties"].(map[string]any)
	if multipartProperties["content"].(map[string]any)["type"] != "string" {
		t.Fatalf("multipart content schema = %#v", multipartProperties["content"])
	}
	attachments := multipartProperties["attachments"].(map[string]any)
	if attachments["type"] != "array" || attachments["items"].(map[string]any)["type"] != "string" || attachments["items"].(map[string]any)["format"] != "binary" {
		t.Fatalf("multipart attachments schema = %#v", attachments)
	}

	responses := op["responses"].(map[string]any)
	for _, status := range []string{"201", "400", "401", "403", "404"} {
		if _, ok := responses[status]; !ok {
			t.Fatalf("missing %s response", status)
		}
	}
}

func TestDeleteTaskAttachmentOpenAPIContract(t *testing.T) {
	spec := docs.OpenAPISpec()
	paths := spec["paths"].(map[string]any)
	path, ok := paths["/api/v1/attachments/{attachmentId}"].(map[string]any)
	if !ok {
		t.Fatal("missing delete task attachment path")
	}
	op, ok := path["delete"].(map[string]any)
	if !ok {
		t.Fatal("missing delete task attachment DELETE operation")
	}
	if !reflect.DeepEqual(op["tags"], []string{"Tasks"}) {
		t.Fatalf("tags = %#v, want []string{\"Tasks\"}", op["tags"])
	}
	if op["summary"] != "删除任务附件" {
		t.Fatalf("summary = %v, want 删除任务附件", op["summary"])
	}
	if op["operationId"] != "deleteTaskAttachment" {
		t.Fatalf("operationId = %v, want deleteTaskAttachment", op["operationId"])
	}
	parameters, ok := op["parameters"].([]map[string]any)
	if !ok {
		t.Fatalf("parameters = %#v, want path parameter", op["parameters"])
	}
	var attachmentIDParameter map[string]any
	for _, parameter := range parameters {
		if parameter["name"] == "attachmentId" {
			attachmentIDParameter = parameter
			break
		}
	}
	if attachmentIDParameter == nil {
		t.Fatalf("attachmentId parameter missing: %#v", parameters)
	}
	if attachmentIDParameter["in"] != "path" || attachmentIDParameter["required"] != true {
		t.Fatalf("attachmentId parameter = %#v", attachmentIDParameter)
	}
	schema, ok := attachmentIDParameter["schema"].(map[string]any)
	if !ok || schema["type"] != "integer" {
		t.Fatalf("attachmentId schema = %#v, want integer", attachmentIDParameter["schema"])
	}
	responses := op["responses"].(map[string]any)
	wantStatuses := []string{"204", "400", "401", "403", "404", "500"}
	for _, status := range wantStatuses {
		if _, ok := responses[status]; !ok {
			t.Fatalf("missing %s response", status)
		}
	}
	noContentResponse, ok := responses["204"].(map[string]any)
	if !ok || len(noContentResponse) != 1 || noContentResponse["description"] == "" {
		t.Fatalf("204 response = %#v, want description only", responses["204"])
	}
	for _, status := range []string{"400", "401", "403", "404", "500"} {
		response, ok := responses[status].(map[string]any)
		if !ok {
			t.Fatalf("%s response = %#v", status, responses[status])
		}
		ref := response["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)["$ref"]
		if ref != "#/components/schemas/Error" {
			t.Fatalf("%s schema = %v, want common Error", status, ref)
		}
	}
}

func TestWorkItemPrioritySchemasKeepTaskP4Isolated(t *testing.T) {
	schemas := docs.OpenAPISpec()["components"].(map[string]any)["schemas"].(map[string]any)
	tests := []struct {
		schema string
		want   []string
	}{
		{schema: "Task", want: []string{"P0", "P1", "P2", "P3", "P4"}},
		{schema: "Bug", want: []string{"P0", "P1", "P2", "P3"}},
		{schema: "TestCase", want: []string{"P0", "P1", "P2", "P3"}},
	}

	for _, tt := range tests {
		t.Run(tt.schema, func(t *testing.T) {
			properties := schemas[tt.schema].(map[string]any)["properties"].(map[string]any)
			got := properties["priority"].(map[string]any)["enum"].([]string)
			if !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("%s priority enum = %v, want %v", tt.schema, got, tt.want)
			}
		})
	}
}

func TestBugFixedFieldsOpenAPIContract(t *testing.T) {
	spec := docs.OpenAPISpec()
	schemas := spec["components"].(map[string]any)["schemas"].(map[string]any)
	wantTypes := []string{"功能", "界面", "性能", "安全", "兼容", "协议", "弱网", "接口", "SDK"}
	wantPlatforms := []string{"iOS", "Android", "PC"}

	for _, name := range []string{"Bug", "CreateBugRequest", "UpdateBugRequest"} {
		schema, ok := schemas[name].(map[string]any)
		if !ok {
			t.Fatalf("missing %s schema", name)
		}
		properties := schema["properties"].(map[string]any)
		for _, field := range []string{"type", "is_reproducible", "platforms"} {
			if _, ok := properties[field].(map[string]any); !ok {
				t.Fatalf("%s missing %s property", name, field)
			}
		}
		if got := properties["type"].(map[string]any)["enum"]; !reflect.DeepEqual(got, wantTypes) {
			t.Fatalf("%s type enum = %#v, want %v", name, got, wantTypes)
		}
		if got := properties["is_reproducible"].(map[string]any)["type"]; got != "boolean" {
			t.Fatalf("%s is_reproducible type = %v, want boolean", name, got)
		}
		platforms := properties["platforms"].(map[string]any)
		if platforms["type"] != "array" || !reflect.DeepEqual(platforms["items"].(map[string]any)["enum"], wantPlatforms) {
			t.Fatalf("%s platforms = %#v", name, platforms)
		}
	}
	for _, name := range []string{"CreateBugRequest", "UpdateBugRequest"} {
		required := schemas[name].(map[string]any)["required"]
		if !reflect.DeepEqual(required, []string{"title"}) {
			t.Fatalf("%s required = %#v, want [title]", name, required)
		}
	}

	attachment, ok := schemas["Attachment"].(map[string]any)
	if !ok || attachment["type"] != "object" {
		t.Fatalf("Attachment schema = %#v", schemas["Attachment"])
	}
	bugProperties := schemas["Bug"].(map[string]any)["properties"].(map[string]any)
	if _, ok := bugProperties["attachments"].(map[string]any); !ok {
		t.Fatal("Bug missing attachments property")
	}
	attachments := bugProperties["attachments"].(map[string]any)
	if attachments["type"] != "array" || attachments["items"].(map[string]any)["$ref"] != "#/components/schemas/Attachment" {
		t.Fatalf("Bug attachments = %#v", attachments)
	}

	paths := spec["paths"].(map[string]any)
	collection := paths["/api/v1/projects/{projectId}/bugs"].(map[string]any)
	list := collection["get"].(map[string]any)
	create := collection["post"].(map[string]any)
	listSchema := openAPIJSONResponseSchema(t, list, "list", "200")
	listProperties := listSchema["properties"].(map[string]any)
	bugs := listProperties["bugs"].(map[string]any)
	if bugs["type"] != "array" || bugs["items"].(map[string]any)["$ref"] != "#/components/schemas/Bug" {
		t.Fatalf("list 200 schema = %#v", listSchema)
	}
	for _, status := range []string{"400", "401", "403"} {
		assertOpenAPIErrorResponse(t, list, "list", status)
	}
	createRef := create["requestBody"].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)["$ref"]
	if createRef != "#/components/schemas/CreateBugRequest" {
		t.Fatalf("create request schema = %v", createRef)
	}
	for _, status := range []string{"201", "400"} {
		if _, ok := create["responses"].(map[string]any)[status]; !ok {
			t.Fatalf("create missing %s response", status)
		}
	}
	if ref := openAPIJSONResponseSchema(t, create, "create", "201")["properties"].(map[string]any)["bug"].(map[string]any)["$ref"]; ref != "#/components/schemas/Bug" {
		t.Fatalf("create 201 bug schema = %v", ref)
	}
	assertOpenAPIErrorResponse(t, create, "create", "400")
	for _, status := range []string{"401", "403", "500"} {
		assertOpenAPIErrorResponse(t, create, "create", status)
	}

	item := paths["/api/v1/bugs/{bugId}"].(map[string]any)
	detail := item["get"].(map[string]any)
	if ref := openAPIJSONResponseSchema(t, detail, "detail", "200")["properties"].(map[string]any)["bug"].(map[string]any)["$ref"]; ref != "#/components/schemas/Bug" {
		t.Fatalf("detail 200 bug schema = %v", ref)
	}
	for _, status := range []string{"400", "401", "403", "404"} {
		assertOpenAPIErrorResponse(t, detail, "detail", status)
	}
	update, ok := item["patch"].(map[string]any)
	if !ok {
		t.Fatal("missing update bug PATCH operation")
	}
	updateRef := update["requestBody"].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)["$ref"]
	if updateRef != "#/components/schemas/UpdateBugRequest" {
		t.Fatalf("update request schema = %v", updateRef)
	}
	for _, status := range []string{"200", "400"} {
		if _, ok := update["responses"].(map[string]any)[status]; !ok {
			t.Fatalf("update missing %s response", status)
		}
	}
	if ref := openAPIJSONResponseSchema(t, update, "update", "200")["properties"].(map[string]any)["bug"].(map[string]any)["$ref"]; ref != "#/components/schemas/Bug" {
		t.Fatalf("update 200 bug schema = %v", ref)
	}
	assertOpenAPIErrorResponse(t, update, "update", "400")
	for _, status := range []string{"401", "403", "404", "500"} {
		assertOpenAPIErrorResponse(t, update, "update", status)
	}
}

func TestDeleteBugOpenAPIContract(t *testing.T) {
	spec := docs.OpenAPISpec()
	paths := spec["paths"].(map[string]any)
	item := paths["/api/v1/bugs/{bugId}"].(map[string]any)
	deleteOp, ok := item["delete"].(map[string]any)
	if !ok {
		t.Fatal("missing delete bug operation")
	}
	if deleteOp["operationId"] != "deleteBug" {
		t.Fatalf("delete operationId = %v, want deleteBug", deleteOp["operationId"])
	}
	if deleteOp["summary"] != "删除缺陷" {
		t.Fatalf("delete summary = %v, want 删除缺陷", deleteOp["summary"])
	}
	tags, ok := deleteOp["tags"].([]string)
	if !ok {
		t.Fatalf("delete tags = %#v, want []string containing Bugs", deleteOp["tags"])
	}
	hasBugsTag := false
	for _, tag := range tags {
		if tag == "Bugs" {
			hasBugsTag = true
			break
		}
	}
	if !hasBugsTag {
		t.Fatalf("delete tags = %#v, want Bugs", tags)
	}
	params, ok := deleteOp["parameters"].([]map[string]any)
	if !ok || len(params) != 1 || params[0]["name"] != "bugId" || params[0]["in"] != "path" || params[0]["required"] != true {
		t.Fatalf("delete parameters = %#v", deleteOp["parameters"])
	}
	if params[0]["schema"].(map[string]any)["type"] != "integer" {
		t.Fatalf("delete bugId schema = %#v", params[0]["schema"])
	}
	responses := deleteOp["responses"].(map[string]any)
	for _, status := range []string{"200", "401", "403", "404", "500"} {
		if _, ok := responses[status]; !ok {
			t.Fatalf("delete missing %s response", status)
		}
	}
	if ref := openAPIJSONResponseSchema(t, deleteOp, "delete", "200")["properties"].(map[string]any)["bug"].(map[string]any)["$ref"]; ref != "#/components/schemas/Bug" {
		t.Fatalf("delete 200 bug schema = %v", ref)
	}
}

func TestBugRequestTitleMinLengthOpenAPIContract(t *testing.T) {
	schemas := docs.OpenAPISpec()["components"].(map[string]any)["schemas"].(map[string]any)
	for _, name := range []string{"CreateBugRequest", "UpdateBugRequest"} {
		t.Run(name, func(t *testing.T) {
			properties := schemas[name].(map[string]any)["properties"].(map[string]any)
			title := properties["title"].(map[string]any)
			if title["minLength"] != 1 {
				t.Fatalf("title schema = %#v, want minLength 1", title)
			}
		})
	}
}

func TestBugDetailNullableReferencesOpenAPIContract(t *testing.T) {
	spec := docs.OpenAPISpec()
	detail := spec["paths"].(map[string]any)["/api/v1/bugs/{bugId}"].(map[string]any)["get"].(map[string]any)
	properties := openAPIJSONResponseSchema(t, detail, "detail", "200")["properties"].(map[string]any)
	for name, wantRef := range map[string]string{
		"related_task":      "#/components/schemas/Task",
		"related_test_case": "#/components/schemas/TestCase",
	} {
		t.Run(name, func(t *testing.T) {
			schema := properties[name].(map[string]any)
			if schema["nullable"] != true {
				t.Fatalf("%s schema = %#v, want nullable true", name, schema)
			}
			if _, exists := schema["$ref"]; exists {
				t.Fatalf("%s uses ineffective $ref sibling: %#v", name, schema)
			}
			allOf, ok := schema["allOf"].([]map[string]any)
			if !ok || len(allOf) != 1 || allOf[0]["$ref"] != wantRef {
				t.Fatalf("%s allOf = %#v, want ref %s", name, schema["allOf"], wantRef)
			}
		})
	}
}

func openAPIJSONResponseSchema(t *testing.T, operation map[string]any, operationName string, status string) map[string]any {
	t.Helper()
	responses, ok := operation["responses"].(map[string]any)
	if !ok {
		t.Fatalf("%s responses = %#v", operationName, operation["responses"])
	}
	response, ok := responses[status].(map[string]any)
	if !ok {
		t.Fatalf("%s %s response = %#v", operationName, status, responses[status])
	}
	content, ok := response["content"].(map[string]any)
	if !ok {
		t.Fatalf("%s %s missing content", operationName, status)
	}
	mediaType, ok := content["application/json"].(map[string]any)
	if !ok {
		t.Fatalf("%s %s missing application/json content", operationName, status)
	}
	schema, ok := mediaType["schema"].(map[string]any)
	if !ok {
		t.Fatalf("%s %s schema = %#v", operationName, status, mediaType["schema"])
	}
	return schema
}

func assertOpenAPIErrorResponse(t *testing.T, operation map[string]any, operationName string, status string) {
	t.Helper()
	responses, ok := operation["responses"].(map[string]any)
	if !ok {
		t.Fatalf("%s responses = %#v", operationName, operation["responses"])
	}
	response, ok := responses[status].(map[string]any)
	if !ok {
		t.Fatalf("%s %s response = %#v", operationName, status, responses[status])
	}
	content, ok := response["content"].(map[string]any)
	if !ok {
		t.Fatalf("%s %s missing content", operationName, status)
	}
	mediaType, ok := content["application/json"].(map[string]any)
	if !ok {
		t.Fatalf("%s %s missing application/json content", operationName, status)
	}
	schema, ok := mediaType["schema"].(map[string]any)
	if !ok || schema["$ref"] != "#/components/schemas/Error" {
		t.Fatalf("%s %s schema = %#v, want common Error", operationName, status, mediaType["schema"])
	}
}

func TestDateSettingOpenAPISchemasAndOperations(t *testing.T) {
	spec := docs.OpenAPISpec()
	schemas := spec["components"].(map[string]any)["schemas"].(map[string]any)
	for _, name := range []string{"DateSetting", "DateSettingInput"} {
		if _, ok := schemas[name]; !ok {
			t.Fatalf("missing %s schema", name)
		}
	}
	dateErrorProps := schemas["DateSettingError"].(map[string]any)["properties"].(map[string]any)
	if _, ok := dateErrorProps["message"]; !ok {
		t.Fatal("DateSettingError must document the Chinese message")
	}
	settingProps := schemas["DateSetting"].(map[string]any)["properties"].(map[string]any)
	inputProps := schemas["DateSettingInput"].(map[string]any)["properties"].(map[string]any)
	if settingProps["version"].(map[string]any)["format"] != "int64" || inputProps["version"].(map[string]any)["format"] != "int64" {
		t.Fatal("versions must be int64")
	}
	if !reflect.DeepEqual(settingProps["timezone"].(map[string]any)["enum"], []string{"Asia/Shanghai"}) {
		t.Fatalf("timezone = %#v", settingProps["timezone"])
	}
	for _, key := range []string{"start_at", "end_at", "remind_at"} {
		oneOf := inputProps[key].(map[string]any)["oneOf"].([]map[string]any)
		if len(oneOf) != 4 || oneOf[0]["format"] != "date-time" || oneOf[1]["pattern"] != `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$` || oneOf[2]["enum"].([]string)[0] != "" || oneOf[3]["type"] != "null" {
			t.Fatalf("%s oneOf = %#v", key, oneOf)
		}
	}
	if got := inputProps["entity_type"].(map[string]any)["enum"]; !reflect.DeepEqual(got, []string{"task", "project_version", "worklog"}) {
		t.Fatalf("entity enum = %#v", got)
	}

	path, ok := spec["paths"].(map[string]any)["/api/v1/date-settings/{entity_type}/{entity_id}/{field_key}"].(map[string]any)
	if !ok {
		t.Fatal("missing date-setting item path")
	}
	for _, method := range []string{"get", "put"} {
		op := path[method].(map[string]any)
		if op["operationId"] == "" {
			t.Fatalf("%s missing operationId", method)
		}
		responses := op["responses"].(map[string]any)
		for _, status := range []string{"200", "400", "401", "403", "404", "500"} {
			if _, ok := responses[status]; !ok {
				t.Fatalf("%s missing %s", method, status)
			}
		}
		if method == "put" {
			if _, ok := responses["409"]; !ok {
				t.Fatal("PUT missing 409")
			}
			ref := op["requestBody"].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)["$ref"]
			if ref != "#/components/schemas/DateSettingInput" {
				t.Fatalf("PUT schema = %v", ref)
			}
		}
		for _, status := range []string{"401", "404"} {
			ref := responses[status].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)["$ref"]
			if ref != "#/components/schemas/Error" {
				t.Fatalf("%s %s schema = %v, want common Error", method, status, ref)
			}
		}
		allOf := responses["403"].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)["allOf"].([]map[string]any)
		if allOf[0]["$ref"] != "#/components/schemas/DateSettingError" {
			t.Fatalf("%s forbidden response must reference DateSettingError", method)
		}
		if got := allOf[1]["properties"].(map[string]any)["error"].(map[string]any)["enum"]; !reflect.DeepEqual(got, []string{"forbidden"}) {
			t.Fatalf("%s forbidden error enum = %#v", method, got)
		}
	}
}

func TestDateReminderDeliveryOpenAPIExactSchemasAndResponses(t *testing.T) {
	spec := docs.OpenAPISpec()
	schemas := spec["components"].(map[string]any)["schemas"].(map[string]any)
	for _, name := range []string{"DateReminderCard", "DateReminderPendingResponse", "DateReminderAckRequest", "DateReminderAckResponse"} {
		if _, ok := schemas[name]; !ok {
			t.Fatalf("missing schema %s", name)
		}
	}
	card := schemas["DateReminderCard"].(map[string]any)
	required := card["required"].([]string)
	if len(required) != 10 {
		t.Fatalf("card required=%v", required)
	}
	if _, ok := card["properties"].(map[string]any)["project_id"]; !ok {
		t.Fatal("card project_id missing")
	}
	paths := spec["paths"].(map[string]any)
	for _, path := range []string{"/api/v1/date-reminders/pending", "/api/v1/date-reminders/ack"} {
		if _, ok := paths[path]; !ok {
			t.Fatalf("missing path %s", path)
		}
	}
	pending := paths["/api/v1/date-reminders/pending"].(map[string]any)["get"].(map[string]any)
	params := pending["parameters"].([]map[string]any)
	schema := params[0]["schema"].(map[string]any)
	if schema["default"] != 3 || schema["maximum"] != 3 {
		t.Fatalf("limit schema=%v", schema)
	}
	ack := paths["/api/v1/date-reminders/ack"].(map[string]any)["post"].(map[string]any)
	if _, ok := ack["requestBody"]; !ok {
		t.Fatal("ack request body missing")
	}
}

func TestTaskCustomFieldDefinitionOpenAPIContract(t *testing.T) {
	spec := docs.OpenAPISpec()
	schemas := spec["components"].(map[string]any)["schemas"].(map[string]any)
	for _, name := range []string{"TaskCustomFieldDefinition", "CreateTaskCustomFieldDefinitionInput", "UpdateTaskCustomFieldDefinitionInput"} {
		if _, ok := schemas[name]; !ok {
			t.Fatalf("missing %s schema", name)
		}
	}
	properties := schemas["TaskCustomFieldDefinition"].(map[string]any)["properties"].(map[string]any)
	wantTypes := []string{"single-select", "multi-select", "person", "number", "date", "text", "multiline", "radio", "checkbox"}
	if got := properties["field_type"].(map[string]any)["enum"]; !reflect.DeepEqual(got, wantTypes) {
		t.Fatalf("field types = %#v, want %#v", got, wantTypes)
	}
	for _, name := range []string{"TaskCustomFieldDefinition", "CreateTaskCustomFieldDefinitionInput"} {
		fieldID := schemas[name].(map[string]any)["properties"].(map[string]any)["field_id"].(map[string]any)
		if fieldID["pattern"] != `^[a-z0-9][a-z0-9._-]{0,127}$` || fieldID["maxLength"] != 128 {
			t.Fatalf("%s field_id contract = %#v", name, fieldID)
		}
	}
	for _, name := range []string{"TaskCustomFieldDefinition", "CreateTaskCustomFieldDefinitionInput", "UpdateTaskCustomFieldDefinitionInput"} {
		options := schemas[name].(map[string]any)["properties"].(map[string]any)["options"].(map[string]any)
		if options["maxItems"] != 100 || options["items"].(map[string]any)["maxLength"] != 128 {
			t.Fatalf("%s options bounds = %#v", name, options)
		}
	}
	paths := spec["paths"].(map[string]any)
	collection := paths["/api/v1/projects/{projectId}/task-custom-fields"].(map[string]any)
	item := paths["/api/v1/projects/{projectId}/task-custom-fields/{fieldId}"].(map[string]any)
	for method, operation := range map[string]any{"get": collection["get"], "post": collection["post"], "patch": item["patch"]} {
		if operation.(map[string]any)["operationId"] == "" {
			t.Fatalf("%s operationId missing", method)
		}
	}
	getSchema := collection["get"].(map[string]any)["responses"].(map[string]any)["200"].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)
	getItemsRef := getSchema["properties"].(map[string]any)["task_custom_fields"].(map[string]any)["items"].(map[string]any)["$ref"]
	if getItemsRef != "#/components/schemas/TaskCustomFieldDefinition" {
		t.Fatalf("GET item schema = %v", getItemsRef)
	}
	for method, operation := range map[string]any{"post": collection["post"], "patch": item["patch"]} {
		status := "200"
		if method == "post" {
			status = "201"
		}
		schema := operation.(map[string]any)["responses"].(map[string]any)[status].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)
		if got := schema["properties"].(map[string]any)["task_custom_field"].(map[string]any)["$ref"]; got != "#/components/schemas/TaskCustomFieldDefinition" {
			t.Fatalf("%s success schema = %v", method, got)
		}
	}
	if _, exists := item["delete"]; exists {
		t.Fatal("DELETE is outside this plan")
	}
}

func TestAdminWorkCalendarOpenAPIExactContract(t *testing.T) {
	spec := docs.OpenAPISpec()
	schemas := spec["components"].(map[string]any)["schemas"].(map[string]any)
	for _, name := range []string{"WorkCalendarDay", "WorkCalendarYearResponse", "WorkCalendarOverrideInput"} {
		if _, ok := schemas[name]; !ok {
			t.Fatalf("missing schema %s", name)
		}
	}
	path := spec["paths"].(map[string]any)["/api/v1/admin/work-calendar/{year}"].(map[string]any)
	for _, method := range []string{"get", "put", "delete"} {
		op := path[method].(map[string]any)
		if op["operationId"] == "" {
			t.Fatalf("%s operationId missing", method)
		}
		responses := op["responses"].(map[string]any)
		for _, status := range []string{"200", "400", "401", "403", "500"} {
			if _, ok := responses[status]; !ok {
				t.Fatalf("%s missing %s", method, status)
			}
		}
	}
}
