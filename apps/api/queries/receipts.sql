-- name: GetVerifiedTransfer :one
SELECT digest, sender, recipient, micro_usdc, checkpoint_time
FROM verified_transfers WHERE digest = $1;
