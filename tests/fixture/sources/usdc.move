module fixture::usdc;
use sui::coin;
public struct USDC has drop {}
fun init(witness: USDC, ctx: &mut TxContext){
 let (mut cap,metadata)=coin::create_currency(witness,6,b"TEST",b"Local test coin",b"Disposable local validator only",option::none(),ctx);
 transfer::public_freeze_object(metadata);
 coin::mint_and_transfer(&mut cap, 12500000,ctx.sender(),ctx);
 coin::mint_and_transfer(&mut cap, 17500000,ctx.sender(),ctx);
 transfer::public_transfer(cap,ctx.sender())
}
