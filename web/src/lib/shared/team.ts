// A coin's team: who shares the creator fee, what each wallet can do next, and the transactions for it.
// Pure viem, no browser or Node APIs. The rules themselves live in contracts/src/HextraceSplit.sol.
import { encodeFunctionData, type Hex, type PublicClient } from 'viem';
import { hookAbi, launcherAbi, splitAbi } from './chain';
import type { Call, Payee } from './launch';

export type Seat = { wallet: Hex; bps: number; accepted: boolean };
export type TeamState = {
  /** False: the creator fee goes to one wallet (`lead`), paid by the hook directly. */
  shared: boolean;
  lead: Hex;
  seats: Seat[];
  /** The lead's part right now, in bps of the creator fee: everything no accepted seat takes. */
  leadBps: number;
  /** A new list is waiting for approvals. Read the list itself from the indexer (SplitProposed). */
  proposalOpen: boolean;
  proposalRound: number;
  leadOffer: Hex | null;
};

type Reader = Pick<PublicClient, 'multicall' | 'readContract'>;
const lower = (a: string) => a.toLowerCase() as Hex;
const ZERO = '0x0000000000000000000000000000000000000000';
const ZERO32 = `0x${'0'.repeat(64)}`;
/** Named here so a client without a chain definition (a plain RPC URL) works too. */
const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;

/** One round trip: is the fee shared, and with whom. */
export async function readTeam(pub: Reader, d: { launcher: Hex; split: Hex }, token: Hex): Promise<TeamState> {
  const creator = lower(await pub.readContract({ abi: launcherAbi, address: d.launcher, functionName: 'creatorOf', args: [token] }));
  if (creator !== lower(d.split)) return { shared: false, lead: creator, seats: [], leadBps: 10_000, proposalOpen: false, proposalRound: 0, leadOffer: null };
  const at = { abi: splitAbi, address: d.split } as const;
  const [lead, seats, leadBps, proposal, round, leadOffer] = await pub.multicall({
    allowFailure: false,
    multicallAddress: MULTICALL3,
    contracts: [
      { ...at, functionName: 'leadOf', args: [token] },
      { ...at, functionName: 'seatsOf', args: [token] },
      { ...at, functionName: 'leadBps', args: [token] },
      { ...at, functionName: 'proposalOf', args: [token] },
      { ...at, functionName: 'proposalRound', args: [token] },
      { ...at, functionName: 'leadOfferOf', args: [token] },
    ],
  });
  return {
    shared: true,
    lead: lower(lead),
    seats: seats.map((s) => ({ wallet: lower(s.wallet), bps: s.bps, accepted: s.accepted })),
    leadBps: Number(leadBps),
    proposalOpen: proposal !== ZERO32,
    proposalRound: Number(round),
    leadOffer: leadOffer === ZERO ? null : lower(leadOffer),
  };
}

/** What a wallet is in a team, and so what the website offers it. */
export type Role = 'lead' | 'seat' | 'invited' | 'none';
export function roleOf(team: TeamState, wallet: string): Role {
  const w = wallet.toLowerCase();
  if (team.lead === w) return 'lead';
  const seat = team.seats.find((s) => s.wallet === w);
  return seat ? (seat.accepted ? 'seat' : 'invited') : 'none';
}

/** The wallets whose approval a new list needs: the lead and every accepted seat. */
export const votersOf = (team: TeamState): Hex[] => [team.lead, ...team.seats.filter((s) => s.accepted).map((s) => s.wallet)];

/** What `wallet` can take out of `token` right now, in the coin's quote asset (raw units). */
export async function claimableOf(pub: Reader, d: { hook: Hex; split: Hex }, team: TeamState, token: Hex, wallet: Hex): Promise<bigint> {
  if (team.shared) return pub.readContract({ abi: splitAbi, address: d.split, functionName: 'claimable', args: [token, wallet] });
  return team.lead === lower(wallet) ? pub.readContract({ abi: hookAbi, address: d.hook, functionName: 'creatorFees', args: [token] }) : 0n;
}

const call = (to: Hex, data: Hex): Call => ({ to, data, value: 0n });
const onSplit = (split: Hex, functionName: 'accept' | 'claim' | 'sync' | 'takeLead', token: Hex) => call(split, encodeFunctionData({ abi: splitAbi, functionName, args: [token] }));

/** Takes the caller's earnings out: from the split contract when the fee is shared, else straight from the hook. */
export const claimCall = (d: { hook: Hex; split: Hex }, team: Pick<TeamState, 'shared'>, token: Hex): Call =>
  team.shared ? onSplit(d.split, 'claim', token) : call(d.hook, encodeFunctionData({ abi: hookAbi, functionName: 'claimCreatorFees', args: [token] }));
export const claimManyCall = (split: Hex, tokens: Hex[]): Call => call(split, encodeFunctionData({ abi: splitAbi, functionName: 'claimMany', args: [tokens] }));
/** An invited wallet accepts its seat: from now on its part is booked for it. */
export const acceptCall = (split: Hex, token: Hex): Call => onSplit(split, 'accept', token);
export const proposeCall = (split: Hex, token: Hex, team: Payee[]): Call => call(split, encodeFunctionData({ abi: splitAbi, functionName: 'propose', args: [token, team] }));
/** `team` must be exactly the proposed list: the contract refuses anything else. */
export const approveCall = (split: Hex, token: Hex, team: Payee[]): Call => call(split, encodeFunctionData({ abi: splitAbi, functionName: 'approve', args: [token, team] }));
/** Offers the caller's seat to `to`; null withdraws the offer. Nothing moves until `to` takes it. */
export const offerSeatCall = (split: Hex, token: Hex, to: Hex | null): Call => call(split, encodeFunctionData({ abi: splitAbi, functionName: 'offerSeat', args: [token, to ?? ZERO] }));
export const takeSeatCall = (split: Hex, token: Hex, from: Hex): Call => call(split, encodeFunctionData({ abi: splitAbi, functionName: 'takeSeat', args: [token, from] }));
export const offerLeadCall = (split: Hex, token: Hex, to: Hex | null): Call => call(split, encodeFunctionData({ abi: splitAbi, functionName: 'offerLead', args: [token, to ?? ZERO] }));
export const takeLeadCall = (split: Hex, token: Hex): Call => onSplit(split, 'takeLead', token);
/** A single creator starts sharing the fee. One way only: afterwards the team changes by the split's own rules. */
export const shareCall = (launcher: Hex, token: Hex, team: Payee[]): Call => call(launcher, encodeFunctionData({ abi: launcherAbi, functionName: 'shareCreatorFee', args: [token, team] }));
