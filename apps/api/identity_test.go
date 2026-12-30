package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func newTestKey(t *testing.T) *ecdsa.PrivateKey {
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return k
}
func compressed(k *ecdsa.PrivateKey) []byte { return elliptic.MarshalCompressed(k.Curve, k.X, k.Y) }
func fixtureProof(t *testing.T, k *ecdsa.PrivateKey, nonce, origin string) bankProof {
	u, _ := url.Parse(origin)
	rp := sha256.Sum256([]byte(u.Hostname()))
	p := bankProof{Auth: append(rp[:], 5, 0, 0, 0, 0)}
	p.Client, _ = json.Marshal(map[string]string{"type": "webauthn.get", "challenge": base64.RawURLEncoding.EncodeToString([]byte(nonce)), "origin": origin})
	c := sha256.Sum256(p.Client)
	h := sha256.Sum256(append(p.Auth, c[:]...))
	sig, err := ecdsa.SignASN1(rand.Reader, k, h[:])
	if err != nil {
		t.Fatal(err)
	}
	p.Signature = sig
	return p
}
func TestBankProof(t *testing.T) {
	key := newTestKey(t)
	nonce, origin := bankID(), "https://app.example.com"
	p := fixtureProof(t, key, nonce, origin)
	pub := compressed(key)
	if !validAssertion(origin, nonce, pub, p) || validAssertion(origin, bankID(), pub, p) || validAssertion("https://other.example.com", nonce, pub, p) || validAssertion(origin, nonce, compressed(newTestKey(t)), p) {
		t.Fatal("bank assertion binding")
	}
}
func accessCall(t *testing.T, api http.Handler, origin, action string, a bankAccess, status int) string {
	t.Helper()
	payload, _ := json.Marshal(a)
	req := httptest.NewRequest("POST", "/"+action, bytes.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", origin)
	w := httptest.NewRecorder()
	api.ServeHTTP(w, req)
	if w.Code != status {
		t.Fatalf("%s expected %d got %d", action, status, w.Code)
	}
	var result string
	if status == 200 && json.Unmarshal(w.Body.Bytes(), &result) != nil {
		t.Fatal("invalid response")
	}
	return result
}
func signedAccess(t *testing.T, api http.Handler, origin string, k *ecdsa.PrivateKey) bankAccess {
	a := bankAccess{Public: compressed(k)}

	a.Nonce = accessCall(t, api, origin, "challenge", a, 200)
	a.Proof = fixtureProof(t, k, a.Nonce, origin)

	return a
}
func testAccess(t *testing.T, api http.Handler, origin string) string {
	return accessCall(t, api, origin, "authenticate", signedAccess(t, api, origin, newTestKey(t)), 200)
}
func TestWalletReturnLocal(t *testing.T) {
	dsn := os.Getenv("TREYL_TEST_DB")
	if dsn == "" {
		t.Skip("isolated postgres required")
	}
	ctx := context.Background()
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.MaxConns = 1
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(ctx, strings.ReplaceAll(bankSchema+identitySchema, "CREATE TABLE", "CREATE TEMP TABLE")); err != nil {
		t.Fatal(err)
	}
	calls := 0
	g := fixtureGateway(t, &calls)
	g.db = db
	api := chi.NewRouter()
	api.Post("/{action}", g.bank)
	a, b := newTestKey(t), newTestKey(t)
	login := func(k *ecdsa.PrivateKey) string {
		return accessCall(t, api, g.origin, "authenticate", signedAccess(t, api, g.origin, k), 200)
	}
	ca, _, ok := g.bankCustomer(ctx, login(a))
	if !ok {
		t.Fatal("missing customer")
	}
	if _, err = db.Exec(ctx, "UPDATE bank_wallets SET submitted=true WHERE customer=$1", ca); err != nil {
		t.Fatal(err)
	}
	wrong := signedAccess(t, api, g.origin, a)
	wrong.Proof = fixtureProof(t, b, wrong.Nonce, g.origin)
	accessCall(t, api, g.origin, "authenticate", wrong, 401)
	link := bankAccess{Public: compressed(b), Source: walletAddress(compressed(a))}
	accessCall(t, api, g.origin, "challenge", link, 400)
	again := signedAccess(t, api, g.origin, a)
	token := accessCall(t, api, g.origin, "authenticate", again, 200)
	accessCall(t, api, g.origin, "authenticate", again, 401)
	if c, submitted, ok := g.bankCustomer(ctx, token); !ok || c != ca || !submitted {
		t.Fatal("returning wallet lost verification")
	}
	if c, submitted, ok := g.bankCustomer(ctx, login(b)); !ok || c == ca || submitted {
		t.Fatal("different wallet inherited verification")
	}
}
