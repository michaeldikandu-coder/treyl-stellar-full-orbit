module treyl_card::card;

use sui::balance::{Self, Balance};
use sui::coin::{Self, Coin};
use sui::clock::Clock;
use sui::event;

const USDC: vector<u8> = b"dba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
const DAY: u64 = 86400000;
const EAsset: u64 = 1;
const EOwner: u64 = 2;
const EAmount: u64 = 3;
const EClosed: u64 = 4;
const EFrozen: u64 = 5;
const EMerchant: u64 = 6;
const ELimit: u64 = 7;
const EExpired: u64 = 8;
const EUsed: u64 = 9;

// No store ability: only this module can transfer the card.
public struct Card<phantom T> has key {
    id: UID, owner: address, funds: Balance<T>, frozen: bool, single: bool, used: bool,
    per_payment: u64, daily: u64, weekly: u64, merchants: vector<address>,
    day: u64, week: u64, spent_day: u64, spent_week: u64,
}

public struct Invoice has key {
    id: UID, merchant: address, amount: u64, expires: u64, cancelled: bool, receipt: Option<ID>,
}

public struct Receipt has key {
    id: UID, invoice: ID, card: ID, merchant: address, payer: address, amount: u64, paid_at: u64,
}

public struct Paid has copy, drop {
    invoice: ID, receipt: ID, merchant: address, payer: address, amount: u64,
}

fun owner<T>(card: &Card<T>, ctx: &TxContext) {
    assert!(card.owner == ctx.sender(), EOwner)
}

public fun create<T>(per_payment: u64, daily: u64, weekly: u64, single: bool,
    merchants: vector<address>, ctx: &mut TxContext) {
    assert!(std::type_name::with_original_ids<T>().into_string().into_bytes() == USDC, EAsset);
    let mut c = empty<T>(single, ctx);
    configure(&mut c, per_payment, daily, weekly, merchants, ctx);
    transfer::transfer(c, ctx.sender())
}

fun empty<T>(single: bool, ctx: &mut TxContext): Card<T> {
    Card { id: object::new(ctx), owner: ctx.sender(), funds: balance::zero(),
        frozen: false, single, used: false, per_payment: 0, daily: 0, weekly: 0,
        merchants: vector[], day: 0, week: 0, spent_day: 0, spent_week: 0 }
}

public fun configure<T>(c: &mut Card<T>, per_payment: u64, daily: u64, weekly: u64,
    merchants: vector<address>, ctx: &TxContext) {
    owner(c, ctx);
    assert!(per_payment > 0 && daily >= per_payment && weekly >= daily, ELimit);
    assert!(merchants.length() <= 32 && !merchants.contains(&@0x0), EMerchant);
    c.per_payment = per_payment;
    c.daily = daily;
    c.weekly = weekly;
    c.merchants = merchants
}

public fun set_frozen<T>(c: &mut Card<T>, frozen: bool, ctx: &TxContext) {
    owner(c, ctx);
    c.frozen = frozen
}

public fun fund<T>(c: &mut Card<T>, payment: Coin<T>, ctx: &TxContext) {
    owner(c, ctx);
    assert!(!c.used, EUsed);
    assert!(payment.value() > 0, EAmount);
    c.funds.join(payment.into_balance());
}

// Return funds only to the owner, even after single use or freezing.
public fun withdraw<T>(c: &mut Card<T>, amount: u64, ctx: &mut TxContext) {
    owner(c, ctx);
    assert!(amount > 0 && amount <= c.funds.value(), EAmount);
    transfer::public_transfer(coin::take(&mut c.funds, amount, ctx), c.owner)
}

public fun invoice(amount: u64, expires: u64, clock: &Clock, ctx: &mut TxContext) {
    assert!(amount > 0, EAmount);
    assert!(expires > clock.timestamp_ms(), EExpired);
    transfer::share_object(Invoice { id: object::new(ctx), merchant: ctx.sender(),
        amount, expires, cancelled: false, receipt: option::none() })
}

public fun cancel(i: &mut Invoice, ctx: &TxContext) {
    assert!(i.merchant == ctx.sender(), EMerchant);
    assert!(!i.cancelled && i.receipt.is_none(), EClosed);
    i.cancelled = true
}

public fun pay<T>(c: &mut Card<T>, i: &mut Invoice, clock: &Clock, ctx: &mut TxContext) {
    owner(c, ctx);
    assert!(!i.cancelled && i.receipt.is_none(), EClosed);
    let now = clock.timestamp_ms();
    assert!(now < i.expires, EExpired);
    assert!(!c.frozen, EFrozen);
    assert!(!c.used, EUsed);
    let merchant = i.merchant;
    assert!(merchant != c.owner && (c.merchants.is_empty() || c.merchants.contains(&merchant)), EMerchant);
    let amount = i.amount;
    assert!(amount > 0 && amount <= c.funds.value(), EAmount);
    // UTC calendar days and Monday-based weeks.
    let day = now / DAY;
    let week = (day + 3) / 7;
    if (day != c.day) { c.day = day; c.spent_day = 0 };
    if (week != c.week) { c.week = week; c.spent_week = 0 };
    assert!(amount <= c.per_payment && c.spent_day <= c.daily - amount &&
        c.spent_week <= c.weekly - amount, ELimit);
    c.spent_day = c.spent_day + amount;
    c.spent_week = c.spent_week + amount;
    if (c.single) c.used = true;
    let invoice = object::id(i);
    let payer = c.owner;
    let proof = Receipt { id: object::new(ctx), invoice, card: object::id(c),
        merchant, payer, amount, paid_at: now };
    let receipt = object::id(&proof);
    i.receipt = option::some(receipt);
    transfer::public_transfer(coin::take(&mut c.funds, amount, ctx), merchant);
    transfer::freeze_object(proof);
    event::emit(Paid { invoice, receipt, merchant, payer, amount })
}

