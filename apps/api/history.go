package main

import (
	"context"
	"encoding/json"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type indexedAddress struct {
	Hash string `json:"hash"`
}
type baseHint struct {
	Hash  string         `json:"hash"`
	From  indexedAddress `json:"from"`
	To    indexedAddress `json:"to"`
	Value string         `json:"value"`
	Input string         `json:"raw_input"`
}

func (h baseHint) direct() bool {
	if !evmOwner.MatchString(h.From.Hash) || !evmOwner.MatchString(h.To.Hash) || !uintWord.MatchString(h.Hash) {
		return false
	}
	if h.Input == "0x" {
		return h.Value != "0"
	}
	return h.Value == "0" && len(h.Input) == 138 && strings.HasPrefix(h.Input, "0xa9059cbb") && strings.EqualFold(h.To.Hash, networks["Base"].token)
}

// Resolve all fields independently. Neither a submitted hash nor this index
// establishes payment success. The browser checks the canonical receipt.
func lookupHint(ctx context.Context, hash string) (baseHint, int64, error) {
	n := networks["Base"]
	for _, endpoint := range readEndpoints("TREYL_BASE_RPC", n.endpoint) {
		n.endpoint = endpoint
		limit, cancel := context.WithTimeout(ctx, 4*time.Second)
		id, err := n.rpc(limit, "eth_chainId", []any{})
		if err != nil || id != n.chainID {
			cancel()
			continue
		}
		var reply struct {
			ID     int
			Error  json.RawMessage
			Result struct{ Hash, From, To, Value, Input, BlockNumber, ChainID, Type string }
		}
		err = marketJSON(limit, endpoint, map[string]any{"jsonrpc": "2.0", "id": 1, "method": "eth_getTransactionByHash", "params": []string{hash}}, &reply)
		cancel()
		tx := reply.Result
		if err != nil || reply.ID != 1 || len(reply.Error) > 0 || tx.Hash != hash || tx.ChainID != n.chainID || tx.Type != "0x2" || !weiHex.MatchString(tx.Value) || !weiHex.MatchString(tx.BlockNumber) {
			continue
		}
		height, err := strconv.ParseInt(tx.BlockNumber[2:], 16, 64)
		wei, ok := new(big.Int).SetString(tx.Value[2:], 16)
		if !ok || err != nil || height <= 0 {
			continue
		}
		hint := baseHint{hash, indexedAddress{strings.ToLower(tx.From)}, indexedAddress{strings.ToLower(tx.To)}, wei.String(), tx.Input}
		if hint.direct() {
			return hint, height, nil
		}
	}
	return baseHint{}, 0, errRead
}

type historyStore struct{ db *pgxpool.Pool }

func (s historyStore) remember(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var input struct{ Hash string }
	if r.Header.Get("Content-Type") != "application/json" || json.NewDecoder(http.MaxBytesReader(w, r.Body, 128)).Decode(&input) != nil || !uintWord.MatchString(input.Hash) {
		w.WriteHeader(400)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	var exists bool
	hash := strings.ToLower(input.Hash)
	if s.db == nil || s.db.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM base_transfer_hints WHERE hash=$1)", hash).Scan(&exists) != nil {
		w.WriteHeader(503)
		return
	}
	if !exists {
		h, height, err := lookupHint(ctx, hash)
		if err != nil {
			w.WriteHeader(502)
			return
		}
		if _, err = s.db.Exec(ctx, "INSERT INTO base_transfer_hints(hash,owner,target,payload,wei,height) VALUES($1,$2,$3,$4,$5::text::numeric,$6) ON CONFLICT DO NOTHING", hash, h.From.Hash, h.To.Hash, h.Input, h.Value, height); err != nil {
			w.WriteHeader(503)
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s historyStore) cached(ctx context.Context, owner string) ([]baseHint, error) {
	if s.db == nil {
		return nil, errRead
	}
	rows, err := s.db.Query(ctx, "SELECT hash,owner,target,payload,wei::text FROM base_transfer_hints WHERE owner=$1 ORDER BY height DESC,hash LIMIT 25", strings.ToLower(owner))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []baseHint{}
	for rows.Next() {
		var h baseHint
		if err := rows.Scan(&h.Hash, &h.From.Hash, &h.To.Hash, &h.Input, &h.Value); err != nil {
			return nil, err
		}
		items = append(items, h)
	}
	return items, rows.Err()
}

func (s historyStore) list(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	owner := chi.URLParam(r, "address")
	if !evmOwner.MatchString(owner) {
		w.WriteHeader(400)
		return
	}
	items, err := indexedTransfers(r.Context(), owner)
	if err != nil {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		items, err = s.cached(ctx, owner)
		if err != nil {
			w.WriteHeader(503)
			return
		}
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(items)
}

func indexedTransfers(ctx context.Context, owner string) ([]baseHint, error) {
	endpoint, err := url.Parse(os.Getenv("TREYL_BASE_INDEXER"))
	if err != nil || endpoint.Scheme != "https" || endpoint.Hostname() == "" || endpoint.User != nil {
		return nil, errRead
	}
	endpoint = endpoint.JoinPath("api/v2/addresses", owner, "transactions")
	q := endpoint.Query()
	q.Set("filter", "from")
	endpoint.RawQuery = q.Encode()
	var data struct{ Items []baseHint }
	if marketJSON(ctx, endpoint.String(), nil, &data) != nil || data.Items == nil {
		return nil, errRead
	}
	items := []baseHint{}
	for _, tx := range data.Items {
		if !strings.EqualFold(tx.From.Hash, owner) || !tx.direct() {
			continue
		}
		items = append(items, tx)
		if len(items) == 25 {
			break
		}
	}
	return items, nil
}
