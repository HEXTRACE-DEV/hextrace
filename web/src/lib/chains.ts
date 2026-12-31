// Network logos we host ourselves, by chain id. Any other network shows the logo its route provider lists.
const OURS = new Set([1, 10, 56, 196, 8453, 42161, 43114]);

export const chainLogo = (id: number, remote?: string | null): string | null => (OURS.has(id) ? `/assets/logos/chains/${id}.webp` : (remote ?? null));
