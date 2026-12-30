import artifact from "./pool-package.json" with { type: "json" };
import {
  buildCard,
  estimatePublish,
  deployment,
  checkChain,
  mainnet,
  submitCard,
  type CardReview,
} from "./cards.ts";

export const publisher =
  "0x862214f2ebb32030b85ba644f5fe78392912ce677a0c438e34fcff8bdb73f3a4";
export const poolBuild = artifact.digest
  .map((x) => x.toString(16).padStart(2, "0"))
  .join("");
export const publicationKey = "treyl.pool.release." + poolBuild;
export async function previewPool() {
  await checkChain();
  const [balance, estimate] = await Promise.all([
    mainnet.core.getBalance({ owner: publisher }),
    estimatePublish(publisher, artifact),
  ]);
  return { funds: BigInt(balance.balance.balance), estimate };
}
export const verifyPool = (digest: string) =>
  deployment(digest, artifact, publisher);
export const reviewPool = () =>
  buildCard(publisher, "", { kind: "publish" }, artifact);
export async function publishPool(
  review: CardReview,
  signer: Parameters<typeof submitCard>[1],
  record: (digest: string) => void,
) {
  if (
    review.op.kind !== "publish" ||
    signer.toSuiAddress() !== publisher ||
    review.sender !== publisher
  )
    throw Error("Wrong publisher or operation.");
  const result = await submitCard(review, signer, record);
  return verifyPool(result.digest);
}
