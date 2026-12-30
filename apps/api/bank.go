package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/go-chi/chi/v5"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Retain prior customer references for existing order status checks.
const bankSchema = `
CREATE TABLE IF NOT EXISTS treyl_moves (
 customer text PRIMARY KEY, moved_from text NOT NULL UNIQUE, moved_to text NOT NULL UNIQUE,
 previous text, created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS treyl_bank (
 ref text PRIMARY KEY, customer text NOT NULL, kind text NOT NULL, fingerprint text NOT NULL,
 provider_id text, status text NOT NULL DEFAULT 'pending', details jsonb,
 UNIQUE(kind,provider_id)
);`

type bankForm struct {
	From                     *payoutFrom `json:"from,omitempty"`
	Conversion               conversion
	FundingHash, FundingFrom string
	Expected                 instructions
	bankAccess
	Ref, FirstName, LastName, Email, Phone, Nin, BankCode, AccountNumber, Holder string
	AmountNgn                                                                    int `json:"amountNgn,omitempty"`
}
type instructions struct {
	WalletFunding                                                           bool   `json:",omitempty"`
	ExpectedNgn                                                             string `json:",omitempty"`
	Chain, Asset, RefundTo                                                  string `json:",omitempty"`
	PaidNgn                                                                 string `json:"paidNgn,omitempty"`
	RefundReview                                                            bool   `json:"refundReview,omitempty"`
	Wallet                                                                  string `json:",omitempty"`
	FundingHash                                                             string `json:",omitempty"`
	FundingFrom                                                             string `json:",omitempty"`
	AmountNgn                                                               int    `json:"amountNgn"`
	Bank, AccountNumber, AccountName, Address, Memo, Amount, Fee, ExpiresAt string
}

// The provider can return whole naira as a JSON string or number.
type providerNaira int

var wholeNaira = regexp.MustCompile(`^[0-9]+(\.0+)?$`)

func (n *providerNaira) UnmarshalJSON(data []byte) error {
	var value json.Number
	if err := json.Unmarshal(data, &value); err != nil || !wholeNaira.MatchString(value.String()) {
		return errors.New("invalid naira amount")
	}
	whole, _, _ := strings.Cut(value.String(), ".")
	amount, err := strconv.Atoi(whole)
	if err != nil || amount <= 0 {
		return errors.New("invalid naira amount")
	}
	*n = providerNaira(amount)
	return nil
}

type bankResult struct {
	Verified          bool
	Name, AccountName string
	Order             bankOrder
	Payout            struct {
		ID, Status, CustomerRef  string
		Metadata                 struct{ Treyl string }
		AmountNgn                json.Number
		AmountUsdc, KlyroFeeUsdc json.Number
	}
	Deposit struct{ Chain, Address, Memo, Amount, Asset, KlyroFeeUsdc, ExpiresAt string }
}
type bankOrder struct {
	Settle struct {
		Chain, Asset, Address string
		To                    json.RawMessage `json:"to,omitempty"`
		AsRequested           *bool
	}
	Status, CustomerRef string
	Metadata            struct{ Treyl string }

	ID        string
	AmountNgn providerNaira
	PayTo     struct{ Bank, AccountName, AccountNumber string }
	ExpiresAt string
}

var errOrderWindowClosed = errors.New("order payment window closed")

// Only restore funding instructions for an existing, unpaid order.
// Delivered funds must still be confirmed by the signed webhook.
func (g gateway) recoverOrder(ctx context.Context, customer, ref string) (bankResult, error) {
	var history struct{ Items []json.RawMessage }
	if err := g.naira(ctx, "orders?customerRef="+customer, "", nil, &history); err != nil {
		return bankResult{}, err
	}
	var found bankResult
	for _, item := range history.Items {
		var order bankOrder
		if json.Unmarshal(item, &order) != nil || order.CustomerRef != customer || order.Metadata.Treyl != ref {
			continue
		}
		if found.Order.ID != "" || order.ID == "" || order.Status != "awaiting_payment" {
			return bankResult{}, errors.New("order not uniquely payable")
		}
		expiry, err := time.Parse(time.RFC3339, order.ExpiresAt)
		if err != nil {
			return bankResult{}, err
		}
		if !expiry.After(time.Now()) {
			return bankResult{}, errOrderWindowClosed
		}
		found.Order = order
	}
	if found.Order.ID == "" {
		return bankResult{}, errors.New("unconfirmed order")
	}
	return found, nil
}

