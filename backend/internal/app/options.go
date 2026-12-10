package app

import (
	"net/http"
	"net/url"
	"strconv"
)

// Option configures an infrastructure dependency without changing route behavior.
type Option func(*App)

// WithAIHTTPClient allows callers to supply a transport for the AI service.
// Configure the client before passing it; do not mutate it while requests run.
func WithAIHTTPClient(client *http.Client) Option {
	return func(app *App) {
		if client != nil {
			app.aiClient = client
		}
	}
}

// WithPublicBaseURL sets the operator-configured website address for links in group messages.
func WithPublicBaseURL(base *url.URL) Option {
	return func(app *App) { app.publicBaseURL = base }
}

func (app *App) groupWorkItemURL(kind string, id int64) string {
	if app.publicBaseURL == nil || id <= 0 || (kind != "task" && kind != "bug") {
		return ""
	}
	link := *app.publicBaseURL
	link.RawQuery = kind + "=" + strconv.FormatInt(id, 10)
	return link.String()
}
