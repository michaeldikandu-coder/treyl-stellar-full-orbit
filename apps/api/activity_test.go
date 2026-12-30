package main

import (
	"encoding/json"
	"github.com/go-chi/chi/v5"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestActivityCursor(t *testing.T) {
	router := chi.NewRouter()
	router.Get("/{address}", activity(nil))
	original := http.DefaultTransport
	defer func() { http.DefaultTransport = original }()
	calls := 0
	http.DefaultTransport = fakeTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		var payload struct{ Variables map[string]string }
		if json.NewDecoder(req.Body).Decode(&payload) != nil || payload.Variables["before"] != "item+/=" {
			t.Fatal("cursor lost")
		}
		body := `{"data":{"chainIdentifier":"` + chain + `","transactions":{"pageInfo":{"hasPreviousPage":true,"startCursor":"next_1"},"nodes":[{"effects":{"timestamp":"2026-11-02T00:00:00Z"}}]}}}`
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	for _, tc := range []struct {
		before string
		code   int
	}{{"item%2B%2F%3D", 200}, {"bad%20cursor", 400}, {strings.Repeat("x", 2050), 400}} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("GET", "/0x"+strings.Repeat("a", 64)+"?before="+tc.before, nil))
		if w.Code != tc.code {
			t.Fatal(w.Code)
		}
		if w.Code == 200 && (w.Header().Get("X-Activity-Before") != "next_1" || w.Header().Get("X-Activity-Oldest") != "2026-11-02T00:00:00Z" || strings.TrimSpace(w.Body.String()) != "[]") {
			t.Fatal("empty page lost cursor")
		}
	}
	if calls != 1 {
		t.Fatal(calls)
	}
}
