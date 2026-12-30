package main

import (
	"context"
	"encoding/json"
	"net/url"
	"os"
	"strings"
	"time"
)

// Optional private read endpoint first. Never forward a signed transaction.
func readEndpoints(key, fallback string) []string {
	raw := strings.TrimSpace(os.Getenv(key))
	u, err := url.Parse(raw)
	if err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && raw != fallback {
		return []string{raw, fallback}
	}
	return []string{fallback}
}

func graphRead(ctx context.Context, body any, out any) error {
	for _, url := range readEndpoints("TREYL_SUI_GRAPHQL", mainnetGraph) {
		limit, cancel := context.WithTimeout(ctx, 5*time.Second)
		var raw json.RawMessage
		err := marketJSON(limit, url, body, &raw)
		cancel()
		var envelope struct {
			Errors []json.RawMessage
			Data   struct{ ChainIdentifier string }
		}
		if err != nil || json.Unmarshal(raw, &envelope) != nil || len(envelope.Errors) > 0 || envelope.Data.ChainIdentifier != chain {
			continue
		}
		return json.Unmarshal(raw, out)
	}
	return errRead
}

func (n evmSource) read(ctx context.Context, owner string, native bool) (string, string, error) {
	endpoints := []string{n.endpoint}
	if n == networks["Base"] {
		endpoints = readEndpoints("TREYL_BASE_RPC", n.endpoint)
	}
	for _, url := range endpoints {
		n.endpoint = url
		limit, cancel := context.WithTimeout(ctx, 4500*time.Millisecond)
		micros, err := n.balance(limit, owner)
		var wei string
		if err == nil && native {
			wei, err = n.rpc(limit, "eth_getBalance", []any{owner, "latest"})
			if !weiHex.MatchString(wei) {
				err = errRead
			}
		}
		cancel()
		if err == nil {
			return micros, wei, nil
		}
	}
	return "", "", errRead
}
