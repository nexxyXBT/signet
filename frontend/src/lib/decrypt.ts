import type { Address, Hex } from 'viem';
import type { SignetSession } from './signetClient';

export const ZERO_HANDLE: Hex =
  '0x0000000000000000000000000000000000000000000000000000000000000000';

export interface DecryptRequest {
  handle: Hex;
  contractAddress: Address;
}

function normalizeValue(raw: unknown): bigint {
  if (typeof raw === 'bigint') return raw;
  if (typeof raw === 'boolean') return raw ? 1n : 0n;
  if (typeof raw === 'number') return BigInt(Math.trunc(raw));
  if (typeof raw === 'string') return BigInt(raw);
  if (raw && typeof raw === 'object' && 'value' in raw) {
    return normalizeValue((raw as { value: unknown }).value);
  }
  return 0n;
}

export async function decryptHandles(
  session: SignetSession,
  requests: DecryptRequest[],
): Promise<Record<Hex, bigint>> {
  const out: Record<Hex, bigint> = {};
  const nonZero = requests.filter((r) => r.handle && r.handle !== ZERO_HANDLE);

  for (const r of requests) {
    if (!r.handle || r.handle === ZERO_HANDLE) {
      out[r.handle] = 0n;
    }
  }
  if (nonZero.length === 0) return out;

  const dec: any = session.sdk.decryption;
  let res: any;

  if (typeof dec.userDecrypt === 'function') {
    res = await dec.userDecrypt(nonZero);
  } else if (typeof dec.decrypt === 'function') {
    res = await dec.decrypt({ handles: nonZero });
  } else {
    throw new Error('Decryption method not available on ZamaSDK instance');
  }

  nonZero.forEach((req, idx) => {
    const val =
      res?.[req.handle] ??
      res?.clearValues?.[req.handle] ??
      res?.clearValues?.[idx] ??
      res?.values?.[idx] ??
      res?.[idx];
    out[req.handle] = normalizeValue(val);
  });

  return out;
}
