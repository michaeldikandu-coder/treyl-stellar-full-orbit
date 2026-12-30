package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func signature(body string, now int64) string {
	mac := hmac.New(sha256.New, []byte("fixture"))
	fmt.Fprintf(mac, "%d.%s", now, body)
	return fmt.Sprintf("t=%d,v1=%x", now, mac.Sum(nil))
}
func TestSignature(t *testing.T) {
	h := signature("{}", 1000)
	if !signed([]byte("{}"), h, "fixture", 1000) || signed([]byte("{ }"), h, "fixture", 1000) || signed([]byte("{}"), h, "fixture", 1301) || signed([]byte("{}"), h, "fixture", 699) || signed([]byte("{}"), h, "", 1000) {
		t.Fatal("signature invalid")
	}
}
func TestNotification(t *testing.T) {
	var n notification
	json.Unmarshal([]byte(`{"event":"payment.confirmed","data":{"status":"paid","to":"dest","feePaidBy":"payer","fee":"0.05","tx":"fixture","asset":"USDC","receivedAmount":"10.0000000","requestedAmount":"10"}}`), &n)
	if !n.matches("dest", 1000) || n.matches("dest", 100) || n.matches("other", 1000) {
		t.Fatal("incorrect payment verification")
	}
	n.Data.FeePaidBy = "merchant"
	if n.matches("dest", 1000) {
		t.Fatal("wrong fee")
	}
}

type fakeTransport func(*http.Request) (*http.Response, error)

func (f fakeTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func fixtureGateway(t *testing.T, calls *int) gateway {
	return gateway{origin: "http://127.0.0.1:3200", key: "test", secret: "fixture", client: &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		var body map[string]any
		json.NewDecoder(r.Body).Decode(&body)
		if body["feePaidBy"] != "payer" || body["asset"] != "USDC" || r.Header.Get("x-klyro-key") != "test" || r.Header.Get("Idempotency-Key") != body["idempotencyKey"] {
			t.Fatal("bad checkout")
		}
		*calls++
		body["id"] = fmt.Sprint(*calls)
		body["requestedAmount"] = body["amount"]
		body["url"] = "https://klyro.usestakesync.xyz/example"
		raw, _ := json.Marshal(body)
		return &http.Response{StatusCode: 201, Body: io.NopCloser(strings.NewReader(string(raw)))}, nil
	})}}
}
func TestCents(t *testing.T) {
	calls := 0
	g := fixtureGateway(t, &calls)
	o := order{strings.Repeat("a", 64), "G" + strings.Repeat("A", 55), 1000, 3}
	if !o.valid() || o.part(0) != 334 || o.part(1) != 333 || o.part(2) != 333 {
		t.Fatal("rounding")
	}
	if _, _, err := g.request(context.Background(), o, 0); err != nil {
		t.Fatal(err)
	}
}
func TestLocalDeliveries(t *testing.T) {
	dsn := os.Getenv("TREYL_TEST_DB")
	if dsn == "" {
		t.Skip("optional isolated Postgres test")
	}
	ctx := context.Background()
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	config.MaxConns = 1
	db, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(ctx, strings.ReplaceAll(schema, "CREATE TABLE", "CREATE TEMP TABLE")); err != nil {
		t.Fatal(err)
	}
	calls := 0
	g := fixtureGateway(t, &calls)
	g.db = db
	o := order{strings.Repeat("a", 64), "G" + strings.Repeat("A", 55), 1000, 3}
	body, _ := json.Marshal(o)
	for range 2 {
		r := httptest.NewRequest("POST", "/", strings.NewReader(string(body)))
		r.Header.Set("Origin", g.origin)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		g.create(w, r)
		if w.Code != 201 {
			t.Fatal(w.Code)
		}
	}
	if calls != 3 {
		t.Fatal("duplicate checkout")
	}
	for range 2 {
		raw := fmt.Sprintf(`{"event":"payment.confirmed","data":{"status":"paid","requestId":"1","to":"%s","feePaidBy":"payer","fee":"0.0167","tx":"fixture","asset":"USDC","receivedAmount":"3.34","requestedAmount":"3.34"}}`, o.To)
		r := httptest.NewRequest("POST", "/", strings.NewReader(raw))
		r.Header.Set("X-Klyro-Delivery", "delivery")
		r.Header.Set("X-Klyro-Event", "payment.confirmed")
		r.Header.Set("X-Klyro-Signature", signature(raw, time.Now().Unix()))
		w := httptest.NewRecorder()
		g.webhook(w, r)
		if w.Code != 204 {
			t.Fatal(w.Code)
		}
	}
	api := chi.NewRouter()
	api.Get("/{id}", g.read)
	rec := httptest.NewRecorder()
	api.ServeHTTP(rec, httptest.NewRequest("GET", "/"+o.ID, nil))
	var bill struct {
		To     string
		Shares []share
	}
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &bill) != nil || bill.To != o.To || len(bill.Shares) != 3 || bill.Shares[0].Status != "paid" || bill.Shares[0].Opened == nil {
		t.Fatal("missing request activity")
	}
	var count int
	if db.QueryRow(ctx, "select count(*) from klyro_shares where status='paid'").Scan(&count) != nil || count != 1 {
		t.Fatal(count)
	}
}
