package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"time"

	"golang.org/x/crypto/blake2b"
)

const identitySchema = `
CREATE TABLE IF NOT EXISTS bank_wallets (
 wallet text PRIMARY KEY, pub bytea NOT NULL, customer text NOT NULL, submitted boolean NOT NULL DEFAULT false, primary_wallet boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS bank_challenges (
 nonce text PRIMARY KEY, wallet text NOT NULL, source text NOT NULL, expires timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS bank_sessions (
 digest bytea PRIMARY KEY, wallet text NOT NULL, customer text NOT NULL, expires timestamptz NOT NULL
);`

type bankProof struct {
	Client, Auth, Signature []byte
}
type bankAccess struct {
	Public        []byte
	Source, Nonce string
	Proof         bankProof
}

func bankID() string {
	b := make([]byte, 32)
	rand.Read(b)
	return hex.EncodeToString(b)
}
func walletAddress(pub []byte) string {
	// Sui passkey scheme flag followed by the compressed P-256 public key.
	sum := blake2b.Sum256(append([]byte{6}, pub...))
	return "0x" + hex.EncodeToString(sum[:])
}
func validAssertion(origin, nonce string, pub []byte, p bankProof) bool {
	var c struct {
		Type, Origin, Challenge string
		CrossOrigin             bool
	}
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" || json.Unmarshal(p.Client, &c) != nil || c.Type != "webauthn.get" || c.Origin != origin || c.CrossOrigin || c.Challenge != base64.RawURLEncoding.EncodeToString([]byte(nonce)) {
		return false
	}
	rp := sha256.Sum256([]byte(u.Hostname()))
	if len(p.Auth) < 37 || !bytes.Equal(rp[:], p.Auth[:32]) || p.Auth[32]&5 != 5 || p.Auth[32]&24 == 16 {
		return false
	}
	curve := elliptic.P256()
	x, y := elliptic.UnmarshalCompressed(curve, pub)
	if x == nil {
		return false
	}
	client := sha256.Sum256(p.Client)
	digest := sha256.Sum256(append(p.Auth, client[:]...))
	return ecdsa.VerifyASN1(&ecdsa.PublicKey{Curve: curve, X: x, Y: y}, digest[:], p.Signature)
}
func (g gateway) bankAccess(w http.ResponseWriter, r *http.Request, action string, a bankAccess) {
	ctx := r.Context()
	addr := walletAddress(a.Public)
	if len(a.Public) != 33 || a.Source != "" {
		w.WriteHeader(400)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if action == "challenge" {
		nonce := bankID()
		_, err := g.db.Exec(ctx, `WITH old AS (DELETE FROM bank_challenges WHERE expires<=now()), expired AS (DELETE FROM bank_sessions WHERE expires<=now())
 INSERT INTO bank_challenges VALUES($1,$2,$3,now()+interval '3 minutes')`, nonce, addr, a.Source)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		json.NewEncoder(w).Encode(nonce)
		return
	}
	if !ticket.MatchString(a.Nonce) || !validAssertion(g.origin, a.Nonce, a.Public, a.Proof) {
		w.WriteHeader(401)
		return
	}
	tag, err := g.db.Exec(ctx, "DELETE FROM bank_challenges WHERE nonce=$1 AND wallet=$2 AND source=$3 AND expires>now()", a.Nonce, addr, a.Source)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if tag.RowsAffected() != 1 {
		w.WriteHeader(401)
		return
	}
	var customer string
	err = g.db.QueryRow(ctx, `INSERT INTO bank_wallets(wallet,pub,customer) VALUES($1,$2,$3)
 ON CONFLICT(wallet) DO UPDATE SET wallet=excluded.wallet WHERE bank_wallets.primary_wallet RETURNING customer`, addr, a.Public, bankID()).Scan(&customer)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	token := bankID()
	hash := sha256.Sum256([]byte(token))
	_, err = g.db.Exec(ctx, "INSERT INTO bank_sessions VALUES($1,$2,$3,now()+interval '15 minutes')", hash[:], addr, customer)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	json.NewEncoder(w).Encode(token)
}
func (g gateway) bankCustomer(ctx context.Context, token string) (string, bool, bool) {
	if !ticket.MatchString(token) {
		return "", false, false
	}
	digest := sha256.Sum256([]byte(token))
	var customer string
	var submitted bool
	err := g.db.QueryRow(ctx, `SELECT w.customer,w.submitted FROM bank_sessions s JOIN bank_wallets w ON s.wallet=w.wallet AND s.customer=w.customer WHERE w.primary_wallet AND s.digest=$1 AND s.expires>$2`, digest[:], time.Now()).Scan(&customer, &submitted)
	return customer, submitted, err == nil
}
