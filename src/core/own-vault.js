// Review QR7 (remainder, 0.10.8): the receivers inside a transaction that the own-quantum-vault check must see.
// Pure: no keys, no network.
import { parseAbi, decodeFunctionData, isHex } from 'viem';

// the `to` of a Uniswap V2 router swap call (the six plain swaps and the three fee-on-transfer ones), else null
export const SWAP_TO_ABI = parseAbi([
  'function swapExactTokensForTokens(uint256,uint256,address[],address to,uint256)',
  'function swapTokensForExactTokens(uint256,uint256,address[],address to,uint256)',
  'function swapExactETHForTokens(uint256,address[],address to,uint256)',
  'function swapETHForExactTokens(uint256,address[],address to,uint256)',
  'function swapExactTokensForETH(uint256,uint256,address[],address to,uint256)',
  'function swapTokensForExactETH(uint256,uint256,address[],address to,uint256)',
  'function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256,uint256,address[],address to,uint256)',
  'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address to,uint256)',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address to,uint256)',
]);
export function swapRecipient(data) {
  if (!isHex(String(data || '')) || String(data).length < 10) return null;
  try {
    const { args } = decodeFunctionData({ abi: SWAP_TO_ABI, data });
    return args[args.length - 2];
  } catch {
    return null;
  }
}
