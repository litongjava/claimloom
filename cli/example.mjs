import { Account, Asset, Claimant, Networks, Operation, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';
import { pathToFileURL } from 'node:url';

// Deliberately synthetic public IDs. No accounts, keypairs or network calls.
const publicId = byte => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, byte));

export function envelope(claimSets, minTime = '1800000000', maxTime = '1800000060') {
  const builder = new TransactionBuilder(new Account(publicId(1), '0'), {
    fee: '100', networkPassphrase: Networks.TESTNET, timebounds: { minTime, maxTime }
  });
  for (const predicates of claimSets) {
    builder.addOperation(Operation.createClaimableBalance({
      asset: Asset.native(), amount: '1.0000000',
      claimants: predicates.map((predicate, i) => new Claimant(publicId(i + 2), predicate))
    }));
  }
  return builder.build().toXDR();
}

export function handoff(aligned) {
  const expires = Claimant.predicateBeforeRelativeTime('3600');
  const refund = aligned ? expires : Claimant.predicateBeforeAbsoluteTime('1800003630');
  return [expires, Claimant.predicateNot(refund)];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(envelope([handoff(process.argv[2] === '--aligned')]));
}
