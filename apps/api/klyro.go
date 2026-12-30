package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const schema = `
CREATE TABLE IF NOT EXISTS klyro_shares (
 bill text NOT NULL, seq int NOT NULL, recipient text NOT NULL, cents bigint NOT NULL,
 total bigint NOT NULL, people int NOT NULL, request_id text UNIQUE, checkout text, expires timestamptz,
 status text NOT NULL DEFAULT 'creating', tx text, fee text, PRIMARY KEY(bill,seq)
);
CREATE TABLE IF NOT EXISTS klyro_deliveries (delivery text PRIMARY KEY, received timestamptz DEFAULT now());`

type gateway struct {
	db                  *pgxpool.Pool
	key, secret, origin string
	client              *http.Client
}
type share struct {
	Amount, Status, URL, Tx, Fee string
	Opened                       *time.Time
}
type order struct {
	ID, To string
	Cents  int64
	People int
}

var stellar = regexp.MustCompile("^G[A-Z2-7]{55}$")
var ticket = regexp.MustCompile("^[0-9a-f]{64}$")
var sigPattern = regexp.MustCompile("^t=([0-9]{1,11}),v1=([0-9a-fA-F]{64})$")
var decimal = regexp.MustCompile("^[0-9]{1,12}([.][0-9]{1,7})?$")

func money(n int64) string { return fmt.Sprintf("%d.%02d", n/100, n%100) }
func exact(s string, n int64) bool {
	if !decimal.MatchString(s) {
		return false
	}
	whole, fraction, _ := strings.Cut(s, ".")
	fraction += "0000000"
	return whole == strconv.FormatInt(n/100, 10) && fraction[:7] == fmt.Sprintf("%02d00000", n%100)
}
func (o order) valid() bool {
	return stellar.MatchString(o.To) && ticket.MatchString(o.ID) && o.People >= 1 && o.People <= 10 && o.Cents >= int64(o.People) && o.Cents <= 999999999
}
func (o order) part(i int) int64 {
	p := int64(o.People)
	n := o.Cents / p
	if int64(i) < o.Cents%p {
		n++
	}
	return n
}
func mountKlyro(api chi.Router, db *pgxpool.Pool) error {
	origin := os.Getenv("TREYL_LOCAL_ORIGIN")
	if hosted := os.Getenv("TREYL_BANK_ORIGIN"); hosted != "" {
		if !validBankOrigin(hosted) {
			return fmt.Errorf("invalid TREYL_BANK_ORIGIN")
		}
		origin = hosted
	}
	g := gateway{db: db, key: os.Getenv("KLYRO_API_KEY"), secret: os.Getenv("KLYRO_WEBHOOK_SECRET"), origin: origin, client: &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	if err := mountActivation(api, g); err != nil {
		return err
	}
	api.Get("/api/v1/klyro/status", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"enabled": g.enabled(), "origin": g.origin})
	})
	api.Get("/api/v1/swap/options", g.swapPreview)
	api.Post("/api/v1/swap/quote", g.swapPreview)
	api.Post("/api/v1/swap/sui/{step}", g.suiSwap)
	api.Post("/api/v1/swap/bank-preview", g.bankPreview)
	api.Post("/api/v1/bank/{action:challenge|authenticate|init|banks|customer|verify|holder|orders|payouts|payout-networks|payout-quote|cancel-payout|convert|fund-payout|activity|status}", g.bank)
	api.Post("/api/v1/webhooks/klyro", g.webhook)
	api.Post("/api/v1/klyro/bills", g.create)
	api.Get("/api/v1/klyro/bills/{id}", g.read)
	return nil
}
func validBankOrigin(origin string) bool {
	u, err := url.Parse(origin)
	return err == nil && u.Scheme == "https" && u.Hostname() != "" && strings.Contains(u.Hostname(), ".") && u.User == nil && origin == "https://"+u.Host && !strings.Contains(u.Host, "*")
}

