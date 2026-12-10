package app_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

// These tests exercise external HTTP contracts without listening on a port.
type inProcessHTTPServer struct {
	URL     string
	handler http.Handler
}

func (s *inProcessHTTPServer) Client() *http.Client {
	return &http.Client{Transport: handlerTransport{handler: s.handler}}
}

type handlerTransport struct{ handler http.Handler }

func (transport handlerTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Host != "dependency.test" {
		return nil, fmt.Errorf("unexpected external request to %s", r.URL.Host)
	}
	if r.Body != nil {
		defer r.Body.Close()
	}
	recorder := httptest.NewRecorder()
	transport.handler.ServeHTTP(recorder, r)
	response := recorder.Result()
	response.Request = r
	return response, nil
}

func newInProcessHTTPServer(t *testing.T, handler http.Handler) *inProcessHTTPServer {
	t.Helper()
	return &inProcessHTTPServer{URL: "http://dependency.test", handler: handler}
}
