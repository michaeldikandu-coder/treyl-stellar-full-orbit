package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestQuoteFallbackAndExpiry(t *testing.T) {
	old := marketClient
	defer func() { marketClient = old }()
	now := time.Now()
	primary := now.Add(-6 * time.Minute).UnixMilli()
	backup := now.Add(-time.Minute).UnixMilli()
	calls := 0
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		var body string
		switch r.URL.String() {
		case deepBookTrades:
			body = fmt.Sprintf(`[{"price":0.57,"timestamp":%d}]`, primary)
		case binanceTrades:
			body = fmt.Sprintf(`[{"price":"0.57150000","time":%d}]`, backup)
		default:
			t.Fatal(r.URL)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	var c marketCache
	lookup := func() marketQuote { return c.lookup(context.Background()) }
	got := lookup()
	if calls != 2 || got.Source != "Binance" || got.Micros != "571500" || got.AsOf != backup || got.Cached {
		t.Fatal(got)
	}
	if lookup() != got || calls != 2 {
		t.Fatal("duplicate provider calls")
	}
	backup = now.Add(2 * time.Minute).UnixMilli()
	c.checked = time.Time{}
	got.Cached = true
	if q := lookup(); q != got {
		t.Fatal("cache changed trade timestamp", q)
	}
	c.last.AsOf = now.Add(-16 * time.Minute).UnixMilli()
	if lookup().Micros != "" {
		t.Fatal("expired quote")
	}
	primary = now.UnixMilli()
	c.checked = time.Time{}
	if q := lookup(); q.Source != "DeepBook" || q.Cached || q.Micros != "570000" || calls != 5 {
		t.Fatal(q, calls)
	}
}

func TestQuoteOutage(t *testing.T) {
	old := marketClient
	defer func() { marketClient = old }()
	calls := 0
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		return nil, context.DeadlineExceeded
	})}
	var c marketCache
	for i := 0; i < 2; i++ {
		if c.lookup(context.Background()).Micros != "" {
			t.Fatal("unexpected price")
		}
	}
	if calls != 2 {
		t.Fatal(calls)
	}
}

func TestNativeDisplayQuotes(t *testing.T) {
	old := marketClient
	defer func() { marketClient = old }()
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		prices := map[string]string{"ETHUSDC": "86.286", "XLMUSDC": "0.125"}
		body := fmt.Sprintf(`[{"price":"%s","time":%d}]`, prices[r.URL.Query().Get("symbol")], time.Now().UnixMilli())
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	for cache, expected := range map[*marketCache]string{&ethQuotes: "86286000", &xlmQuotes: "125000"} {
		isolated := marketCache{providers: cache.providers}
		got := isolated.lookup(context.Background())
		if got.Micros != expected || got.Source != "Binance" {
			t.Fatal(got)
		}
	}
}

func TestIndependentPriceBackup(t *testing.T) {
	backupPrices.checked = time.Time{}
	backupPrices.quotes = nil
	old := marketClient
	defer func() { marketClient = old }()
	now := time.Now().Unix()
	calls := 0
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != backupURL {
			return nil, context.DeadlineExceeded
		}
		calls++
		body := fmt.Sprintf(`{"stellar":{"usd":0.115219,"last_updated_at":%d},"ethereum":{"usd":1680,"last_updated_at":%d},"sui":{"usd":1,"last_updated_at":%d},"usd-coin":{"usd":0.999768,"last_updated_at":%d}}`, now, now-600, now+300, now-15)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	cache := marketCache{coin: "stellar", providers: xlmQuotes.providers}
	q := cache.lookup(context.Background())
	if q.Source != "CoinGecko" || q.Micros != "115245" || q.AsOf != (now-15)*1000 {
		t.Fatal(q)
	}
	for _, id := range []string{"ethereum", "sui"} {
		if backupPrices.lookup(context.Background(), id).Micros != "" {
			t.Fatal("accepted stale or future price")
		}
	}
	if calls != 1 {
		t.Fatal("did not share backup request")
	}
}
