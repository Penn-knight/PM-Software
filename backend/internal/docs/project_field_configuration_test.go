package docs_test

import (
	"reflect"
	"testing"

	"project-management-system/backend/internal/docs"
)

func TestProjectFieldConfigurationOpenAPIContract(t *testing.T) {
	spec := docs.OpenAPISpec()
	schemas := spec["components"].(map[string]any)["schemas"].(map[string]any)
	for _, name := range []string{"ProjectFieldOption", "UpdateProjectFieldOption", "ProjectFieldConfiguration", "ProjectFieldConfigurationListEnvelope", "UpdateProjectFieldConfigurationRequest"} {
		if _, ok := schemas[name].(map[string]any); !ok {
			t.Fatalf("missing schema %s", name)
		}
	}

	option := schemas["ProjectFieldOption"].(map[string]any)
	if option["additionalProperties"] != false || !reflect.DeepEqual(option["required"], []string{"id", "label", "color", "position", "active", "built_in"}) {
		t.Fatalf("option contract = %#v", option)
	}
	properties := option["properties"].(map[string]any)
	if !reflect.DeepEqual(properties["color"].(map[string]any)["enum"], []string{"red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "gray"}) {
		t.Fatalf("color enum = %#v", properties["color"])
	}
	if !reflect.DeepEqual(properties["semantic"].(map[string]any)["enum"], []string{"todo", "in_progress", "done"}) {
		t.Fatalf("semantic enum = %#v", properties["semantic"])
	}

	configuration := schemas["ProjectFieldConfiguration"].(map[string]any)
	if configuration["additionalProperties"] != false {
		t.Fatalf("configuration additionalProperties = %#v", configuration["additionalProperties"])
	}
	wantRequired := []string{"project_id", "target", "field_key", "field_type", "version", "options"}
	if !reflect.DeepEqual(configuration["required"], wantRequired) {
		t.Fatalf("configuration required = %#v", configuration["required"])
	}
	configProperties := configuration["properties"].(map[string]any)
	if !reflect.DeepEqual(configProperties["target"].(map[string]any)["enum"], []string{"task", "bug"}) || !reflect.DeepEqual(configProperties["field_type"].(map[string]any)["enum"], []string{"single-select", "multi-select", "boolean"}) {
		t.Fatalf("configuration enums = %#v", configProperties)
	}
	if configProperties["version"].(map[string]any)["format"] != "int64" || configProperties["created_at"].(map[string]any)["format"] != "date-time" {
		t.Fatalf("configuration formats = %#v", configProperties)
	}

	request := schemas["UpdateProjectFieldConfigurationRequest"].(map[string]any)
	if request["additionalProperties"] != false || !reflect.DeepEqual(request["required"], []string{"expected_version", "options"}) {
		t.Fatalf("request contract = %#v", request)
	}
	requestOption := schemas["UpdateProjectFieldOption"].(map[string]any)
	if requestOption["additionalProperties"] != false || !reflect.DeepEqual(requestOption["required"], []string{"id", "label", "color", "position", "active"}) {
		t.Fatalf("request option contract = %#v", requestOption)
	}
	if _, ok := requestOption["properties"].(map[string]any)["built_in"]; !ok {
		t.Fatal("request option must describe optional built_in")
	}
	requestOptions := request["properties"].(map[string]any)["options"].(map[string]any)
	if requestOptions["items"].(map[string]any)["$ref"] != "#/components/schemas/UpdateProjectFieldOption" {
		t.Fatalf("request option ref = %#v", requestOptions)
	}
	listEnvelope := schemas["ProjectFieldConfigurationListEnvelope"].(map[string]any)
	if listEnvelope["additionalProperties"] != false {
		t.Fatalf("list envelope additionalProperties = %#v", listEnvelope)
	}

	paths := spec["paths"].(map[string]any)
	collection := paths["/api/v1/projects/{project_id}/field-configurations"].(map[string]any)
	if len(collection) != 1 {
		t.Fatalf("collection methods = %#v", collection)
	}
	get := collection["get"].(map[string]any)
	assertProjectFieldOpenAPIStatuses(t, get, []string{"200", "400", "401", "403", "404", "405"})
	if ref := projectFieldResponseRef(t, get, "200"); ref != "#/components/schemas/ProjectFieldConfigurationListEnvelope" {
		t.Fatalf("GET 200 ref = %v", ref)
	}
	assertProjectFieldParameter(t, get["parameters"].([]map[string]any), "project_id", "integer", nil)

	item := paths["/api/v1/projects/{project_id}/field-configurations/{target}/{field_key}"].(map[string]any)
	if len(item) != 1 {
		t.Fatalf("item methods = %#v", item)
	}
	patch := item["patch"].(map[string]any)
	assertProjectFieldOpenAPIStatuses(t, patch, []string{"200", "400", "401", "403", "404", "405", "409"})
	parameters := patch["parameters"].([]map[string]any)
	assertProjectFieldParameter(t, parameters, "project_id", "integer", nil)
	assertProjectFieldParameter(t, parameters, "target", "string", []string{"task", "bug"})
	assertProjectFieldParameter(t, parameters, "field_key", "string", nil)
	requestRef := patch["requestBody"].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)["$ref"]
	if requestRef != "#/components/schemas/UpdateProjectFieldConfigurationRequest" {
		t.Fatalf("PATCH request ref = %v", requestRef)
	}
	conflictSchema := patch["responses"].(map[string]any)["409"].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)
	if conflictSchema["additionalProperties"] != false || !reflect.DeepEqual(conflictSchema["required"], []string{"error", "field_configuration"}) || conflictSchema["properties"].(map[string]any)["field_configuration"].(map[string]any)["$ref"] != "#/components/schemas/ProjectFieldConfiguration" {
		t.Fatalf("409 schema = %#v", conflictSchema)
	}
	patchSuccess := patch["responses"].(map[string]any)["200"].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)
	if patchSuccess["additionalProperties"] != false || !reflect.DeepEqual(patchSuccess["required"], []string{"field_configuration"}) {
		t.Fatalf("PATCH 200 envelope = %#v", patchSuccess)
	}
}

func assertProjectFieldOpenAPIStatuses(t *testing.T, operation map[string]any, statuses []string) {
	t.Helper()
	responses := operation["responses"].(map[string]any)
	for _, status := range statuses {
		if _, ok := responses[status]; !ok {
			t.Fatalf("missing response %s in %#v", status, responses)
		}
	}
}

func projectFieldResponseRef(t *testing.T, operation map[string]any, status string) any {
	t.Helper()
	return operation["responses"].(map[string]any)[status].(map[string]any)["content"].(map[string]any)["application/json"].(map[string]any)["schema"].(map[string]any)["$ref"]
}

func assertProjectFieldParameter(t *testing.T, parameters []map[string]any, name, typ string, enum []string) {
	t.Helper()
	for _, parameter := range parameters {
		if parameter["name"] != name {
			continue
		}
		if parameter["in"] != "path" || parameter["required"] != true || parameter["schema"].(map[string]any)["type"] != typ {
			t.Fatalf("parameter %s = %#v", name, parameter)
		}
		if enum != nil && !reflect.DeepEqual(parameter["schema"].(map[string]any)["enum"], enum) {
			t.Fatalf("parameter %s enum = %#v", name, parameter)
		}
		return
	}
	t.Fatalf("missing parameter %s", name)
}
