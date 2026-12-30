package main

import (
	"context"
	"encoding/json"
	"math/big"
	"net/http"
	"sync"
	"time"
)

const (
	deepBookTrades = "https://deepbook-indexer.mainnet.mystenlabs.com/trades/SUI_USDC?limit=1"
	binanceTrades  = "https://data-api.binance.vision/api/v3/trades?symbol=SUIUSDC&limit=1"
	freshLimit     = 5 * time.Minute
	historyLimit   = 15 * time.Minute
)

type marketQuote struct {
	Micros string `json:"micros"`
	AsOf   int64  `json:"asOf"`
	Source string `json:"source"`
	Cached bool   `json:"cached"`
}

func (q marketQuote) valid(now time.Time, limit time.Duration) bool {
	age := now.Sub(time.UnixMilli(q.AsOf))
	return q.Micros != "" && q.Micros != "0" && age >= -time.Minute && age < limit
}

func tradeQuote(ctx context.Context, url string) marketQuote {
	ctx, cancel := context.WithTimeout(ctx, 2500*time.Millisecond)
	defer cancel()
	var trades []struct {
		Price     json.Number
		Timestamp int64
		Time      int64
	}
	if marketJSON(ctx, url, nil, &trades) != nil || len(trades) == 0 {
		return marketQuote{}
	}
	trade := trades[0]
	price, err := displayMicros(trade.Price.String())
	if err != nil {
		return marketQuote{}
	}
	q := marketQuote{Micros: price, AsOf: trade.Timestamp, Source: "DeepBook"}
	if url != deepBookTrades {
		q.Source = "Binance"
		q.AsOf = trade.Time
	}
	return q
}

// One shared public quote per API process. Never use this for settlement.
type marketCache struct {
	coin       string
	providers  []string
	mu         sync.Mutex
	refreshing chan struct{}
	last       marketQuote
	checked    time.Time
}

func (c *marketCache) lookup(ctx context.Context) marketQuote {
	c.mu.Lock()
	now := time.Now()
	last := c.last
	if done := c.refreshing; done != nil {
		c.mu.Unlock()
		if last.valid(now, historyLimit) {
			last.Cached = true
			return last
		}
		select {
		case <-ctx.Done():
			return marketQuote{}
		case <-done:
			c.mu.Lock()
			last = c.last
			c.mu.Unlock()
			if last.valid(time.Now(), historyLimit) {
				return last
			}
			return marketQuote{}
		}
	}
	if now.Sub(c.checked) < 20*time.Second && (last.Cached || last.valid(now, freshLimit)) {
		c.mu.Unlock()
		if last.valid(now, historyLimit) {
			return last
		}
		return marketQuote{}
	}
	c.refreshing = make(chan struct{})
	c.mu.Unlock()
	q := c.fetch(ctx, last.AsOf)
	c.mu.Lock()
	defer c.mu.Unlock()
	close(c.refreshing)
	c.refreshing = nil
	if ctx.Err() == nil {
		c.checked = time.Now()
		if q.Micros != "" {
			c.last = q
		} else {
			c.last.Cached = true
		}
	}
	if c.last.valid(time.Now(), historyLimit) {
		return c.last
	}
	return marketQuote{}
}
func (c *marketCache) fetch(ctx context.Context, since int64) marketQuote {
	urls := c.providers
	if len(urls) == 0 {
		urls = []string{deepBookTrades, binanceTrades}
	}
	for _, url := range urls {
		q := tradeQuote(ctx, url)
		if ctx.Err() != nil {
			return marketQuote{}
		}
		if q.valid(time.Now(), freshLimit) && q.AsOf >= since {
			return q
		}
	}
	if c.coin != "" {
		if q := backupPrices.lookup(ctx, c.coin); q.valid(time.Now(), freshLimit) && q.AsOf >= since {
			return q
		}
	}
	return marketQuote{}
}

var suiQuotes = marketCache{coin: "sui"}
var ethQuotes = marketCache{coin: "ethereum", providers: []string{"https://data-api.binance.vision/api/v3/trades?symbol=ETHUSDC&limit=1"}}
var xlmQuotes = marketCache{coin: "stellar", providers: []string{"https://data-api.binance.vision/api/v3/trades?symbol=XLMUSDC&limit=1"}}

func (c *marketCache) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	q := c.lookup(r.Context())
	if q.Micros == "" {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if q.valid(time.Now().Add(40*time.Second), historyLimit) && q.AsOf <= time.Now().UnixMilli() {
		w.Header().Set("Vercel-CDN-Cache-Control", "public, s-maxage=15, stale-while-revalidate=20")
	}
	json.NewEncoder(w).Encode(q)
}

// Fetch all assets together to avoid separate provider calls during outages.
// USD is only the bridge currency. Use the older timestamp of the two legs.
const backupURL = "https://api.coingecko.com/api/v3/simple/price?ids=stellar,ethereum,sui,usd-coin&vs_currencies=usd&include_last_updated_at=true"

type usdQuote struct {
	USD     json.Number `json:"usd"`
	Updated int64       `json:"last_updated_at"`
}
type crossPrices struct {
	mu      sync.Mutex
	checked time.Time
	quotes  map[string]marketQuote
}

var backupPrices crossPrices

func (c *crossPrices) lookup(ctx context.Context, coin string) marketQuote {
	c.mu.Lock()
	defer c.mu.Unlock()
	if time.Since(c.checked) < 45*time.Second {
		q := c.quotes[coin]
		q.Cached = true
		return q
	}
	ctx, cancel := context.WithTimeout(ctx, 2500*time.Millisecond)
	defer cancel()
	var values map[string]usdQuote
	if marketJSON(ctx, backupURL, nil, &values) != nil {
		if ctx.Err() == nil {
			c.checked = time.Now()
		}
		return marketQuote{}
	}
	c.checked = time.Now()
	c.quotes = make(map[string]marketQuote)
	unit := values["usd-coin"]
	valid := func(v usdQuote) bool {
		return decimalValue.MatchString(v.USD.String()) && v.Updated > c.checked.Add(-freshLimit).Unix() && v.Updated <= c.checked.Add(time.Minute).Unix()
	}
	if !valid(unit) {
		return marketQuote{}
	}
	usdc, ok := new(big.Rat).SetString(unit.USD.String())
	if !ok || usdc.Sign() <= 0 {
		return marketQuote{}
	}
	for _, id := range []string{"sui", "stellar", "ethereum"} {
		v := values[id]
		if !valid(v) {
			continue
		}
		price, ok := new(big.Rat).SetString(v.USD.String())
		if !ok || price.Sign() <= 0 {
			continue
		}
		price.Quo(price, usdc).Mul(price, big.NewRat(1000000, 1))
		micros := new(big.Int).Quo(price.Num(), price.Denom())
		if !micros.IsInt64() || micros.Sign() <= 0 {
			continue
		}
		c.quotes[id] = marketQuote{Micros: micros.String(), Source: "CoinGecko", AsOf: min(unit.Updated, v.Updated) * 1000}
	}
	return c.quotes[coin]
}
