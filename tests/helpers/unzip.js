'use strict';
/*
 * Opens a ZIP with an independent reader, Python's zipfile module, so the
 * tests don't check PixelPeek's ZIP writer with its own code. testzip()
 * reads every file and checks its CRC; names come back as decoded text.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = `
import base64, json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    bad = z.testzip()
    out = {"bad": bad, "entries": []}
    for i in z.infolist():
        out["entries"].append({"name": i.filename, "size": i.file_size, "compressed": i.compress_size, "method": i.compress_type,
            "crc": i.CRC, "utf8": bool(i.flag_bits & 0x800), "date": list(i.date_time), "data": base64.b64encode(z.read(i)).decode()})
    print(json.dumps(out))
`;

const PYTHON = ['python3', 'python'].find((cmd) => spawnSync(cmd, ['--version']).status === 0) || null;

/** The files in a ZIP: { bad, entries: [{ name, size, method, crc, utf8, date, data: Buffer }] }. */
function unzip(bytes) {
  if (!PYTHON) throw new Error('Python is needed to read ZIP files in the tests');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixel-peek-zip-'));
  try {
    const file = path.join(dir, 'archive.zip');
    fs.writeFileSync(file, bytes);
    const run = spawnSync(PYTHON, ['-I', '-c', SCRIPT, file], { encoding: 'utf8', maxBuffer: 1 << 30 });
    if (run.status !== 0) throw new Error(`zipfile could not read the archive: ${run.stderr}`);
    const out = JSON.parse(run.stdout);
    out.entries = out.entries.map((e) => ({ ...e, data: Buffer.from(e.data, 'base64') }));
    return out;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { unzip, PYTHON };