func (g gateway) bankEnabled() bool {
	return g.enabled() || (g.key != "" && g.secret != "" && g.db != nil && validBankOrigin(g.origin))
}

func (g gateway) enabled() bool {
	return g.key != "" && g.secret != "" && g.db != nil && (g.origin == "http://127.0.0.1:3200" || g.origin == "http://localhost:3200")
}
func (g gateway) create(w http.ResponseWriter, r *http.Request) {
	if !g.enabled() {
		http.Error(w, "Live checkout is disabled", 503)
		return
	}
	if r.Header.Get("Origin") != g.origin || r.Header.Get("Content-Type") != "application/json" {
		w.WriteHeader(403)
		return
	}
	var o order
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&o) != nil || !o.valid() {
		w.WriteHeader(400)
		return
	}
	ctx := r.Context()
	_, err := g.db.Exec(ctx, `insert into klyro_shares(bill,seq,recipient,cents,total,people)
 select $1,i,$2,($3::bigint/$4::int)+case when i<$3::bigint%$4::int then 1 else 0 end,$3,$4
 from generate_series(0,$4::int-1) i on conflict do nothing`, o.ID, o.To, o.Cents, o.People)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	for i := 0; i < o.People; i++ {
		var done bool
		err = g.db.QueryRow(ctx, "select request_id is not null from klyro_shares where bill=$1 and seq=$2 and recipient=$3 and total=$4 and people=$5", o.ID, i, o.To, o.Cents, o.People).Scan(&done)
		if err != nil {
			w.WriteHeader(409)
			return
		}
		if done {
			continue
		}
		id, link, err := g.request(ctx, o, i)
		if err != nil {
			w.WriteHeader(502)
			return
		}
		_, err = g.db.Exec(ctx, "update klyro_shares set request_id=$3,checkout=$4,status='open',expires=now()+interval '24 hours' where bill=$1 and seq=$2 and request_id is null", o.ID, i, id, link)
		if err != nil {
			w.WriteHeader(503)
			return
		}
	}
	w.WriteHeader(201)
}
func (g gateway) request(ctx context.Context, o order, i int) (string, string, error) {
	k := sha256.Sum256([]byte(fmt.Sprintf("%s:%d", o.ID, i)))
	key := hex.EncodeToString(k[:])
	payload, _ := json.Marshal(map[string]any{"to": o.To, "amount": money(o.part(i)), "asset": "USDC", "feePaidBy": "payer", "idempotencyKey": key, "expiresInSecs": 86400})
	req, _ := http.NewRequestWithContext(ctx, "POST", "https://api.klyro.usestakesync.xyz/v1/connect/payment-requests", bytes.NewReader(payload))
	req.Header.Set("x-klyro-key", g.key)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", key)
	res, err := g.client.Do(req)
	if err != nil {
		return "", "", err
	}
	defer res.Body.Close()
	var a struct{ ID, URL, To, Asset, FeePaidBy, RequestedAmount string }
	if res.StatusCode/100 != 2 || json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(&a) != nil || a.ID == "" || a.To != o.To || a.Asset != "USDC" || a.FeePaidBy != "payer" || !exact(a.RequestedAmount, o.part(i)) {
		return "", "", fmt.Errorf("unexpected request")
	}
	u, err := url.Parse(a.URL)
	if err != nil || u.Scheme != "https" || u.Host != "klyro.usestakesync.xyz" || u.User != nil {
		return "", "", fmt.Errorf("invalid checkout")
	}
	return a.ID, a.URL, nil
}
func (g gateway) read(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if g.db == nil || g.secret == "" || !ticket.MatchString(id) {
		w.WriteHeader(404)
		return
	}
	rows, err := g.db.Query(r.Context(), "select recipient,cents,case when status='open' and expires<now() then 'expired' else status end,coalesce(checkout,''),coalesce(tx,''),coalesce(fee,''),expires-interval '24 hours' from klyro_shares where bill=$1 order by seq", id)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer rows.Close()
	var list []share
	var to string
	for rows.Next() {
		var s share
		var n int64
		if rows.Scan(&to, &n, &s.Status, &s.URL, &s.Tx, &s.Fee, &s.Opened) != nil {
			w.WriteHeader(503)
			return
		}
		s.Amount = money(n)
		list = append(list, s)
	}
	if rows.Err() != nil {
		w.WriteHeader(503)
		return
	}
	if len(list) == 0 {
		w.WriteHeader(404)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"To": to, "Shares": list})
}
func signed(raw []byte, header, secret string, now int64) bool {
	m := sigPattern.FindStringSubmatch(header)
	if secret == "" || m == nil {
		return false
	}
	t, _ := strconv.ParseInt(m[1], 10, 64)
	if t < now-300 || t > now+300 {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(m[1] + "."))
	mac.Write(raw)
	got, _ := hex.DecodeString(m[2])
	return hmac.Equal(mac.Sum(nil), got)
}