var bankCode = regexp.MustCompile("^[A-Za-z0-9_-]{1,24}$")
var acctNo = regexp.MustCompile("^[0-9]{10}$")
var memoID = regexp.MustCompile("^[0-9]{1,20}$")
var ninPattern = regexp.MustCompile("^[0-9]{11}$")

// Matches the provider's accepted Nigerian mobile formats.
var phonePattern = regexp.MustCompile(`^(\+?234|0)[789][01][0-9]{8}$`)

type bankEntry struct{ Code, Name, BankCode, BankName string }

func decodeBanks(raw []byte) ([]bankEntry, error) {
	var list []bankEntry
	if err := json.Unmarshal(raw, &list); err != nil {
		var wrapper struct{ Items, Banks []bankEntry }
		if err = json.Unmarshal(raw, &wrapper); err != nil {
			return nil, err
		}
		list = wrapper.Items
		if list == nil {
			list = wrapper.Banks
		}
	}
	if len(list) == 0 {
		return nil, errors.New("empty directory")
	}
	for i := range list {
		b := &list[i]
		if b.Code == "" {
			b.Code = b.BankCode
		}
		if b.Name == "" {
			b.Name = b.BankName
		}
		if !bankCode.MatchString(b.Code) || strings.TrimSpace(b.Name) == "" {
			return nil, errors.New("invalid directory")
		}
	}
	return list, nil
}

type bankFailure struct {
	Message string `json:"error"`
	Code    string
	Status  int `json:"-"`
}

