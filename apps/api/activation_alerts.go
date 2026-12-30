package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"net/http"
	"net/mail"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const manualOrders = `recipient=$1 AND funder=$2 AND NOT EXISTS
 (SELECT 1 FROM activation_automation WHERE order_id=stellar_activations.id)`

func mailSettings() (string, string, string) {
	to, from, key := os.Getenv("TREYL_ACTIVATION_NOTIFY_TO"), os.Getenv("TREYL_ACTIVATION_NOTIFY_FROM"), os.Getenv("RESEND_API_KEY")
	if _, err := mail.ParseAddress(to); err != nil {
		return "", "", ""
	}
	if _, err := mail.ParseAddress(from); err != nil {
		return "", "", ""
	}
	return to, from, key
}

// Only claim verified manual orders. A short lease covers concurrent requests.
// Resend deduplicates an ambiguous response within the 23-hour retry window.
func (a treasury) sendAlert(ctx context.Context, id string) {
	to, from, key := mailSettings()
	if a.client == nil || key == "" || a.Automatic || !ticket.MatchString(id) {
		return
	}
	var claimed string
	err := a.db.QueryRow(ctx, `INSERT INTO activation_alerts(order_id)
 SELECT id FROM stellar_activations WHERE `+manualOrders+` AND id=$3 AND state='paid'
 ON CONFLICT(order_id) DO UPDATE SET attempted=now()
 WHERE activation_alerts.sent IS NULL AND activation_alerts.attempted < now()-interval '2 minutes'
 AND activation_alerts.created>now()-interval '23 hours'
 RETURNING order_id`, a.Sui, a.Stellar, id).Scan(&claimed)
	if err != nil {
		return
	}
	content := fmt.Sprintf("A verified Stellar activation is waiting. Open Treyl with your treasury passkey and select the bell to review the 1.51 XLM payout.\n\nRequest %s", id[:12])
	data, _ := json.Marshal(map[string]any{"from": from, "to": []string{to}, "subject": "Treyl · Stellar activation ready for review", "text": content})
	req, err := http.NewRequestWithContext(ctx, "POST", "https://api.resend.com/emails", bytes.NewReader(data))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Idempotency-Key", "treyl-activation-"+id)
	res, err := a.client.Do(req)
	if err != nil {
		return
	}
	defer res.Body.Close()
	var result struct{ ID string }
	if res.StatusCode/100 == 2 && json.NewDecoder(res.Body).Decode(&result) == nil && result.ID != "" {
		_, _ = a.db.Exec(ctx, "UPDATE activation_alerts SET sent=now() WHERE order_id=$1", id)
	}
}

// Poll a bounded set even if the paying user closes the browser. The count
// credential can never fetch a wallet address or sign a transaction.
func (a treasury) scanAlerts(ctx context.Context) (int, error) {
	if a.Automatic {
		return 0, errRead
	}
	for _, state := range []string{"checking", "paid"} {
		// Atomically claim a small batch. checked_at is a short lease, so
		// a crash cannot strand the batch and overlapping scans skip busy rows.
		rows, err := a.db.Query(ctx, `UPDATE stellar_activations SET checked_at=clock_timestamp()
 WHERE id IN (SELECT id FROM stellar_activations WHERE `+manualOrders+` AND state=$3
 AND (checked_at IS NULL OR checked_at<now()-interval '20 seconds')
 ORDER BY checked_at NULLS FIRST,created LIMIT 3 FOR UPDATE SKIP LOCKED)
 RETURNING `+activationCols, a.Sui, a.Stellar, state)
		if err != nil {
			return 0, err
		}
		batch, err := pgx.CollectRows(rows, pgx.RowToStructByPos[activationRow])
		if err != nil {
			return 0, err
		}
		for _, o := range batch {
			if ctx.Err() != nil {
				return 0, ctx.Err()
			}
			if o.State == "checking" {
				a.checkPayment(ctx, &o)
			}
			if o.State == "paid" && !a.settled(ctx, o) {
				a.sendAlert(ctx, o.ID)
			}
		}
	}
	var count int
	err := a.db.QueryRow(ctx, "SELECT count(*) FROM stellar_activations WHERE "+manualOrders+" AND state='paid'", a.Sui, a.Stellar).Scan(&count)
	return count, err
}

func (a treasury) scheduledAlerts(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	secret := strings.TrimSpace(os.Getenv("CRON_SECRET"))
	if len(secret) < 32 || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+secret)) != 1 {
		w.WriteHeader(401)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	if _, err := a.scanAlerts(ctx); err != nil {
		w.WriteHeader(503)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a treasury) pollAlerts() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for range ticker.C {
		ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
		_, _ = a.scanAlerts(ctx)
		cancel()
	}
}