#[test_only]
public struct Test has drop {}
#[test_only]
fun bill(ctx: &mut TxContext): Invoice {
    Invoice { id: object::new(ctx), merchant: @0xb, amount: 15000000, expires: DAY * 10,
        cancelled: false, receipt: option::none() }
}
#[test_only]
fun setup(single: bool): (Card<Test>, Invoice, Clock, TxContext) {
    let mut ctx = tx_context::new_from_hint(@0xa, 1, 0, 0, 0);
    let mut c = empty<Test>(single, &mut ctx);
    configure(&mut c, 20000000, 25000000, 35000000, vector[@0xb], &ctx);
    fund(&mut c, coin::mint_for_testing(100000000, &mut ctx), &ctx);
    let i = bill(&mut ctx);
    let clock = sui::clock::create_for_testing(&mut ctx);
    (c, i, clock, ctx)
}
#[test_only]
fun finish(c: Card<Test>, i: Invoice, clock: Clock) {
    transfer::transfer(c, @0xa);
    transfer::share_object(i);
    sui::clock::destroy_for_testing(clock)
}
#[test]
fun settlement() {
    let (mut c, mut i, clock, mut ctx) = setup(false);
    pay(&mut c, &mut i, &clock, &mut ctx);
    assert!(c.funds.value() == 85000000 && i.receipt.is_some(), 99);
    set_frozen(&mut c, true, &ctx);
    withdraw(&mut c, 85000000, &mut ctx);
    assert!(c.funds.value() == 0, 99);
    finish(c,i,clock)
}
#[test]
fun reset() {
    let (mut c, mut i, mut clock, mut ctx) = setup(false);
    pay(&mut c, &mut i, &clock, &mut ctx);
    transfer::share_object(i);
    sui::clock::increment_for_testing(&mut clock, DAY * 4);
    let mut next = bill(&mut ctx);
    pay(&mut c, &mut next, &clock, &mut ctx);
    assert!(c.spent_day == 15000000 && c.spent_week == 15000000, 99);
    finish(c,next,clock)
}

#[test, expected_failure(abort_code = EFrozen)]
fun test_frozen() {
    let (mut c, mut i, clock, mut ctx) = setup(false);
    set_frozen(&mut c,true,&ctx);
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}

#[test, expected_failure(abort_code = EMerchant)]
fun test_merchant() {
    let (mut c, mut i, clock, mut ctx) = setup(false);
    i.merchant = @0xc;
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}

#[test, expected_failure(abort_code = ELimit)]
fun test_cap() {
    let (mut c, mut i, clock, mut ctx) = setup(false);
    i.amount = 21000000;
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}

#[test, expected_failure(abort_code = EExpired)]
fun test_late() {
    let (mut c, mut i, clock, mut ctx) = setup(false);
    i.expires = 0;
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}

#[test, expected_failure(abort_code = EClosed)]
fun test_cancelled() {
    let (mut c, mut i, clock, mut ctx) = setup(false);
    i.cancelled = true;
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}

#[test, expected_failure(abort_code = EOwner)]
fun test_foreign() {
    let (mut c, mut i, clock, mut ctx) = setup(false);
    c.owner = @0xc;
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}

#[test, expected_failure(abort_code = EAmount)]
fun test_overdraw() {
    let (mut c, mut i, clock, mut ctx) = setup(false);
    i.amount = 100000001;
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}

#[test, expected_failure(abort_code = EClosed)]
fun test_duplicate() {
    let (mut c, mut i, clock, mut ctx) = setup(false);
    pay(&mut c,&mut i,&clock,&mut ctx);
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}

#[test, expected_failure(abort_code = EUsed)]
fun test_single() {
    let (mut c, mut i, clock, mut ctx) = setup(true);
    pay(&mut c,&mut i,&clock,&mut ctx); transfer::share_object(i); let mut i = bill(&mut ctx);
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}

#[test, expected_failure(abort_code = ELimit)]
fun test_daily() {
    let (mut c, mut i, clock, mut ctx) = setup(false);
    pay(&mut c,&mut i,&clock,&mut ctx); transfer::share_object(i); let mut i = bill(&mut ctx);
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}

#[test, expected_failure(abort_code = ELimit)]
fun test_weekly() {
    let (mut c, mut i, mut clock, mut ctx) = setup(false);
    configure(&mut c,20000000,25000000,25000000,vector[],&ctx);pay(&mut c,&mut i,&clock,&mut ctx); transfer::share_object(i); let mut i = bill(&mut ctx);sui::clock::increment_for_testing(&mut clock,DAY);
    pay(&mut c, &mut i, &clock, &mut ctx);
    finish(c,i,clock)
}