func (b bankFailure) Error() string { return "bank service unavailable" }
func depositFailure(w http.ResponseWriter, err error) {
	var f bankFailure
	errors.As(err, &f)
	message := map[string]string{
		"settle_required":      "A wallet destination is required. Do not transfer money.",
		"bad_address":          "The wallet address is invalid. Check your wallet.",
		"below_minimum":        "This deposit is below the minimum. Increase the amount.",
		"settle_limit":         "This deposit exceeds the wallet delivery limit. Reduce the amount.",
		"bridge_refused":       "Wallet delivery was declined. Do not transfer money.",
		"bridge_unavailable":   "Wallet delivery is temporarily unavailable. Try again later.",
		"destination_mismatch": "This deposit could not be verified for your Sui wallet. Do not pay.",
	}[f.Code]
	if message == "" {
		w.WriteHeader(orderFailureStatus(err))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(422)
	json.NewEncoder(w).Encode(map[string]string{"code": f.Code, "error": message})
}

// Wallet is stamped only after verifying all three settlement fields.
func verifiedInstructions(raw []byte, owner string) bool {
	var d instructions
	return wallet.MatchString(owner) && json.Unmarshal(raw, &d) == nil && d.Wallet == owner
}

func orderFailureStatus(err error) int {
	var failure bankFailure
	if errors.As(err, &failure) {
		switch failure.Code {
		case "idempotency_conflict":
			return http.StatusConflict
		case "invalid_request", "customer_not_verified", "bank_not_found":
			return http.StatusUnprocessableEntity
		case "veil_rate_limited":
			return http.StatusTooManyRequests
		}
	}
	return http.StatusServiceUnavailable
}

// The provider retries a slow identity partner, so verification outlasts the default client timeout.
const verifyTimeout = 50 * time.Second

func verifyFailureStatus(err error) int {
	var failure bankFailure
	if errors.As(err, &failure) {
		switch failure.Code {
		case "invalid_request":
			return http.StatusBadRequest
		case "nin_in_use":
			// 409 already means that this wallet submitted before.
			return http.StatusLocked
		case "nin_not_verified":
			return http.StatusUnprocessableEntity
		case "veil_rate_limited":
			return http.StatusTooManyRequests
		case "cashout_refused":
			// The partner's own refusal. Its status separates bad details from an outage.
			if failure.Status == http.StatusUnprocessableEntity || failure.Status == http.StatusTooManyRequests {
				return failure.Status
			}
		}
	}
	return http.StatusServiceUnavailable
}

func (g gateway) naira(ctx context.Context, path, key string, body any, out any) error {
	return g.connect(ctx, "naira/"+path, key, body, out)
}

func (g gateway) connect(ctx context.Context, path, key string, body any, out any) error {
	method := "GET"
	var buf bytes.Buffer
	if body != nil {
		method = "POST"
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, "https://api.klyro.usestakesync.xyz/v1/connect/"+path, &buf)
	if err != nil {
		return err
	}
	req.Header.Set("x-klyro-key", g.key)
	req.Header.Set("Content-Type", "application/json")
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	res, err := g.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		var failure bankFailure
		_ = json.NewDecoder(io.LimitReader(res.Body, 8192)).Decode(&failure)
		failure.Status = res.StatusCode
		return failure
	}
	if res.StatusCode == 204 && strings.HasSuffix(path, "/cancel") {
		return nil
	}
	return json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(out)
}
func (g gateway) bank(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !g.bankEnabled() {
		w.WriteHeader(503)
		return
	}
	if r.Header.Get("Origin") != g.origin || r.Header.Get("Content-Type") != "application/json" {
		w.WriteHeader(403)
		return
	}
	var f bankForm
	rawBody, readErr := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	if readErr != nil || json.Unmarshal(rawBody, &f) != nil {
		w.WriteHeader(400)
		return
	}
	ctx := r.Context()
	action := chi.URLParam(r, "action")
	if action == "challenge" || action == "authenticate" {
		g.bankAccess(w, r, action, f.bankAccess)
		return
	}
	var customer string
	var submitted bool
	// Public rate and directory only. Account lookups and transfers require a session.
	if action != "init" && action != "banks" && action != "payout-networks" && action != "payout-quote" {
		var ok bool
		customer, submitted, ok = g.bankCustomer(ctx, r.Header.Get("X-Treyl-Bank"))
		if !ok {
			w.WriteHeader(401)
			return
		}
	}
	reply := func(data any) { w.Header().Set("Content-Type", "application/json"); json.NewEncoder(w).Encode(data) }
	var result bankResult
	// Reject mixed requests even if the second field was explicitly zero or null.
	var modes struct{ AmountNgn, From json.RawMessage }
	if action == "payouts" || action == "payout-quote" {
		_ = json.Unmarshal(rawBody, &modes)
	}
	if (modes.AmountNgn != nil && modes.From != nil) || (f.From != nil && action != "payouts" && action != "payout-quote") {
		w.WriteHeader(400)
		return
	}
	if action == "payout-networks" || action == "payout-quote" || f.From != nil {
		nets, err := g.payoutNetworks(ctx)
		if err != nil {
			payoutFailure(w, err)
			return
		}
		if action == "payout-networks" {
			reply(nets)
			return
		}
		if f.From == nil || f.From.validate(nets) != nil {
			w.WriteHeader(422)
			return
		}
		if action == "payout-quote" {
			q, err := g.coinQuote(ctx, *f.From)
			if err != nil {
				payoutFailure(w, err)
				return
			}
			reply(q)
			return
		}
	}
	switch action {
	case "activity":
		rows, err := g.bankHistory(ctx, customer)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		reply(rows)
		return
	case "cancel-payout":
		g.cancelCoin(w, r, customer, f.Ref)
	case "init":
		var rate struct{ Rate, MinNgn, MaxNgn, FeeBps json.Number }
		if g.naira(ctx, "rate", "", nil, &rate) != nil {
			w.WriteHeader(502)
			return
		}
		reply(rate)
	case "banks":
		var raw json.RawMessage
		if g.naira(ctx, "banks", "", nil, &raw) != nil {
			w.WriteHeader(502)
			return
		}
		list, err := decodeBanks(raw)
		if err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		reply(list)
	case "customer":
		if !submitted {
			reply(false)
			return
		}
		if g.naira(ctx, "customers/"+customer, "", nil, &result) != nil {
			w.WriteHeader(503)
			return
		}
		if !result.Verified {
			reply("pending")
			return
		}
		reply(true)
	case "verify":
		if !ninPattern.MatchString(f.Nin) || f.FirstName == "" || f.LastName == "" || f.Email == "" || !phonePattern.MatchString(f.Phone) {
			w.WriteHeader(400)
			return
		}
		// Reserve the wallet mapping before submitting identity information.
		tag, err := g.db.Exec(ctx, "UPDATE bank_wallets SET submitted=true WHERE customer=$1 AND primary_wallet AND NOT submitted", customer)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if tag.RowsAffected() != 1 {
			w.WriteHeader(409)
			return
		}
		client := *g.client
		client.Timeout = verifyTimeout
		g.client = &client
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(verifyTimeout + 5*time.Second))
		// Never log, persist or return customer identity data.
		if err := g.naira(ctx, "customers", "", map[string]string{"customerRef": customer, "firstName": f.FirstName, "lastName": f.LastName, "phone": f.Phone, "email": f.Email, "nin": f.Nin}, &result); err != nil {
			var rejected bankFailure
			// A coded answer means the attempt ended unverified. Without one, keep it pending.
			if errors.As(err, &rejected) && rejected.Code != "" {
				g.db.Exec(ctx, "UPDATE bank_wallets SET submitted=false WHERE customer=$1 AND primary_wallet", customer)
			}
			w.WriteHeader(verifyFailureStatus(err))
			return
		}
		reply(result.Verified)
	case "holder":
		holder, err := g.holder(ctx, f)
		if err != nil {
			w.WriteHeader(422)
			return
		}
		reply(holder)
	case "orders", "payouts":
		if !ticket.MatchString(f.Ref) || (f.From == nil && (f.AmountNgn < 1000 || f.AmountNgn > 500000)) {
			w.WriteHeader(400)
			return
		}
		payout := action == "payouts"
		var owner string
		key := "bank-" + f.Ref
		body := map[string]any{"customerRef": customer, "idempotencyKey": key, "amountNgn": f.AmountNgn, "metadata": map[string]string{"treyl": f.Ref}}
		if f.From != nil {
			delete(body, "amountNgn")
			body["from"] = f.From
			if f.From.Chain == "sui" {
				digest := sha256.Sum256([]byte(r.Header.Get("X-Treyl-Bank")))
				if g.db.QueryRow(ctx, "SELECT wallet FROM bank_sessions WHERE digest=$1 AND customer=$2 AND expires>now()", digest[:], customer).Scan(&owner) != nil || owner != f.From.RefundTo {
					w.WriteHeader(403)
					return
				}
			}
		}
		if payout {
			holder, err := g.holder(ctx, f)
			if err != nil || holder != f.Holder {
				w.WriteHeader(409)
				return
			}
			body["bankCode"] = f.BankCode
			body["accountNumber"] = f.AccountNumber
		} else if g.naira(ctx, "customers/"+customer, "", nil, &result) != nil || !result.Verified {
			w.WriteHeader(403)
			return
		}
		if !payout {
			session := sha256.Sum256([]byte(r.Header.Get("X-Treyl-Bank")))
			if g.db.QueryRow(ctx, "SELECT wallet FROM bank_sessions WHERE digest=$1 AND customer=$2 AND expires>now()", session[:], customer).Scan(&owner) != nil || !wallet.MatchString(owner) {
				w.WriteHeader(401)
				return
			}
			body["settle"] = map[string]string{"chain": "sui", "asset": "USDC", "address": owner}
		}
		payload, _ := json.Marshal(body)
		fingerprint := fmt.Sprintf("%x", sha256.Sum256(payload))
		var saved []byte
		var savedStatus, savedID string
		insert, err := g.db.Exec(ctx, `insert into treyl_bank(ref,customer,kind,fingerprint) values($1,$2,$3,$4) on conflict(ref) do nothing`, f.Ref, customer, action, fingerprint)
		if err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		inserted := insert.RowsAffected() == 1
		if !inserted {
			err = g.db.QueryRow(ctx, `select details,status,coalesce(provider_id,'') from treyl_bank where ref=$1 and customer=$2 and kind=$3 and fingerprint=$4`, f.Ref, customer, action, fingerprint).Scan(&saved, &savedStatus, &savedID)
			if err != nil {
				w.WriteHeader(http.StatusConflict)
				return
			}
		}
		if len(saved) > 0 {
			if !payout && (!verifiedInstructions(saved, owner) || (savedStatus != "pending" && savedStatus != "awaiting_payment")) {
				depositFailure(w, bankFailure{Code: "destination_mismatch"})
				return
			}
			if !payout {
				current, err := g.reconcileDeposit(ctx, customer, f.Ref, savedID, savedStatus, saved)
				if err != nil || current != savedStatus {
					depositFailure(w, bankFailure{Code: "destination_mismatch"})
					return
				}
			}
			if f.From != nil && savedStatus != "pending" && savedStatus != "awaiting_deposit" {
				w.WriteHeader(409)
				return
			}
			reply(json.RawMessage(saved))
			return
		}
		if !inserted && !payout {
			result, err = g.recoverOrder(ctx, customer, f.Ref)
			if errors.Is(err, errOrderWindowClosed) {
				w.WriteHeader(http.StatusGone)
				return
			}
			if err != nil {
				depositFailure(w, err)
				return
			}
		} else if err := g.naira(ctx, action, key, body, &result); err != nil {
			if !payout {
				depositFailure(w, err)
				return
			}
			payoutFailure(w, err)
			return
		}
		if !payout {
			o := result.Order
			if !o.targets(owner) || o.Status != "awaiting_payment" || o.Metadata.Treyl != f.Ref || o.CustomerRef != customer {
				depositFailure(w, bankFailure{Code: "destination_mismatch"})
				return
			}
		}
		var id string
		var details instructions
		if f.From != nil {
			id, details, err = result.coinInstructions(*f.From, customer, f.Ref)
		} else {
			id, details, err = result.instructions(payout, f.AmountNgn)
		}
		if err != nil {
			w.WriteHeader(502)
			return
		}
		if payout {
			// Only retain a masked account for confirming the verified recipient.
			details.AccountName = f.Holder
			details.AccountNumber = f.AccountNumber[len(f.AccountNumber)-4:]
		}
		if !payout {
			details.Wallet = owner
		}
		encoded, _ := json.Marshal(details)
		tag, err := g.db.Exec(ctx, `update treyl_bank set provider_id=$1,details=$2 where ref=$3 and (provider_id is null or provider_id=$1) and details is null`, id, encoded, f.Ref)
		if err != nil || tag.RowsAffected() != 1 {
			w.WriteHeader(503)
			return
		}
		reply(details)
	case "convert":
		w.Header().Set("Content-Type", "application/json")
		g.conversionOrder(w, r, customer, r.Header.Get("X-Treyl-Bank"), f.Conversion)
	case "fund-payout":
		if !ticket.MatchString(f.Ref) || !validFundingClaim(f.Expected, f.FundingFrom, f.FundingHash) || f.FundingFrom == f.Expected.Address || f.Expected.AccountName == "" || len(f.Expected.AccountNumber) != 4 || f.Expected.FundingHash != "" || f.Expected.FundingFrom != "" {
			w.WriteHeader(400)
			return
		}
		// Bind the signed transaction to this exact open quote once across devices.
		// This marker is not payment evidence. Only verified provider events update status.
		expected, _ := json.Marshal(f.Expected)
		tag, err := g.db.Exec(ctx, `UPDATE treyl_bank SET details=details || jsonb_build_object('FundingHash',$4::text,'FundingFrom',$5::text)
 WHERE ref=$1 AND customer=$2 AND kind='payouts' AND provider_id IS NOT NULL
 AND status IN ('pending','awaiting_deposit') AND details=$3::jsonb
 AND NOT (details ? 'FundingHash') AND (details->>'ExpiresAt')::timestamptz>clock_timestamp()+interval '5 seconds'`, f.Ref, customer, expected, f.FundingHash, f.FundingFrom)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if tag.RowsAffected() != 1 {
			w.WriteHeader(409)
			return
		}
		reply(f.FundingHash)
	case "status":
		// Orders opened before a move keep the wallet's previous customer.
		var status, kind, provider string
		sessionCustomer := customer
		var details []byte
		if !ticket.MatchString(f.Ref) || g.db.QueryRow(ctx, "select status,kind,details,customer,coalesce(provider_id,'') from treyl_bank where ref=$1 and customer in ($2,(select previous from treyl_moves where customer=$2))", f.Ref, customer).Scan(&status, &kind, &details, &customer, &provider) != nil {
			w.WriteHeader(404)
			return
		}
		if kind == "payouts" && status == "pending" && provider == "" && len(details) == 0 && sessionCustomer == customer && g.expiredUnfunded(ctx, customer, f.Ref) {
			reply(map[string]any{"status": "expired", "unfunded": true, "details": nil})
			return
		}
		if kind == "payouts" && customer == sessionCustomer && provider != "" && (status == "pending" || status == "awaiting_deposit" || status == "deposited" || status == "converting" || status == "processing") {
			var saved instructions
			if json.Unmarshal(details, &saved) == nil && saved.FundingHash != "" && !saved.RefundReview {
				if paid := g.confirmedBankPayment(ctx, provider, customer, f.Ref, saved.FundingHash); paid != "" {
					saved.PaidNgn = paid
					reply(map[string]any{"status": "success", "details": saved})
					return
				}
			}
		}
		var payable bool
		if kind == "orders" && (status == "pending" || status == "awaiting_payment") {
			var d instructions
			payable = json.Unmarshal(details, &d) == nil && d.Wallet != ""
		}
		destinationChecked := false
		visible := func() json.RawMessage {
			if kind != "orders" || len(details) == 0 {
				return details
			}
			var d instructions
			if json.Unmarshal(details, &d) != nil {
				return nil
			}
			session := sha256.Sum256([]byte(r.Header.Get("X-Treyl-Bank")))
			var owner string
			if (payable && !destinationChecked) || sessionCustomer != customer || g.db.QueryRow(ctx, "SELECT wallet FROM bank_sessions WHERE digest=$1 AND customer=$2 AND expires>now()", session[:], customer).Scan(&owner) != nil || !verifiedInstructions(details, owner) {
				raw, _ := json.Marshal(map[string]any{"amountNgn": d.AmountNgn, "ExpiresAt": d.ExpiresAt})
				return raw
			}
			if status != "pending" && status != "awaiting_payment" {
				d.Bank, d.AccountNumber, d.AccountName = "", "", ""
				raw, _ := json.Marshal(d)
				return raw
			}
			return details
		}
		if kind == "orders" && provider != "" && len(details) > 0 && (payable || r.Header.Get("X-Treyl-Reconcile") == "1") && (status == "pending" || status == "awaiting_payment" || status == "processing" || status == "received" || status == "expired") {
			limit, cancel := context.WithTimeout(ctx, 9*time.Second)
			defer cancel()
			current, err := g.reconcileDeposit(limit, customer, f.Ref, provider, status, details)
			if err != nil {
				reply(map[string]any{"status": status, "details": visible(), "checkDelayed": true})
				return
			}
			destinationChecked = true
			status = current
			if status == "wallet_delivered" && g.db.QueryRow(ctx, "SELECT details FROM treyl_bank WHERE ref=$1 AND customer=$2", f.Ref, customer).Scan(&details) != nil {
				w.WriteHeader(503)
				return
			}
		}
		if kind == "orders" && status == "pending" && len(details) == 0 && r.Header.Get("X-Treyl-Reconcile") == "1" {
			_, err := g.recoverOrder(ctx, customer, f.Ref)
			if errors.Is(err, errOrderWindowClosed) {
				reply(map[string]any{"status": status, "windowClosed": true, "details": nil})
				return
			}
		}
		reply(map[string]any{"status": status, "details": visible()})
	default:
		w.WriteHeader(404)
	}
}
func (g gateway) holder(ctx context.Context, f bankForm) (string, error) {
	var result bankResult
	if bankCode.MatchString(f.BankCode) && acctNo.MatchString(f.AccountNumber) && g.naira(ctx, "verify-bank", "", map[string]string{"bankCode": f.BankCode, "accountNumber": f.AccountNumber}, &result) == nil {
		if result.AccountName != "" {
			return result.AccountName, nil
		}
		if result.Name != "" {
			return result.Name, nil
		}
	}
	return "", errors.New("account not verified")
}
func validPayout(d instructions) bool {
	id, err := strconv.ParseUint(d.Memo, 10, 64)
	_, expiryErr := time.Parse(time.RFC3339, d.ExpiresAt)
	amount, e1 := stellarUnits(d.Amount)
	fee, e2 := stellarUnits(d.Fee)
	return err == nil && strconv.FormatUint(id, 10) == d.Memo && expiryErr == nil && memoID.MatchString(d.Memo) && validStellarAccount(d.Address) && d.AmountNgn >= 1000 && d.AmountNgn <= 500000 && e1 == nil && e2 == nil && amount > fee && fee >= 0 && amount%10 == 0 && fee%10 == 0
}
func (b bankResult) instructions(payout bool, amount int) (string, instructions, error) {
	var d instructions
	id := b.Order.ID
	if payout {
		p := b.Deposit
		id = b.Payout.ID
		if (b.Payout.AmountNgn != "" && !sameNaira(b.Payout.AmountNgn, amount)) || p.Asset != "USDC" || !stellar.MatchString(p.Address) || !memoID.MatchString(p.Memo) || !decimal.MatchString(p.Amount) || exact(p.Amount, 0) || !decimal.MatchString(p.KlyroFeeUsdc) {
			return "", d, errors.New("invalid payout")
		}
		d = instructions{AmountNgn: amount, Amount: p.Amount, Fee: p.KlyroFeeUsdc, Address: p.Address, Memo: p.Memo, ExpiresAt: p.ExpiresAt}
		if !validPayout(d) {
			return "", d, errors.New("unsupported payout precision or destination")
		}
	} else {
		o := b.Order
		p := o.PayTo
		if int(o.AmountNgn) < amount || p.Bank == "" || !acctNo.MatchString(p.AccountNumber) || p.AccountName == "" {
			return "", d, errors.New("invalid order")
		}
		d = instructions{AmountNgn: int(o.AmountNgn), Bank: p.Bank, AccountNumber: p.AccountNumber, AccountName: p.AccountName, ExpiresAt: o.ExpiresAt}
	}
	if _, err := time.Parse(time.RFC3339, d.ExpiresAt); err != nil || id == "" {
		return "", d, errors.New("missing expiry or id")
	}
	return id, d, nil
}
func (g gateway) bankEvent(w http.ResponseWriter, r *http.Request, n notification, delivery string) {
	d := n.Data
	kind, _, _ := strings.Cut(strings.TrimPrefix(n.Event, "naira."), ".")
	stages := map[string][]string{"order": {"awaiting_payment", "processing", "received", "delivered", "expired", "failed", "refunding", "refunded"}, "payout": {"awaiting_deposit", "converting", "deposited", "processing", "success", "refund_due", "refunding", "refunded", "failed", "expired"}}
	rank := func(status string) int {
		for i, v := range stages[kind] {
			if v == status {
				return i + 1
			}
		}
		return 0
	}
	if kind == "payout" && d.Status == "success" {
		paid := swapValue(d.PaidNgn.String(), 2)
		if paid == nil || paid.Sign() <= 0 {
			w.WriteHeader(422)
			return
		}
	}
	if d.ID == "" || rank(d.Status) == 0 || n.Event != "naira."+kind+"."+d.Status {
		w.WriteHeader(422)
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
	var prev, customer string
	var direct bool
	err = tx.QueryRow(ctx, "select status,customer,coalesce(details ? 'Wallet',false) from treyl_bank where provider_id=$1 and kind=$2 for update", d.ID, kind+"s").Scan(&prev, &customer, &direct)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	if d.CustomerRef != "" && d.CustomerRef != customer {
		w.WriteHeader(422)
		return
	}
	// A delivery notification alone cannot distinguish a wallet credit from a fallback.
	fallback := kind == "order" && d.Status == "delivered" && d.Settle.AsRequested != nil && !*d.Settle.AsRequested
	if direct && kind == "order" && d.Status == "delivered" && !fallback {
		d.Status = "received"
	}
	lateDeposit := kind == "order" && prev == "expired" && (d.Status == "processing" || d.Status == "received" || d.Status == "delivered")
	lateRefund := kind == "payout" && (prev == "failed" || prev == "expired" || prev == "cancelled") && strings.HasPrefix(d.Status, "refund")
	terminal := prev == "wallet_delivered" || prev == "settlement_review" || prev == "success" || prev == "delivered" || prev == "refunded"
	forward := prev != "cancelled" && rank(d.Status) > rank(prev)
	if !terminal && (forward || lateDeposit || lateRefund) {
		// Per-provider row lock and terminal success guard make paidNgn write-once.
		patch := map[string]any{}
		if fallback {
			d.Status = "settlement_review"
		}
		if kind == "payout" {
			if d.Status == "success" {
				patch["paidNgn"] = d.PaidNgn.String()
			}
			if strings.HasPrefix(d.Status, "refund") || d.Status == "failed" {
				patch["refundReview"] = true
			}
		}
		raw, _ := json.Marshal(patch)
		_, err = tx.Exec(ctx, "UPDATE treyl_bank SET status=$1,details=details || $4::jsonb WHERE provider_id=$2 AND kind=$3", d.Status, d.ID, kind+"s", raw)
	}
	if err != nil || tx.Commit(ctx) != nil {
		w.WriteHeader(503)
		return
	}
	w.WriteHeader(204)
}