type notification struct {
	Event string
	Data  struct {
		Settle                                                                                                             struct{ AsRequested *bool }
		PaidNgn                                                                                                            json.Number
		ID, CustomerRef, RequestID, To, Asset, Status, Tx, RequestedAmount, ReceivedAmount, FeePaidBy, Fee, RefundedAmount string
	}
}

func (n notification) matches(to string, cents int64) bool {
	d := n.Data
	return d.To == to && d.Asset == "USDC" && d.Tx != "" && d.FeePaidBy == "payer" && exact(d.RequestedAmount, cents) && exact(d.ReceivedAmount, cents) && decimal.MatchString(d.Fee) && ((n.Event == "payment.confirmed" && d.Status == "paid") || (n.Event == "payment.refunded" && decimal.MatchString(d.RefundedAmount) && !exact(d.RefundedAmount, 0)))
}
func (g gateway) webhook(w http.ResponseWriter, r *http.Request) {
	if g.secret == "" {
		w.WriteHeader(503)
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 128<<10))
	if err != nil || !signed(raw, r.Header.Get("X-Klyro-Signature"), g.secret, time.Now().Unix()) {
		w.WriteHeader(401)
		return
	}
	var n notification
	delivery := r.Header.Get("X-Klyro-Delivery")
	if json.Unmarshal(raw, &n) != nil || delivery == "" || len(delivery) > 256 || n.Event != r.Header.Get("X-Klyro-Event") {
		w.WriteHeader(400)
		return
	}
	if strings.HasPrefix(n.Event, "naira.") && g.db != nil {
		g.bankEvent(w, r, n, delivery)
		return
	}
	if n.Event != "payment.confirmed" && n.Event != "payment.refunded" {
		w.WriteHeader(204)
		return
	}
	if g.db == nil {
		w.WriteHeader(503)
		return
	}
	ctx := r.Context()
	tx, err := g.db.Begin(ctx)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, "insert into klyro_deliveries(delivery) values($1) on conflict do nothing", delivery)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if tag.RowsAffected() == 0 {
		w.WriteHeader(204)
		return
	}
	var recipient string
	var cents int64
	err = tx.QueryRow(ctx, "select recipient,cents from klyro_shares where request_id=$1 for update", n.Data.RequestID).Scan(&recipient, &cents)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if !n.matches(recipient, cents) {
		w.WriteHeader(422)
		return
	}
	status := "paid"
	if n.Event == "payment.refunded" {
		status = "refund recorded"
	}
	_, err = tx.Exec(ctx, `update klyro_shares set status=$2,tx=$3,fee=$4 where request_id=$1 and (tx is null or tx=$3) and status!='refund recorded'`, n.Data.RequestID, status, n.Data.Tx, n.Data.Fee)
	if err != nil || tx.Commit(ctx) != nil {
		w.WriteHeader(503)
		return
	}
	w.WriteHeader(204)
}
