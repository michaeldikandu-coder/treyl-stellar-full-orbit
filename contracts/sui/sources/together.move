module treyl::together;

use sui::balance::{Self, Balance};
use sui::clock::Clock;
use sui::coin::{Self, Coin};
use sui::event;

const USDC: vector<u8> = b"dba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
const EAsset: u64 = 1;
const EAmount: u64 = 2;
const ETime: u64 = 3;
const EClosed: u64 = 4;
const EOwner: u64 = 5;
const ERecipient: u64 = 6;

public struct Share has store {
    payer: address, amount: u64, at: u64, refunded: bool
}
public struct Pool<phantom T> has key {
    id: UID, creator: address, recipient: address, target: u64, suggested: u64,
    deadline: u64, funds: Balance<T>, shares: vector<Share>, receipt: Option<ID>
}
public struct Receipt<phantom T> has key {
    id: UID, pool: ID, recipient: address, amount: u64, at: u64
}
public struct Payment has copy, drop {
    pool: ID, payer: address, amount: u64, refunded: bool, receipt: Option<ID>
}

public fun create<T>(recipient: address, target: u64, suggested: u64, deadline: u64,
    clock: &Clock, ctx: &mut TxContext) {
    assert!(std::type_name::with_original_ids<T>().into_string().into_bytes() == USDC, EAsset);
    assert!(recipient != @0x0, ERecipient);
    assert!(suggested > 0 && suggested <= target, EAmount);
    assert!(deadline > clock.timestamp_ms(), ETime);
    transfer::share_object(Pool<T> {
        id: object::new(ctx), creator: ctx.sender(), recipient, target, suggested,
        deadline, funds: balance::zero(), shares: vector[], receipt: option::none()
    })
}

public fun contribute<T>(p: &mut Pool<T>, payment: Coin<T>, clock: &Clock, ctx: &mut TxContext) {
    assert!(p.receipt.is_none(), EClosed);
    let at = clock.timestamp_ms();
    assert!(at < p.deadline, ETime);
    let amount = payment.value();
    let left = p.target - p.funds.value();
    assert!(amount > 0 && amount <= left, EAmount);
    assert!(p.shares.length() < 255 || amount == left, EAmount);
    let payer = ctx.sender();
    p.shares.push_back(Share { payer, amount, at, refunded: false });
    p.funds.join(payment.into_balance());
    let pool = object::id(p);
    if (amount == left) {
        transfer::public_transfer(coin::take(&mut p.funds, p.target, ctx), p.recipient);
        let proof = Receipt<T> { id: object::new(ctx), pool, recipient: p.recipient, amount: p.target, at };
        p.receipt = option::some(object::id(&proof));
        transfer::freeze_object(proof)
    };
    event::emit(Payment { pool, payer, amount, refunded: false, receipt: p.receipt })
}

public fun reclaim<T>(p: &mut Pool<T>, index: u64, clock: &Clock, ctx: &mut TxContext) {
    assert!(p.receipt.is_none() && index < p.shares.length(), EClosed);
    assert!(clock.timestamp_ms() >= p.deadline, ETime);
    let share = &mut p.shares[index];
    let payer = ctx.sender();
    assert!(share.payer == payer, EOwner);
    assert!(!share.refunded, EClosed);
    share.refunded = true;
    let amount = share.amount;
    transfer::public_transfer(coin::take(&mut p.funds, amount, ctx), payer);
    event::emit(Payment { pool: object::id(p), payer, amount, refunded: true, receipt: option::none() })
}

#[test_only]
public struct TestCoin has drop {}
#[test_only]
fun setup(): (Pool<TestCoin>, Clock, TxContext) {
    let mut ctx = tx_context::new_from_hint(@0xa, 1, 0, 0, 0);
    let clock = sui::clock::create_for_testing(&mut ctx);
    let mut p = Pool<TestCoin> { id: object::new(&mut ctx), creator: @0xb, recipient: @0xc,
        target: 60, suggested: 20, deadline: 100, funds: balance::zero(), shares: vector[], receipt: option::none() };
    contribute(&mut p, coin::mint_for_testing(20, &mut ctx), &clock, &mut ctx);
    assert!(p.funds.value() == 20 && p.receipt.is_none(), 0);
    (p, clock, ctx)
}
#[test_only]
fun finish(p: Pool<TestCoin>, c: Clock) {
    transfer::share_object(p);
    sui::clock::destroy_for_testing(c)
}

#[test]
fun exact() {
    let (mut p, mut c, mut ctx) = setup();
    contribute(&mut p, coin::mint_for_testing(40, &mut ctx), &c, &mut ctx);
    assert!(p.funds.value() == 0 && p.receipt.is_some(), 0);
    finish(p, c)
}

#[test, expected_failure(abort_code = ETime)]
fun late_deposit() {
    let (mut p, mut c, mut ctx) = setup();
    sui::clock::increment_for_testing(&mut c, 100);
    contribute(&mut p, coin::mint_for_testing(40, &mut ctx), &c, &mut ctx);
    finish(p, c)
}

#[test, expected_failure(abort_code = EAmount)]
fun overfund() {
    let (mut p, mut c, mut ctx) = setup();
    contribute(&mut p, coin::mint_for_testing(41, &mut ctx), &c, &mut ctx);
    finish(p, c)
}

#[test, expected_failure(abort_code = EClosed)]
fun double_release() {
    let (mut p, mut c, mut ctx) = setup();
    contribute(&mut p, coin::mint_for_testing(40, &mut ctx), &c, &mut ctx);
    contribute(&mut p, coin::mint_for_testing(40, &mut ctx), &c, &mut ctx);
    finish(p, c)
}

#[test, expected_failure(abort_code = ETime)]
fun early_refund() {
    let (mut p, mut c, mut ctx) = setup();
    reclaim(&mut p, 0, &c, &mut ctx);
    finish(p, c)
}

#[test, expected_failure(abort_code = EOwner)]
fun wrong_owner() {
    let (mut p, mut c, mut ctx) = setup();
    sui::clock::increment_for_testing(&mut c, 100);
    let mut ctx = tx_context::new_from_hint(@0xb, 2, 0, 0, 0);
    reclaim(&mut p, 0, &c, &mut ctx);
    finish(p, c)
}

#[test, expected_failure(abort_code = EClosed)]
fun double_refund() {
    let (mut p, mut c, mut ctx) = setup();
    sui::clock::increment_for_testing(&mut c, 100);
    reclaim(&mut p, 0, &c, &mut ctx);
    reclaim(&mut p, 0, &c, &mut ctx);
    finish(p, c)
}

#[test]
fun expired() {
    let (mut p, mut c, mut ctx) = setup();
    sui::clock::increment_for_testing(&mut c, 100);
    reclaim(&mut p, 0, &c, &mut ctx);
    assert!(p.funds.value() == 0 && p.shares[0].refunded, 0);
    finish(p, c)
}

#[test, expected_failure(abort_code = EClosed)]
fun refund_paid() {
    let (mut p, mut c, mut ctx) = setup();
    contribute(&mut p, coin::mint_for_testing(40, &mut ctx), &c, &mut ctx);
    sui::clock::increment_for_testing(&mut c, 100);
    reclaim(&mut p, 0, &c, &mut ctx);
    finish(p, c)
}

#[test, expected_failure(abort_code = EAmount)]
fun zero() {
    let (mut p, mut c, mut ctx) = setup();
    contribute(&mut p, coin::mint_for_testing(0, &mut ctx), &c, &mut ctx);
    finish(p, c)
}
