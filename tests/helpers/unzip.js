'use strict';
/*
 * Opens a ZIP with an independent reader (adm-zip, a dev dependency), so the
 * tests don't check PixelPeek's ZIP writer with its own code. adm-zip
 * decodes UTF-8 names (flag bit 11) and checks each file's CRC as it reads
 * it; every CRC is also computed again here with Node's own zlib.crc32.
 */
const zlib = require('node:zlib');
const AdmZip = require('adm-zip');

/** The files in a ZIP: { bad, entries: [{ name, size, compressed, method, crc, utf8, date, data: Buffer }] }. */
function unzip(bytes) {
  const zip = new AdmZip(Buffer.from(bytes));
  let bad = null;
  const entries = zip.getEntries().map((e) => {
    let data;
    try {
      data = e.getData(); // throws when the CRC doesn't match
    } catch (err) {
      bad = bad || e.entryName;
      data = Buffer.alloc(0);
    }
    if (bad === null && zlib.crc32(data) !== e.header.crc) bad = e.entryName;
    const t = e.header.time;
    return {
      name: e.entryName,
      size: e.header.size,
      compressed: e.header.compressedSize,
      method: e.header.method,
      crc: e.header.crc,
      utf8: (e.header.flags & 0x800) !== 0,
      date: [t.getFullYear(), t.getMonth() + 1, t.getDate(), t.getHours(), t.getMinutes(), t.getSeconds()],
      data,
    };
  });
  return { bad, entries };
}

module.exports = { unzip };
