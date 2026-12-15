function string(value) {
  const raw = Buffer.from(value);
  const padded = Buffer.alloc((raw.length + 4) & ~3);
  raw.copy(padded);
  return padded;
}

function packet(path, value, type = typeof value === 'string' ? 's' : 'f') {
  let data = Buffer.alloc(0);
  if (type === 's') data = string(value);
  if (type === 'f') { data = Buffer.alloc(4); data.writeFloatBE(value); }
  if (type === 'd') { data = Buffer.alloc(8); data.writeDoubleBE(value); }
  if (type === 'i') { data = Buffer.alloc(4); data.writeInt32BE(value); }
  return Buffer.concat([string('/djay/' + path), string(',' + type), data]);
}

function bundle(...messages) {
  const time = Buffer.alloc(8);
  time[7] = 1;
  return Buffer.concat([string('#bundle'), time, ...messages.flatMap(message => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(message.length);
    return [size, message];
  })]);
}

module.exports = { packet, bundle };
