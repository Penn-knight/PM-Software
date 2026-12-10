package store

import (
	"reflect"
	"testing"
)

func TestTaskCenterStatusChoicesAreValidAndSelectable(t *testing.T) {
	statuses := []string{
		"new",
		"in_progress",
		"fixed",
		"verified",
		"done",
		"reopened",
		"rejected",
		"deferred",
	}
	if !reflect.DeepEqual(taskCenterStatuses, statuses) {
		t.Fatalf("task center statuses = %v, want %v", taskCenterStatuses, statuses)
	}

	for _, from := range statuses {
		if !isTaskCenterStatus(from) {
			t.Errorf("task center status %q must be selectable", from)
		}
		for _, to := range statuses {
			if err := validateTaskTransition(from, to); err != nil {
				t.Errorf("task center must save a direct status choice from %q to %q: %v", from, to, err)
			}
		}
	}

	for _, retired := range []string{"todo", "review", "closed"} {
		if isTaskCenterStatus(retired) {
			t.Errorf("retired task status %q must not be selectable", retired)
		}
		if err := validateTaskTransition("new", retired); err == nil {
			t.Errorf("task center must reject retired status %q as a transition target", retired)
		}
	}
}
