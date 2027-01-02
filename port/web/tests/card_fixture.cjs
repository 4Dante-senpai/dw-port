// A synthetic Memory card with a valid format, for the server and the web tests. Nothing of the Game is in it.
const size = 131072;
function frame(card, index, bytes) {
  const at = card.subarray(index * 128, index * 128 + 128);
  at.fill(0);
  at.set(bytes);
  at[127] = at.subarray(0, 127).reduce((sum, byte) => sum ^ byte, 0);
}
const entry = (state, next = 0xffff, length = 0, name = '') => {
  const bytes = Buffer.alloc(32);
  bytes[0] = state;
  bytes.writeUInt32LE(length, 4);
  bytes.writeUInt16LE(next, 8);
  bytes.write(name, 10, 'latin1');
  return bytes;
};
// save: a Digimon World file in block 1 with that city prosperity, player, partner and hours played. tag: makes two cards differ.
function syntheticCard({tag = 0, prosperity, name = 'BASLUS-01032DMR0', player = '', partner = '', hours = 0} = {}) {
  const card = Buffer.alloc(size);
  frame(card, 0, Buffer.from('MC'));
  for (let i = 1; i < 16; i++) frame(card, i, entry(0xa0));
  card[size - 1] = tag; // in the last block, which no file uses
  if (prosperity !== undefined) {
    frame(card, 1, entry(0x51, 0xffff, 8192, name));
    const save = card.subarray(8192 + 0x200, 8192 + 0x200 + 0xf00);
    save[0] = 1;
    save[0x290 + 346] = prosperity;
    save[0x500] = 7;
    save.writeUInt16LE(hours, 0x1da);
    Buffer.from(player, 'latin1').copy(save, 0x467, 0, 19); // a Buffer goes as it is
    Buffer.from(partner, 'latin1').copy(save, 0x47b, 0, 19);
    save.writeInt32LE([save.subarray(0, 0x4e4), save.subarray(0x500)].reduce((sum, part) => part.reduce((a, b) => a + b, sum), 0), 0x4fc);
    save.copy(card, 8192 + 0x200 + 0xf00); // the Game writes it twice
  }
  return card;
}
module.exports = {size, frame, entry, syntheticCard};
