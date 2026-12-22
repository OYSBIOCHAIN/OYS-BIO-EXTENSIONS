// OYS-775: the fee a review shows is the most it can cost at the price of that moment. Between the review and the click the price may move a
// little (the base fee of one block moves by at most an eighth); more than FEE_ROOM above what was shown is never signed: the user looks at
// the new fee first. The cap that is signed is therefore at most 1.25 times the number on the screen (it was 2 times until 0.10.3).
export const FEE_ROOM_NUM = 5n, FEE_ROOM_DEN = 4n;
// most: the most the fee can cost now (wei); shown: what the review said (wei). true when it moved too far
export const feeMoved = (most, shown) => BigInt(most) * FEE_ROOM_DEN > BigInt(shown) * FEE_ROOM_NUM;
// the same for a price of gas against the price when the screen was opened
export const priceMoved = (now, at) => BigInt(now) * FEE_ROOM_DEN > BigInt(at) * FEE_ROOM_NUM;
