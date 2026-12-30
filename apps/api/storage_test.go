package main

import (
	"context"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestReadiness(t *testing.T) {
	check := func(db *pgxpool.Pool, want int) {
		w := httptest.NewRecorder()
		readiness(db)(w, httptest.NewRequest("GET", "/", nil))
		if w.Code != want {
			t.Fatalf("got %d want %d", w.Code, want)
		}
	}
	check(nil, 503)
	dsn := os.Getenv("TREYL_TEST_DB")
	if dsn == "" {
		return
	}
	ctx := context.Background()
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal("test config")
	}
	cfg.MaxConns = 1
	cfg.ConnConfig.RuntimeParams["search_path"] = "pg_temp"
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal("test db")
	}
	defer db.Close()
	check(db, 503)
	for i := 0; i < 2; i++ {
		if err = migrate(ctx, db); err != nil {
			t.Fatal(err)
		}
	}
	check(db, 200)
	old := marketClient
	defer func() { marketClient = old }()
	t.Setenv("TREYL_BASE_RPC", "")
	hash := "0x" + strings.Repeat("1", 64)
	owner := "0x" + strings.Repeat("2", 40)
	target := "0x" + strings.Repeat("3", 40)
	calls := 0
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			return sampleResponse(`{"id":1,"result":"0x2105"}`), nil
		}
		return sampleResponse(fmt.Sprintf(`{"id":1,"result":{"hash":"%s","from":"%s","to":"%s","chainId":"0x2105","type":"0x2","value":"0x10","input":"0x","blockNumber":"0x11"}}`, hash, owner, target)), nil
	})}
	store := historyStore{db}
	for i := 0; i < 2; i++ {
		w := httptest.NewRecorder()
		request := httptest.NewRequest("POST", "/", strings.NewReader(fmt.Sprintf(`{"hash":"%s","value":"999","success":true}`, hash)))
		request.Header.Set("Content-Type", "application/json")
		store.remember(w, request)
		if w.Code != 204 {
			t.Fatal(w.Code)
		}
	}
	hints, err := store.cached(ctx, owner)
	if err != nil || calls != 2 || len(hints) != 1 || hints[0].Value != "16" || hints[0].To.Hash != target {
		t.Fatal("incorrect cached hint")
	}
	other, err := store.cached(ctx, target)
	if err != nil || len(other) != 0 {
		t.Fatal("incorrect history owner")
	}
}
