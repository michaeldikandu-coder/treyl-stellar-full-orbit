package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
)

func sampleResponse(body string) *http.Response {
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}
}
func TestReadFailover(t *testing.T) {
	old := marketClient
	defer func() { marketClient = old }()
	t.Setenv("TREYL_BASE_RPC", "https://primary.example")
	t.Setenv("TREYL_SUI_GRAPHQL", "https://graph.example")
	calls := 0
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		switch r.URL.Host {
		case "primary.example":
			return sampleResponse(`{"id":1,"result":"0x1"}`), nil
		case "graph.example":
			return sampleResponse(`{"data":{"chainIdentifier":"wrong"}}`), nil
		case "graphql.mainnet.sui.io":
			return sampleResponse(fmt.Sprintf(`{"data":{"chainIdentifier":"%s"}}`, chain)), nil
		case "mainnet.base.org":
			body, _ := io.ReadAll(r.Body)
			result := "0x2105"
			if strings.Contains(string(body), "eth_call") {
				result = "0x" + strings.Repeat("0", 63) + "1"
			}
			if strings.Contains(string(body), "eth_getBalance") {
				result = "0x3"
			}
			return sampleResponse(fmt.Sprintf(`{"id":1,"result":"%s"}`, result)), nil
		}
		t.Fatal("unknown provider")
		return nil, errRead
	})}
	h := nativeHolding{Address: "0x" + strings.Repeat("1", 40)}
	if h.readBase(context.Background()) != nil || h.Native != "3" || *h.Micros != "1" || calls != 4 {
		t.Fatal("base failover")
	}
	if graphRead(context.Background(), map[string]string{"query": "test"}, &struct{}{}) != nil || calls != 6 {
		t.Fatal("graph failover")
	}
}
func TestPriceReadersDuringRefresh(t *testing.T) {
	old := marketClient
	defer func() { marketClient = old }()
	start, release, finished := make(chan struct{}), make(chan struct{}), make(chan struct{})
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		close(start)
		<-release
		return sampleResponse(fmt.Sprintf(`[{"price":"1","timestamp":%d}]`, time.Now().UnixMilli())), nil
	})}
	c := marketCache{last: marketQuote{Micros: "1", AsOf: time.Now().Add(-time.Minute).UnixMilli()}}
	go func() { defer close(finished); c.lookup(context.Background()) }()
	<-start
	result := make(chan marketQuote, 1)
	go func() { result <- c.lookup(context.Background()) }()
	select {
	case q := <-result:
		if !q.Cached || q.Micros != "1" {
			t.Error("stale quote missing")
		}
	case <-time.After(time.Second):
		t.Error("reader blocked")
	}
	close(release)
	<-finished
	w := httptest.NewRecorder()
	c.serve(w, httptest.NewRequest("GET", "/", nil))
	if w.Header().Get("Vercel-CDN-Cache-Control") == "" {
		t.Fatal("missing shared cache policy")
	}
}
func TestHistoryDiscovery(t *testing.T) {
	old := marketClient
	defer func() { marketClient = old }()
	owner := "0x" + strings.Repeat("1", 40)
	t.Setenv("TREYL_BASE_INDEXER", "https://index.example")
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/api/v2/addresses/"+owner+"/transactions" || r.URL.Query().Get("filter") != "from" {
			t.Fatal("incorrect lookup")
		}
		return sampleResponse(fmt.Sprintf(`{"items":[{"hash":"invalid"},{"hash":"0x%s","from":{"hash":"%s"},"to":{"hash":"0x%s"},"raw_input":"0x","value":"1"}]}`, strings.Repeat("1", 64), owner, strings.Repeat("2", 40))), nil
	})}
	w := httptest.NewRecorder()
	api := chi.NewRouter()
	api.Get("/{address}", historyStore{}.list)
	api.ServeHTTP(w, httptest.NewRequest("GET", "/"+owner, nil))
	if w.Code != 200 || strings.Contains(w.Body.String(), "invalid") || !strings.Contains(w.Body.String(), owner) {
		t.Fatal("incorrect candidates")
	}
}
