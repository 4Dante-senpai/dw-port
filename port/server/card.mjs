// A raw Memory card image (docs/port/memcard.md): what the service accepts and what its metrics read.
export const CARD_SIZE = 131072;
const FRAME = 128, BLOCK = 8192;
const SAVE = 'BASLUS-01032DMR'; // SAVE_FILE_NAME of Digimon World (src/main/main_menu.c), without the slot digit

// Byte 127 of the header and of the 15 directory frames is the XOR of the other 127.
const checked = (card, frame) => card.subarray(frame * FRAME, (frame + 1) * FRAME).reduce((sum, byte) => sum ^ byte, 0) === 0;
const state = (card, block) => card[block * FRAME]; // directory frames are 1 to 15, as their data blocks

// The right size, "MC", the checksums and, for each file in use, a chain of the blocks its size says, none shared.
export function validCard(card) {
  if (card.length !== CARD_SIZE || card.toString('latin1', 0, 2) !== 'MC') return false;
  const used = new Set();
  for (let frame = 0; frame < 16; frame++)
    if (!checked(card, frame) || frame && ![0x51, 0x52, 0x53, 0xa0, 0xa1, 0xa2, 0xa3].includes(state(card, frame))) return false;
  for (let head = 1; head < 16; head++) {
    if (state(card, head) !== 0x51) continue;
    const size = card.readUInt32LE(head * FRAME + 4), blocks = size / BLOCK;
    if (!Number.isInteger(blocks) || blocks < 1 || blocks > 15) return false;
    let block = head;
    for (let i = 0; i < blocks; i++) {
      if (block < 1 || block > 15 || used.has(block) || i && state(card, block) !== (i === blocks - 1 ? 0x53 : 0x52)) return false;
      used.add(block);
      const next = card.readUInt16LE(block * FRAME + 8);
      if (i === blocks - 1) { if (next !== 0xffff) return false; }
      else block = next + 1;
    }
  }
  return true;
}

// The highest city prosperity of the Digimon World saves of a valid card, or null without one.
export function prosperity(card) {
  let best = null;
  for (let block = 1; block < 16; block++) {
    if (state(card, block) !== 0x51 || card.toString('latin1', block * FRAME + 10, block * FRAME + 10 + SAVE.length) !== SAVE) continue;
    // The file holds the SavegamePayload twice (main_menu.c): the Game loads the second when the first has a wrong checksum.
    for (const copy of [0, 0xf00]) {
      const start = block * BLOCK + 0x200 + copy, save = card.subarray(start, start + 0xf00);
      // The checksum at 0x4FC covers what is before it and the 0xA00 bytes after it.
      const sum = [save.subarray(0, 0x4e4), save.subarray(0x500)].reduce((total, part) => part.reduce((a, b) => a + b, total), 0);
      if (save.readInt32LE(0x4fc) !== sum) continue;
      best = Math.max(best ?? 0, save[0x290 + 346]); // pstats[1] of scriptState
      break;
    }
  }
  return best;
}
